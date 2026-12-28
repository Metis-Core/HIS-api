import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { paginate } from 'common/pagination';
import { IPagination } from 'common/response-format';
import { wherePatientMatches } from 'common/utils/query-list';
import { interpretResult } from 'src/lab/results/interpret-result';
import { patientContext } from 'src/lab/results/patient-context';
import { validateResultData } from 'src/lab/results/validate-result-data';
import { Patient } from 'src/patients/entities/patient.entity';
import { Visit } from 'src/queue/entities/visit.entity';
import { CreateClinicRecordDto } from './dto/create-clinic-record.dto';
import { QueryClinicRecordsDto } from './dto/query-clinic-records.dto';
import { ClinicRecord } from './entities/clinic-record.entity';
import { ClinicRecordKind } from './enums/clinic-record-kind.enum';
import { ClinicRecordCreatedEvent } from './events/clinic-record-created.event';
import { CLINIC_TEMPLATES } from './templates';
import { findVaccine } from './vaccines';

@Injectable()
export class ClinicRecordsService {
  constructor(
    @InjectRepository(ClinicRecord)
    private readonly records: Repository<ClinicRecord>,
    @InjectRepository(Patient)
    private readonly patients: Repository<Patient>,
    @InjectRepository(Visit)
    private readonly visits: Repository<Visit>,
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
        dto.kind === ClinicRecordKind.IMMUNIZATION
          ? (findVaccine(data.vaccine)?.serviceCode ?? null)
          : null,
      ),
    );
    return saved;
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
}
