import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { UserRole } from 'common/enums/userRoles.enum';
import { RequestContext } from 'core/request-context/request-context';
import type { LabResultData } from 'src/lab/results/result-schema.types';
import { Patient } from 'src/patients/entities/patient.entity';
import { Visit } from 'src/queue/entities/visit.entity';
import { User } from 'src/users/entities/user.entity';
import { ClinicRecordsService } from './clinic-records.service';
import { ClinicRecordRevision } from './entities/clinic-record-revision.entity';
import { ClinicRecord } from './entities/clinic-record.entity';
import { ClinicRecordKind } from './enums/clinic-record-kind.enum';
import { ClinicRecordAmendedEvent } from './events/clinic-record-amended.event';
import { ClinicRecordCreatedEvent } from './events/clinic-record-created.event';

const detailQuery = {
  leftJoinAndSelect: jest.fn().mockReturnThis(),
  leftJoin: jest.fn().mockReturnThis(),
  addSelect: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  orderBy: jest.fn().mockReturnThis(),
  addOrderBy: jest.fn().mockReturnThis(),
  getOne: jest.fn(),
  getMany: jest.fn(),
};
const records = {
  create: jest.fn((value: object) => value),
  save: jest.fn((value: object) => Promise.resolve({ id: 'r1', ...value })),
  createQueryBuilder: jest.fn(() => detailQuery),
};
const revisions = { createQueryBuilder: jest.fn(() => detailQuery) };
const patients = { findOneBy: jest.fn() };
const visits = { existsBy: jest.fn() };
const events = { emit: jest.fn() };
const manager = {
  findOne: jest.fn(),
  save: jest.fn((_target: unknown, value: object) => Promise.resolve(value)),
};
const dataSource = {
  transaction: jest.fn((work: (m: typeof manager) => unknown) => work(manager)),
};

const users: Record<string, Pick<User, 'id' | 'role'>> = {
  n1: { id: 'n1', role: UserRole.NURSE },
  n2: { id: 'n2', role: UserRole.NURSE },
  a1: { id: 'a1', role: UserRole.ADMIN },
};

const immunization = {
  vaccine: 'BCG',
  dose: 'Birth dose',
  batch_number: 'B123',
  expiry_date: '2027-01-01',
  route: 'Intradermal',
  site: 'Right upper arm',
};

describe('ClinicRecordsService', () => {
  let service: ClinicRecordsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    patients.findOneBy.mockResolvedValue({
      id: 'p1',
      gender: 'female',
      dateOfBirth: '1995-01-01',
    });
    visits.existsBy.mockResolvedValue(true);
    const module = await Test.createTestingModule({
      providers: [
        ClinicRecordsService,
        { provide: getRepositoryToken(ClinicRecord), useValue: records },
        {
          provide: getRepositoryToken(ClinicRecordRevision),
          useValue: revisions,
        },
        { provide: getRepositoryToken(Patient), useValue: patients },
        { provide: getRepositoryToken(Visit), useValue: visits },
        { provide: DataSource, useValue: dataSource },
        { provide: EventEmitter2, useValue: events },
      ],
    }).compile();
    service = module.get(ClinicRecordsService);
  });

  it('saves an immunization and announces it, without a charge code for a national vaccine', async () => {
    // Act
    await service.create(
      {
        patientId: 'p1',
        visitId: 'v1',
        kind: ClinicRecordKind.IMMUNIZATION,
        data: immunization,
      },
      'n1',
    );

    // Assert
    expect(events.emit).toHaveBeenCalledWith(
      ClinicRecordCreatedEvent.channel,
      expect.objectContaining({
        kind: ClinicRecordKind.IMMUNIZATION,
        vaccineServiceCode: null,
      }),
    );
  });

  it('carries the service code of a private vaccine so it can be billed', async () => {
    // Act
    await service.create(
      {
        patientId: 'p1',
        visitId: 'v1',
        kind: ClinicRecordKind.IMMUNIZATION,
        data: {
          ...immunization,
          vaccine: 'Typhoid conjugate',
          dose: 'Dose 1',
          route: 'Intramuscular',
          site: 'Left upper arm',
        },
      },
      'n1',
    );

    // Assert
    expect(events.emit).toHaveBeenCalledWith(
      ClinicRecordCreatedEvent.channel,
      expect.objectContaining({ vaccineServiceCode: 'VAC_TYPHOID' }),
    );
  });

  it('flags danger signs and a raised blood pressure on an antenatal visit', async () => {
    // Act
    const saved = await service.create(
      {
        patientId: 'p1',
        kind: ClinicRecordKind.ANTENATAL_VISIT,
        data: {
          contact: '3',
          gestation_weeks: 28,
          bp_systolic: 165,
          bp_diastolic: 100,
          danger_signs: 'Severe headache or blurred vision',
          risk: 'High risk, refer',
        },
      },
      'n1',
    );

    // Assert
    expect(saved.flags).toMatchObject({
      bp_systolic: 'critical_high',
      bp_diastolic: 'high',
      danger_signs: 'abnormal',
      risk: 'abnormal',
    });
  });

  it('refuses a record with a required field missing', async () => {
    // Act
    const act = service.create(
      {
        patientId: 'p1',
        kind: ClinicRecordKind.IMMUNIZATION,
        data: { vaccine: 'BCG' },
      },
      'n1',
    );

    // Assert
    await expect(act).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses an unknown patient and a visit that belongs to someone else', async () => {
    // Arrange
    patients.findOneBy.mockResolvedValueOnce(null);

    // Act and assert
    await expect(
      service.create(
        {
          patientId: 'x',
          kind: ClinicRecordKind.IMMUNIZATION,
          data: immunization,
        },
        'n1',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    visits.existsBy.mockResolvedValue(false);
    await expect(
      service.create(
        {
          patientId: 'p1',
          visitId: 'v9',
          kind: ClinicRecordKind.IMMUNIZATION,
          data: immunization,
        },
        'n1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('amend', () => {
    const typhoid = {
      ...immunization,
      vaccine: 'Typhoid conjugate',
      dose: 'Dose 1',
      route: 'Intramuscular',
      site: 'Left upper arm',
    };
    const hepatitisA = { ...typhoid, vaccine: 'Hepatitis A' };
    const storedRecord = (overrides: Partial<ClinicRecord> = {}) =>
      ({
        id: 'r1',
        patientId: 'p1',
        visitId: 'v1',
        kind: ClinicRecordKind.IMMUNIZATION,
        data: typhoid,
        flags: {},
        recordedById: 'n1',
        createdAt: new Date('2026-12-01T09:00:00Z'),
        amendedAt: null,
        amendedById: null,
        ...overrides,
      }) as ClinicRecord;
    let stored: ClinicRecord | null;

    const amendAs = (
      userId: string | undefined,
      data: LabResultData,
      reason = 'Wrong vaccine picked',
    ) =>
      RequestContext.run({ correlationId: 'c1', userId }, () =>
        service.amend('r1', { data, reason }),
      );

    beforeEach(() => {
      stored = storedRecord();
      manager.findOne.mockImplementation(
        (entity: unknown, options: { where: { id: string } }) => {
          if (entity === ClinicRecord) return Promise.resolve(stored);
          if (entity === User) {
            return Promise.resolve(users[options.where.id] ?? null);
          }
          return Promise.resolve({
            id: 'p1',
            gender: 'female',
            dateOfBirth: '1995-01-01',
          });
        },
      );
      detailQuery.getOne.mockImplementation(() => Promise.resolve(stored));
      detailQuery.getMany.mockResolvedValue([]);
    });

    it('lets the person who recorded it change the values, keeping the earlier version and the reason', async () => {
      // Act
      await amendAs('n1', hepatitisA);

      // Assert
      expect(manager.save).toHaveBeenCalledWith(ClinicRecordRevision, {
        recordId: 'r1',
        data: typhoid,
        flags: {},
        reason: 'Wrong vaccine picked',
        editedById: 'n1',
      });
      expect(manager.save).toHaveBeenCalledWith(
        ClinicRecord,
        expect.objectContaining({
          kind: ClinicRecordKind.IMMUNIZATION,
          patientId: 'p1',
          visitId: 'v1',
          data: hepatitisA,
          amendedById: 'n1',
          amendedAt: expect.any(Date) as Date,
        }),
      );
    });

    it('announces the old and new vaccine charge codes so billing can follow', async () => {
      // Act
      await amendAs('n1', hepatitisA);

      // Assert
      expect(events.emit).toHaveBeenCalledWith(
        ClinicRecordAmendedEvent.channel,
        expect.objectContaining({
          recordId: 'r1',
          visitId: 'v1',
          amendedById: 'n1',
          previousVaccineServiceCode: 'VAC_TYPHOID',
          vaccineServiceCode: 'VAC_HEPA',
        }),
      );
    });

    it('lets an administrator change a record someone else took', async () => {
      // Act
      await amendAs('a1', hepatitisA);

      // Assert
      expect(manager.save).toHaveBeenCalledWith(
        ClinicRecordRevision,
        expect.objectContaining({ editedById: 'a1' }),
      );
      expect(manager.save).toHaveBeenCalledWith(
        ClinicRecord,
        expect.objectContaining({ recordedById: 'n1', amendedById: 'a1' }),
      );
    });

    it.each([
      ['another nurse', 'n2'],
      ['a request with no signed-in user', undefined],
    ])('refuses %s', async (_who, userId) => {
      // Act
      const act = amendAs(userId, hepatitisA);

      // Assert
      await expect(act).rejects.toThrow(
        new ForbiddenException(
          'Only the person who recorded this, or an administrator, can change it',
        ),
      );
      expect(manager.save).not.toHaveBeenCalled();
      expect(events.emit).not.toHaveBeenCalled();
    });

    it('checks the new values against the form, as when recording', async () => {
      // Act
      const act = amendAs('n1', { ...hepatitisA, batch_number: '' });

      // Assert
      await expect(act).rejects.toBeInstanceOf(BadRequestException);
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('answers "Nothing changed" when the values are the same', async () => {
      // Act
      const act = amendAs('n1', { ...typhoid, batch_number: ' B123 ' });

      // Assert
      await expect(act).rejects.toThrow(
        new BadRequestException('Nothing changed'),
      );
      expect(manager.save).not.toHaveBeenCalled();
      expect(events.emit).not.toHaveBeenCalled();
    });

    it('recomputes the flags from the new values', async () => {
      // Arrange
      const visit = {
        contact: '3',
        gestation_weeks: 28,
        bp_systolic: 120,
        bp_diastolic: 80,
        risk: 'Low risk',
      };
      stored = storedRecord({
        kind: ClinicRecordKind.ANTENATAL_VISIT,
        data: visit,
      });

      // Act
      await amendAs(
        'n1',
        { ...visit, bp_systolic: 165, bp_diastolic: 100 },
        'Misread the blood pressure',
      );

      // Assert
      expect(manager.save).toHaveBeenCalledWith(
        ClinicRecord,
        expect.objectContaining({
          flags: { bp_systolic: 'critical_high', bp_diastolic: 'high' },
        }),
      );
      expect(events.emit).toHaveBeenCalledWith(
        ClinicRecordAmendedEvent.channel,
        expect.objectContaining({
          previousVaccineServiceCode: null,
          vaccineServiceCode: null,
        }),
      );
    });

    it('answers 404 for a record that does not exist', async () => {
      // Arrange
      stored = null;

      // Act
      const act = amendAs('n1', hepatitisA);

      // Assert
      await expect(act).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('findOne', () => {
    it('returns the record with its earlier versions, newest first, naming who changed it', async () => {
      // Arrange
      const revision = {
        id: 'rev1',
        reason: 'Wrong vaccine picked',
        editedBy: { id: 'n1', username: 'amy' },
      };
      detailQuery.getOne.mockResolvedValue({ id: 'r1' });
      detailQuery.getMany.mockResolvedValue([revision]);

      // Act
      const found = await service.findOne('r1');

      // Assert
      expect(found.revisions).toEqual([revision]);
      expect(detailQuery.orderBy).toHaveBeenCalledWith(
        'revision.createdAt',
        'DESC',
      );
      expect(detailQuery.addSelect).toHaveBeenCalledWith([
        'editedBy.id',
        'editedBy.username',
      ]);
    });

    it('answers 404 for an unknown record', async () => {
      // Arrange
      detailQuery.getOne.mockResolvedValue(null);
      detailQuery.getMany.mockResolvedValue([]);

      // Act
      const act = service.findOne('missing');

      // Assert
      await expect(act).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
