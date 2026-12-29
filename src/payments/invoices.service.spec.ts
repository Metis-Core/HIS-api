import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Brackets, WhereExpressionBuilder } from 'typeorm';
import { Visit } from 'src/queue/entities/visit.entity';
import { Invoice } from './entities/invoice.entity';
import { Payment } from './entities/payment.entity';
import { VisitCharge } from './entities/visit-charge.entity';
import { InvoicesService } from './invoices.service';

const qb = {
  leftJoinAndSelect: jest.fn().mockReturnThis(),
  andWhere: jest.fn().mockReturnThis(),
  orderBy: jest.fn().mockReturnThis(),
  addOrderBy: jest.fn().mockReturnThis(),
  skip: jest.fn().mockReturnThis(),
  take: jest.fn().mockReturnThis(),
  getManyAndCount: jest.fn(),
};
const invoices = { createQueryBuilder: jest.fn(() => qb) };

const searchConditions = () =>
  qb.andWhere.mock.calls.map(([brackets]: [Brackets]) => {
    const orWhere = jest.fn<void, [string, Record<string, string>]>();
    brackets.whereFactory({ orWhere } as unknown as WhereExpressionBuilder);
    return orWhere.mock.calls.map(
      ([sql, params]) => `${sql} ${Object.values(params).join()}`,
    );
  });

describe('InvoicesService.search', () => {
  let service: InvoicesService;

  beforeEach(async () => {
    jest.clearAllMocks();
    qb.getManyAndCount.mockResolvedValue([[], 0]);
    const module = await Test.createTestingModule({
      providers: [
        InvoicesService,
        { provide: getRepositoryToken(Invoice), useValue: invoices },
        { provide: getRepositoryToken(VisitCharge), useValue: {} },
        { provide: getRepositoryToken(Payment), useValue: {} },
        { provide: getRepositoryToken(Visit), useValue: {} },
      ],
    }).compile();
    service = module.get(InvoicesService);
  });

  it('finds an invoice by the patient full name, each word matching the number, MRN or a name', async () => {
    // Act
    await service.search({ search: ' Ruth  Atim ' });

    // Assert
    expect(searchConditions()).toEqual([
      [
        'invoice.number ILIKE :patientTerm0 %Ruth%',
        'patient.mrn ILIKE :patientTerm0 %Ruth%',
        'patient.firstName ILIKE :patientTerm0 %Ruth%',
        'patient.lastName ILIKE :patientTerm0 %Ruth%',
      ],
      [
        'invoice.number ILIKE :patientTerm1 %Atim%',
        'patient.mrn ILIKE :patientTerm1 %Atim%',
        'patient.firstName ILIKE :patientTerm1 %Atim%',
        'patient.lastName ILIKE :patientTerm1 %Atim%',
      ],
    ]);
  });

  it('adds no search condition for a blank search', async () => {
    // Act
    await service.search({ search: '   ' });

    // Assert
    expect(qb.andWhere).not.toHaveBeenCalled();
  });
});
