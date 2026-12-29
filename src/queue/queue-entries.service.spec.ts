import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Department } from 'common/enums/department.enum';
import { QueueEntry } from './entities/queue-entry.entity';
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
