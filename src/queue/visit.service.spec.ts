import { ConflictException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Department } from 'common/enums/department.enum';
import { RequestContext } from 'core/request-context/request-context';
import { PatientsService } from 'src/patients/patients.service';
import { UsersService } from 'src/users/users.service';
import { QueueEntry } from './entities/queue-entry.entity';
import { Visit } from './entities/visit.entity';
import { QueueEntryStatus } from './enums/queue-entry-status.enum';
import { VisitIntenentsEnum, VisitTypeEnum } from './enums/visit-type.enum';
import { VisitCheckedInEvent } from './events/visit-checked-in.event';
import { VisitsService } from './visit.service';

const qb = {
  where: jest.fn().mockReturnThis(),
  andWhere: jest.fn().mockReturnThis(),
  orderBy: jest.fn().mockReturnThis(),
  addOrderBy: jest.fn().mockReturnThis(),
  getOne: jest.fn(),
};
const visits = {
  manager: { createQueryBuilder: jest.fn(() => qb) },
  create: jest.fn((value: object) => value),
  save: jest.fn((value: object) => Promise.resolve({ ...value, id: 'v1' })),
};
const entries = {
  create: jest.fn((value: object) => value),
  save: jest.fn((rows: QueueEntry[]) => Promise.resolve(rows)),
};
const events = { emit: jest.fn() };

describe('VisitsService check-in', () => {
  let service: VisitsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        VisitsService,
        { provide: getRepositoryToken(Visit), useValue: visits },
        { provide: getRepositoryToken(QueueEntry), useValue: entries },
        {
          provide: PatientsService,
          useValue: {
            findByStringId: jest.fn().mockResolvedValue({ id: 'p1' }),
          },
        },
        {
          provide: UsersService,
          useValue: { findOne: jest.fn().mockResolvedValue({ id: 'u1' }) },
        },
        { provide: EventEmitter2, useValue: events },
      ],
    }).compile();
    service = module.get(VisitsService);
  });

  it('refuses a second visit while one is still open', async () => {
    // Arrange
    qb.getOne.mockResolvedValue({ id: 'v-open' });

    // Act
    const act = service.create({
      patientId: 'p1',
      visitType: VisitTypeEnum.WALK_IN,
      handler: 'u1',
    });

    // Assert
    await expect(act).rejects.toBeInstanceOf(ConflictException);
    expect(visits.save).not.toHaveBeenCalled();
  });

  it('opens a walk-in "See a doctor" visit already in service with the doctor seeing the patient', async () => {
    // Arrange
    qb.getOne.mockResolvedValue(null);

    // Act
    await RequestContext.run({ correlationId: 'c', userId: 'd1' }, () =>
      service.openWalkIn('p1', 'd1', Department.OUTPATIENT_CLINIC),
    );

    // Assert
    expect(visits.save).toHaveBeenCalledWith(
      expect.objectContaining({
        visitType: VisitTypeEnum.WALK_IN,
        checkedInById: 'd1',
        metadata: expect.objectContaining({
          initialIntents: [VisitIntenentsEnum.CONSULTATION],
          requestedDoctorId: 'd1',
        }) as Record<string, unknown>,
      }),
    );
    expect(entries.save).toHaveBeenCalledWith([
      expect.objectContaining({
        department: Department.RECEPTION,
        status: QueueEntryStatus.COMPLETED,
      }),
      expect.objectContaining({
        department: Department.OUTPATIENT_CLINIC,
        status: QueueEntryStatus.IN_SERVICE,
        servedById: 'd1',
      }),
    ]);
    expect(events.emit).toHaveBeenCalledWith(
      VisitCheckedInEvent.channel,
      new VisitCheckedInEvent(
        'v1',
        'p1',
        'd1',
        [VisitIntenentsEnum.CONSULTATION],
        'd1',
      ),
    );
  });
});
