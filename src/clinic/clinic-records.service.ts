import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { isDeepStrictEqual } from 'node:util';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { commitThenEmit } from 'common/events/after-commit';
import { paginate } from 'common/pagination';
import { IPagination } from 'common/response-format';
import { wherePatientMatches } from 'common/utils/query-list';
import { RequestContext } from 'core/request-context/request-context';
import { interpretResult } from 'src/lab/results/interpret-result';
import { patientContext } from 'src/lab/results/patient-context';
import type { LabResultData } from 'src/lab/results/result-schema.types';
import { validateResultData } from 'src/lab/results/validate-result-data';
import { Patient } from 'src/patients/entities/patient.entity';
import { Visit } from 'src/queue/entities/visit.entity';
import { User } from 'src/users/entities/user.entity';
import {
  assertCanAmendClinicRecord,
  ClinicRecordEditor,
} from './clinic-record-access.policy';
import { AmendClinicRecordDto } from './dto/amend-clinic-record.dto';
import { CreateClinicRecordDto } from './dto/create-clinic-record.dto';
import { QueryClinicRecordsDto } from './dto/query-clinic-records.dto';
import { ClinicRecordRevision } from './entities/clinic-record-revision.entity';
import { ClinicRecord } from './entities/clinic-record.entity';
import { ClinicRecordKind } from './enums/clinic-record-kind.enum';
import { ClinicRecordAmendedEvent } from './events/clinic-record-amended.event';
import { ClinicRecordCreatedEvent } from './events/clinic-record-created.event';
import { CLINIC_TEMPLATES } from './templates';
import { findVaccine } from './vaccines';

export type ClinicRecordDetails = ClinicRecord & {
  revisions: ClinicRecordRevision[];
};

const vaccineServiceCode = (
  kind: ClinicRecordKind,
  data: LabResultData,
): string | null =>
  kind === ClinicRecordKind.IMMUNIZATION
    ? (findVaccine(data.vaccine)?.serviceCode ?? null)
    : null;

@Injectable()
export class ClinicRecordsService {
  constructor(
    @InjectRepository(ClinicRecord)
    private readonly records: Repository<ClinicRecord>,
    @InjectRepository(ClinicRecordRevision)
    private readonly revisions: Repository<ClinicRecordRevision>,
    @InjectRepository(Patient)
    private readonly patients: Repository<Patient>,
    @InjectRepository(Visit)
    private readonly visits: Repository<Visit>,
    private readonly dataSource: DataSource,
    private readonly events: EventEmitter2,
  ) {}

  async create(
    dto: CreateClinicRecordDto,
    recordedById: string,
  ): Promise<ClinicRecord> {
    const patient = await this.patients.findOneBy({ id: dto.patientId });
    if (!patient) throw new NotFoundException('Patient not found');
    if (
      dto.visitId &&
      !(await this.visits.existsBy({
        id: dto.visitId,
        patientId: dto.patientId,
      }))
    ) {
      throw new BadRequestException(
        'The visit does not belong to this patient',
      );
    }
    const schema = CLINIC_TEMPLATES[dto.kind];
    const data = validateResultData(schema, dto.data, {
      requireComplete: true,
    });
    const flags = interpretResult(
      schema,
      data,
      patientContext(patient, new Date()),
    );
    const saved = await this.records.save(
      this.records.create({
        patientId: dto.patientId,
        visitId: dto.visitId ?? null,
        kind: dto.kind,
        data,
        flags,
        recordedById,
      }),
    );
    this.events.emit(
      ClinicRecordCreatedEvent.channel,
      new ClinicRecordCreatedEvent(
        saved.id,
        saved.kind,
        saved.patientId,
        saved.visitId,
        recordedById,
        vaccineServiceCode(dto.kind, data),
      ),
    );
    return saved;
  }

  async findOne(id: string): Promise<ClinicRecordDetails> {
    const [record, revisions] = await Promise.all([
      this.records
        .createQueryBuilder('record')
        .leftJoinAndSelect('record.patient', 'patient')
        .leftJoin('record.recordedBy', 'recordedBy')
        .addSelect(['recordedBy.id', 'recordedBy.username'])
        .leftJoin('record.amendedBy', 'amendedBy')
        .addSelect(['amendedBy.id', 'amendedBy.username'])
        .where('record.id = :id', { id })
        .getOne(),
      this.revisions
        .createQueryBuilder('revision')
        .leftJoin('revision.editedBy', 'editedBy')
        .addSelect(['editedBy.id', 'editedBy.username'])
        .where('revision.recordId = :id', { id })
        .orderBy('revision.createdAt', 'DESC')
        .addOrderBy('revision.id', 'DESC')
        .getMany(),
    ]);
    if (!record) throw new NotFoundException('Clinic record not found');
    return Object.assign(record, { revisions });
  }

  async amend(
    id: string,
    dto: AmendClinicRecordDto,
  ): Promise<ClinicRecordDetails> {
    const editorId = RequestContext.getCurrentUserId();
    await commitThenEmit(
      this.dataSource,
      this.events,
      async (manager, after) => {
        const { record, editor } = await this.lockForEdit(
          manager,
          id,
          editorId,
        );
        const schema = CLINIC_TEMPLATES[record.kind];
        const data = validateResultData(schema, dto.data, {
          requireComplete: true,
        });
        if (isDeepStrictEqual(data, record.data)) {
          throw new BadRequestException('Nothing changed');
        }
        const patient = await manager.findOne(Patient, {
          where: { id: record.patientId },
          select: { id: true, gender: true, dateOfBirth: true },
        });
        const previousVaccine = vaccineServiceCode(record.kind, record.data);
        await manager.save(ClinicRecordRevision, {
          recordId: record.id,
          data: record.data,
          flags: record.flags,
          reason: dto.reason,
          editedById: editor.id,
        });
        await manager.save(
          ClinicRecord,
          Object.assign(record, {
            data,
            flags: interpretResult(
              schema,
              data,
              patientContext(patient, record.createdAt),
            ),
            amendedAt: new Date(),
            amendedById: editor.id,
          }),
        );
        after.emit(
          ClinicRecordAmendedEvent.channel,
          new ClinicRecordAmendedEvent(
            record.id,
            record.kind,
            record.patientId,
            record.visitId,
            editor.id,
            previousVaccine,
            vaccineServiceCode(record.kind, data),
          ),
        );
      },
    );
    return this.findOne(id);
  }

  list(query: QueryClinicRecordsDto): Promise<IPagination<ClinicRecord>> {
    const qb = this.records
      .createQueryBuilder('record')
      .leftJoinAndSelect('record.patient', 'patient')
      .leftJoinAndSelect('record.recordedBy', 'recordedBy')
      .orderBy('record.createdAt', 'DESC')
      .addOrderBy('record.id', 'DESC');
    if (query.patientId) {
      qb.andWhere('record.patientId = :patientId', {
        patientId: query.patientId,
      });
    }
    if (query.visitId) {
      qb.andWhere('record.visitId = :visitId', { visitId: query.visitId });
    }
    if (query.kind) qb.andWhere('record.kind = :kind', { kind: query.kind });
    if (query.from) {
      qb.andWhere('record.createdAt >= :from', { from: query.from });
    }
    if (query.to) {
      qb.andWhere(`record.createdAt < (:to::date + interval '1 day')`, {
        to: query.to,
      });
    }
    wherePatientMatches(qb, 'patient', query.search, [
      'firstName',
      'lastName',
      'mrn',
    ]);
    return paginate(qb, query);
  }

  private async lockForEdit(
    manager: EntityManager,
    id: string,
    editorId: string | undefined,
  ): Promise<{ record: ClinicRecord; editor: ClinicRecordEditor }> {
    const record = await manager.findOne(ClinicRecord, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!record) throw new NotFoundException('Clinic record not found');
    const editor = editorId
      ? await manager.findOne(User, {
          where: { id: editorId },
          select: { id: true, role: true },
        })
      : null;
    assertCanAmendClinicRecord(record, editor);
    return { record, editor };
  }
}
