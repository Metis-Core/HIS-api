import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Department } from 'common/enums/department.enum';
import { QueueEntry } from './entities/queue-entry.entity';
import { QueueEntryStatus } from './enums/queue-entry-status.enum';
import { Visit } from './entities/visit.entity';
import { QueueEntriesService } from './queue-entries.service';

const qb = {
  leftJoinAndSelect: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  andWhere: jest.fn().mockReturnThis(),
  orderBy: jest.fn().mockReturnThis(),
  addOrderBy: jest.fn().mockReturnThis(),
  getMany: jest.fn(),
};
const entries = { createQueryBuilder: jest.fn(() => qb) };

const conditions = () => qb.andWhere.mock.calls.map(([sql]: [unknown]) => sql);

describe('QueueEntriesService.findByDepartment', () => {
  let service: QueueEntriesService;

  beforeEach(async () => {
    jest.clearAllMocks();
    qb.getMany.mockResolvedValue([]);
    const module = await Test.createTestingModule({
      providers: [
        QueueEntriesService,
        { provide: getRepositoryToken(QueueEntry), useValue: entries },
        { provide: getRepositoryToken(Visit), useValue: {} },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
      ],
    }).compile();
    service = module.get(QueueEntriesService);
  });

  it("keeps a patient off the doctor's list until earlier stages are done, whether assigned to the doctor or not", async () => {
    // Act
    await service.findByDepartment(
      Department.OUTPATIENT_CLINIC,
      undefined,
      'd1',
    );

    // Assert
    const clauses = conditions();
    expect(clauses).toContain(
      '(visit.assignedDoctorId = :doctorId OR visit.assignedDoctorId IS NULL)',
    );
    const earlierStages = clauses.find(
      (sql) => typeof sql === 'string' && sql.startsWith('NOT EXISTS'),
    );
    expect(earlierStages).toContain(
      'earlier."sequenceNumber" < entry."sequenceNumber"',
    );
  });

  it('lists the whole department queue when no doctor is given', async () => {
    // Act
    await service.findByDepartment(Department.MAIN_PHARMACY);

    // Assert
    expect(conditions()).toEqual(['entry.status IN (:...statuses)']);
  });
});

describe('QueueEntriesService.returnToWaitingFor', () => {
  const repo = {
    findOne: jest.fn(),
    save: jest.fn((entry: QueueEntry) => Promise.resolve(entry)),
  };
  let service: QueueEntriesService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        QueueEntriesService,
        { provide: getRepositoryToken(QueueEntry), useValue: repo },
        { provide: getRepositoryToken(Visit), useValue: {} },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
      ],
    }).compile();
    service = module.get(QueueEntriesService);
  });

  it('calls the patient back to the waiting list with nobody serving them', async () => {
    // Arrange
    repo.findOne.mockResolvedValue({
      id: 'e1',
      status: QueueEntryStatus.IN_SERVICE,
      startedAt: new Date(),
      servedById: 'd1',
    });

    // Act
    const entry = await service.returnToWaitingFor(
      'v1',
      Department.OUTPATIENT_CLINIC,
    );

    // Assert
    expect(repo.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          visitId: 'v1',
          department: Department.OUTPATIENT_CLINIC,
          status: QueueEntryStatus.IN_SERVICE,
        },
      }),
    );
    expect(entry).toMatchObject({
      status: QueueEntryStatus.CALLED,
      startedAt: null,
      servedById: null,
    });
  });

  it('does nothing when that stage is not in service', async () => {
    // Arrange
    repo.findOne.mockResolvedValue(null);

    // Act
    const entry = await service.returnToWaitingFor(
      'v1',
      Department.OUTPATIENT_CLINIC,
    );

    // Assert
    expect(entry).toBeNull();
    expect(repo.save).not.toHaveBeenCalled();
  });
});

describe('QueueEntriesService.startConsultationStage', () => {
  const repo = {
    findOne: jest.fn(),
    find: jest.fn(),
    create: jest.fn((value: Partial<QueueEntry>) => value),
    save: jest.fn((value: QueueEntry | QueueEntry[]) =>
      Promise.resolve(
        Array.isArray(value)
          ? value.map((row) => ({ ...row, id: 'e-new' }))
          : value,
      ),
    ),
  };
  const visits = { findOne: jest.fn() };
  const events = { emit: jest.fn() };
  const stage = (status: QueueEntryStatus) => ({
    id: 'e2',
    visitId: 'v1',
    department: Department.OUTPATIENT_CLINIC,
    status,
    servedById: null,
    startedAt: null,
    visit: { patientId: 'p1' },
  });
  let service: QueueEntriesService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        QueueEntriesService,
        { provide: getRepositoryToken(QueueEntry), useValue: repo },
        { provide: getRepositoryToken(Visit), useValue: visits },
        { provide: EventEmitter2, useValue: events },
      ],
    }).compile();
    service = module.get(QueueEntriesService);
  });

  it.each([QueueEntryStatus.WAITING, QueueEntryStatus.CALLED])(
    'starts a %s consultation stage, served by the doctor',
    async (status) => {
      // Arrange
      repo.findOne.mockResolvedValue(stage(status));

      // Act
      const entry = await service.startConsultationStage(
        'v1',
        Department.OUTPATIENT_CLINIC,
        'd1',
      );

      // Assert
      expect(entry).toMatchObject({
        status: QueueEntryStatus.IN_SERVICE,
        servedById: 'd1',
      });
      expect(entry?.startedAt).toBeInstanceOf(Date);
      expect(repo.save).toHaveBeenCalledTimes(1);
      expect(events.emit).toHaveBeenCalledWith(
        'queue.entry.started',
        expect.anything(),
      );
    },
  );

  it('adds the consultation stage to a visit without one, then starts it', async () => {
    // Arrange
    repo.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce({
      ...stage(QueueEntryStatus.WAITING),
      id: 'e-new',
    });
    repo.find.mockResolvedValue([{ sequenceNumber: 2 }]);
    visits.findOne.mockResolvedValue({ id: 'v1', priority: 5 });

    // Act
    const entry = await service.startConsultationStage(
      'v1',
      Department.OUTPATIENT_CLINIC,
      'd1',
    );

    // Assert
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        visitId: 'v1',
        department: Department.OUTPATIENT_CLINIC,
        status: QueueEntryStatus.WAITING,
        sequenceNumber: 3,
      }),
    );
    expect(entry).toMatchObject({
      id: 'e-new',
      status: QueueEntryStatus.IN_SERVICE,
      servedById: 'd1',
    });
  });

  it('leaves a stage already in service alone', async () => {
    // Arrange
    repo.findOne.mockResolvedValue({
      ...stage(QueueEntryStatus.IN_SERVICE),
      servedById: 'd1',
    });

    // Act
    const entry = await service.startConsultationStage(
      'v1',
      Department.OUTPATIENT_CLINIC,
      'd1',
    );

    // Assert
    expect(entry?.status).toBe(QueueEntryStatus.IN_SERVICE);
    expect(repo.save).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('leaves the queue alone for a department with no consultation stage', async () => {
    // Act
    const entry = await service.startConsultationStage(
      'v1',
      Department.INPATIENT_WARD,
      'd1',
    );

    // Assert
    expect(entry).toBeNull();
    expect(repo.findOne).not.toHaveBeenCalled();
  });
});
