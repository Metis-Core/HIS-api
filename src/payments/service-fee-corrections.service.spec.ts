import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Service } from 'src/services/entities/service.entity';
import { VisitCharge } from './entities/visit-charge.entity';
import { ChargeSource, ChargeStatus } from './enums/charge.enum';
import { InvoicesService } from './invoices.service';
import { PaymentsService } from './payments.service';
import { ServiceFeeCorrectionsService } from './service-fee-corrections.service';

const billedQuery = {
  innerJoin: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  andWhere: jest.fn().mockReturnThis(),
  orderBy: jest.fn().mockReturnThis(),
  getMany: jest.fn(),
};
const charges = {
  createQueryBuilder: jest.fn(() => billedQuery),
  remove: jest.fn((charge: VisitCharge) => Promise.resolve(charge)),
};
const invoices = { syncForVisit: jest.fn() };
const payments = { addServiceFee: jest.fn() };

const typhoidCharge = (status: ChargeStatus, id: string) =>
  ({
    id,
    visitId: 'v1',
    source: ChargeSource.SERVICE,
    referenceId: 'svc-typhoid',
    description: 'Typhoid conjugate',
    amount: 30000,
    status,
  }) as VisitCharge;

describe('ServiceFeeCorrectionsService', () => {
  let service: ServiceFeeCorrectionsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    billedQuery.getMany.mockResolvedValue([]);
    payments.addServiceFee.mockResolvedValue({ id: 'c-hepa', amount: 45000 });
    const module = await Test.createTestingModule({
      providers: [
        ServiceFeeCorrectionsService,
        { provide: getRepositoryToken(VisitCharge), useValue: charges },
        { provide: InvoicesService, useValue: invoices },
        { provide: PaymentsService, useValue: payments },
      ],
    }).compile();
    service = module.get(ServiceFeeCorrectionsService);
  });

  it('removes one pending charge for the old service on the visit, then bills the new one', async () => {
    // Arrange
    const pending = typhoidCharge(ChargeStatus.PENDING, 'c-pending');
    billedQuery.getMany.mockResolvedValue([
      typhoidCharge(ChargeStatus.PAID, 'c-paid'),
      pending,
      typhoidCharge(ChargeStatus.PENDING, 'c-older'),
    ]);

    // Act
    const result = await service.replaceServiceFee(
      'v1',
      'VAC_TYPHOID',
      'VAC_HEPA',
      'n1',
    );

    // Assert
    expect(billedQuery.innerJoin).toHaveBeenCalledWith(
      Service,
      'service',
      'service.id = charge.referenceId AND service.code = :code',
      { code: 'VAC_TYPHOID' },
    );
    expect(billedQuery.where).toHaveBeenCalledWith(
      'charge.visitId = :visitId',
      { visitId: 'v1' },
    );
    expect(charges.remove).toHaveBeenCalledTimes(1);
    expect(charges.remove).toHaveBeenCalledWith(pending);
    expect(invoices.syncForVisit).toHaveBeenCalledWith('v1');
    expect(payments.addServiceFee).toHaveBeenCalledWith('v1', 'VAC_HEPA', 'n1');
    expect(result).toEqual({
      removed: pending,
      keptPaid: null,
      added: { id: 'c-hepa', amount: 45000 },
    });
  });

  it('keeps a charge that is already paid and reports it, then still bills the new service', async () => {
    // Arrange
    const paid = typhoidCharge(ChargeStatus.PAID, 'c-paid');
    billedQuery.getMany.mockResolvedValue([
      typhoidCharge(ChargeStatus.WAIVED, 'c-waived'),
      paid,
    ]);

    // Act
    const result = await service.replaceServiceFee(
      'v1',
      'VAC_TYPHOID',
      'VAC_HEPA',
      'n1',
    );

    // Assert
    expect(charges.remove).not.toHaveBeenCalled();
    expect(invoices.syncForVisit).not.toHaveBeenCalled();
    expect(result.keptPaid).toBe(paid);
    expect(payments.addServiceFee).toHaveBeenCalledWith('v1', 'VAC_HEPA', 'n1');
  });

  it('only removes the old charge when the new vaccine is free', async () => {
    // Arrange
    billedQuery.getMany.mockResolvedValue([
      typhoidCharge(ChargeStatus.PENDING, 'c-pending'),
    ]);

    // Act
    const result = await service.replaceServiceFee(
      'v1',
      'VAC_TYPHOID',
      null,
      'n1',
    );

    // Assert
    expect(charges.remove).toHaveBeenCalledTimes(1);
    expect(payments.addServiceFee).not.toHaveBeenCalled();
    expect(result.added).toBeNull();
  });

  it('only bills the new vaccine when the old one was free', async () => {
    // Act
    await service.replaceServiceFee('v1', null, 'VAC_HEPA', 'n1');

    // Assert
    expect(charges.createQueryBuilder).not.toHaveBeenCalled();
    expect(charges.remove).not.toHaveBeenCalled();
    expect(payments.addServiceFee).toHaveBeenCalledWith('v1', 'VAC_HEPA', 'n1');
  });

  it('changes nothing when the service code is the same', async () => {
    // Act
    const result = await service.replaceServiceFee(
      'v1',
      'VAC_TYPHOID',
      'VAC_TYPHOID',
      'n1',
    );

    // Assert
    expect(charges.createQueryBuilder).not.toHaveBeenCalled();
    expect(payments.addServiceFee).not.toHaveBeenCalled();
    expect(result).toEqual({ removed: null, keptPaid: null, added: null });
  });
});
