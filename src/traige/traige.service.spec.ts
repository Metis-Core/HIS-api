import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Department } from 'common/enums/department.enum';
import { PatientsService } from 'src/patients/patients.service';
import { QueueEntriesService } from 'src/queue/queue-entries.service';
import { DoctorAssignmentService } from 'src/doctors/doctor-assignment.service';
import { UsersService } from 'src/users/users.service';
import { VisitsService } from 'src/queue/visit.service';
import { TriageCategory } from 'src/queue/enums/triage-category.enum';
import { TriageAcuity } from './enums/triage-acuity.enum';
import { TriageStatus } from './enums/triage-status.enum';
import { Triage } from './entities/traige.entity';
import { TraigeService } from './traige.service';

describe('TraigeService', () => {
  let service: TraigeService;
  const repository = {
    create: jest.fn((value: unknown) => value),
    save: jest.fn(),
    find: jest.fn(),
    findOne: jest.fn(),
    createQueryBuilder: jest.fn(),
  };
  const visits = {
    raiseCategory: jest.fn(),
    findByStringId: jest.fn().mockResolvedValue({ metadata: null }),
  };
  const assignment = { assignIfNeeded: jest.fn() };
  const queueEntries = {
    ensureIntent: jest.fn(),
    completeCurrentFor: jest.fn(),
    findOpenEntryForPatient: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TraigeService,
        {
          provide: getRepositoryToken(Triage),
          useValue: repository,
        },
        { provide: VisitsService, useValue: visits },
        {
          provide: PatientsService,
          useValue: { findOne: jest.fn() },
        },
        {
          provide: UsersService,
          useValue: { findOne: jest.fn() },
        },
        {
          provide: QueueEntriesService,
          useValue: queueEntries,
        },
        { provide: DoctorAssignmentService, useValue: assignment },
      ],
    }).compile();

    service = module.get<TraigeService>(TraigeService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('treats LIKE wildcards in the search as plain text', async () => {
    const qb = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
    };
    repository.createQueryBuilder.mockReturnValue(qb);

    await service.search({ q: '50%_' });

    expect(qb.andWhere).toHaveBeenCalledWith(expect.any(String), {
      term: '%50\\%\\_%',
    });
  });

  it('raises the visit to red when triage records a level 2 acuity', async () => {
    // Arrange
    repository.save.mockResolvedValue({ id: 't1' });
    repository.findOne.mockResolvedValue({
      id: 't1',
      acuity: TriageAcuity.LEVEL_2,
      status: TriageStatus.WAITING,
    });

    // Act
    await service.createTriage(
      {
        patientId: 'p1',
        visitId: 'v1',
        acuity: TriageAcuity.LEVEL_2,
        chiefComplaint: 'Chest pain',
      },
      'nurse-1',
    );

    // Assert
    expect(visits.raiseCategory).toHaveBeenCalledWith('v1', TriageCategory.RED);
  });

  it('finishes the triage stage and assigns a doctor when the nurse records triage without a visit', async () => {
    repository.save.mockResolvedValue({ id: 't1' });
    repository.findOne.mockResolvedValue({
      id: 't1',
      patientId: 'p1',
      acuity: TriageAcuity.LEVEL_4,
      status: TriageStatus.COMPLETED,
    });
    queueEntries.findOpenEntryForPatient.mockResolvedValue({ visitId: 'v9' });

    await service.createTriage(
      {
        patientId: 'p1',
        acuity: TriageAcuity.LEVEL_4,
        chiefComplaint: 'Cough',
      },
      'nurse-1',
    );

    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({ status: TriageStatus.COMPLETED }),
    );
    expect(queueEntries.completeCurrentFor).toHaveBeenCalledWith(
      'v9',
      Department.TRIAGE,
    );
    expect(assignment.assignIfNeeded).toHaveBeenCalledWith('v9');
  });

  it('does not send a patient who came only for a procedure on to a doctor', async () => {
    repository.save.mockResolvedValue({ id: 't1' });
    repository.findOne.mockResolvedValue({
      id: 't1',
      patientId: 'p1',
      acuity: TriageAcuity.LEVEL_4,
      status: TriageStatus.COMPLETED,
    });
    queueEntries.findOpenEntryForPatient.mockResolvedValue({ visitId: 'v9' });
    visits.findByStringId.mockResolvedValueOnce({
      metadata: { initialIntents: ['triage', 'surgery'] },
    });

    await service.createTriage(
      {
        patientId: 'p1',
        acuity: TriageAcuity.LEVEL_4,
        chiefComplaint: 'Wound dressing',
      },
      'nurse-1',
    );

    expect(queueEntries.completeCurrentFor).toHaveBeenCalledWith(
      'v9',
      Department.TRIAGE,
    );
    expect(queueEntries.ensureIntent).not.toHaveBeenCalled();
    expect(assignment.assignIfNeeded).not.toHaveBeenCalled();
  });
});
