import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { RequestContext } from 'core/request-context/request-context';
import { ServicesService } from 'src/services/services.service';
import { VisitCharge } from './entities/visit-charge.entity';
import { ChargeSource, ChargeStatus } from './enums/charge.enum';
import { InvoicesService } from './invoices.service';
import { PaymentsService } from './payments.service';

describe('PaymentsService', () => {
  let service: PaymentsService;
  const repository = {
    create: jest.fn((v) => v),
    save: jest.fn(async (v) => v),
    find: jest.fn(),
    findOne: jest.fn(),
    delete: jest.fn(),
  };
  const invoices = { syncForVisit: jest.fn() };
  const servicesService = {
    findOne: jest.fn(),
    findConsultationService: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaymentsService,
        { provide: getRepositoryToken(VisitCharge), useValue: repository },
        { provide: ServicesService, useValue: servicesService },
        { provide: InvoicesService, useValue: invoices },
      ],
    }).compile();

    service = module.get<PaymentsService>(PaymentsService);
  });

  it('prices a catalog service from its fee times quantity', async () => {
    servicesService.findOne.mockResolvedValue({
      id: 's1',
      name: 'Dressing',
      fee: 5000,
    });
    const charge = await service.addCharge(
      { visitId: 'v1', serviceId: 's1', quantity: 2 },
      'u1',
    );
    expect(charge).toMatchObject({
      source: ChargeSource.SERVICE,
      unitPrice: 5000,
      amount: 10000,
    });
  });

  it('records an ad-hoc charge from description and unit price', async () => {
    const charge = await service.addCharge(
      { visitId: 'v1', description: ' Splint ', unitPrice: 7000 },
      'u1',
    );
    expect(charge).toMatchObject({
      source: ChargeSource.OTHER,
      description: 'Splint',
      amount: 7000,
    });
  });

  it('bills each lab test at its own price and keeps its lowest price', async () => {
    const rows = await service.addLabCharges(
      'v1',
      [
        { itemId: 'i1', testName: 'Haemogram', price: 20000, minPrice: 15000 },
        { itemId: 'i2', testName: 'Urinalysis', price: 8000, minPrice: null },
      ],
      'u1',
    );
    expect(rows.map((r) => r.amount)).toEqual([20000, 8000]);
    expect(rows.map((r) => r.minUnitPrice)).toEqual([15000, null]);
  });

  it('lets a manually entered charge be re-priced freely', async () => {
    const charge = await service.addCharge(
      { visitId: 'v1', description: 'Splint', unitPrice: 7000 },
      'u1',
    );
    expect(charge.minUnitPrice).toBe(0);
  });

  it('bills a radiology order at its service fee and refreshes the invoice', async () => {
    const charge = await service.addProcedureCharge(
      'v1',
      ChargeSource.RADIOLOGY,
      { id: 'o1', name: 'Chest X-ray', price: 60000, minPrice: null },
      'u1',
    );

    expect(charge).toMatchObject({
      source: ChargeSource.RADIOLOGY,
      referenceId: 'o1',
      amount: 60000,
    });
    expect(invoices.syncForVisit).toHaveBeenCalledWith('v1');
  });

  it('removes the pending charge of a cancelled order but keeps paid ones', async () => {
    repository.find.mockResolvedValue([
      { id: 'c1', visitId: 'v1', status: ChargeStatus.PENDING },
    ]);
    const remove = jest.fn();
    Object.assign(repository, { remove });

    await service.dropPendingChargesFor('o1');

    expect(repository.find).toHaveBeenCalledWith({
      where: { referenceId: 'o1', status: ChargeStatus.PENDING },
    });
    expect(remove).toHaveBeenCalled();
    expect(invoices.syncForVisit).toHaveBeenCalledWith('v1');
  });

  it('skips the consultation fee when no consultation service is priced', async () => {
    servicesService.findConsultationService.mockResolvedValue(null);
    await expect(service.addConsultationFee('v1', 'u1')).resolves.toBeNull();
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('excludes waived charges from totals', async () => {
    repository.find.mockResolvedValue([
      { amount: 10000, status: ChargeStatus.PAID },
      { amount: 5000, status: ChargeStatus.PENDING },
      { amount: 3000, status: ChargeStatus.WAIVED },
    ]);
    await expect(service.billForVisit('v1')).resolves.toMatchObject({
      total: 15000,
      outstanding: 5000,
    });
  });

  describe('adjustPrice', () => {
    const pending = (overrides: Record<string, unknown> = {}) => ({
      id: 'c1',
      visitId: 'v1',
      description: 'Dressing',
      status: ChargeStatus.PENDING,
      quantity: 2,
      unitPrice: 10000,
      listUnitPrice: 10000,
      minUnitPrice: 7000,
      amount: 20000,
      ...overrides,
    });
    const reprice = (unitPrice: number) =>
      RequestContext.run({ correlationId: 'req-1', userId: 'u2' }, () =>
        service.adjustPrice('c1', { unitPrice, reason: 'Hardship' }),
      );

    beforeEach(() => {
      Object.assign(invoices, {
        forVisit: jest.fn().mockResolvedValue({ total: 20000, paid: 0 }),
      });
    });

    it('discounts down to the minimum and records who and why', async () => {
      repository.findOne.mockResolvedValue(pending());
      await expect(reprice(7000)).resolves.toMatchObject({
        unitPrice: 7000,
        listUnitPrice: 10000,
        amount: 14000,
        priceAdjustmentReason: 'Hardship',
        priceAdjustedById: 'u2',
      });
      expect(invoices.syncForVisit).toHaveBeenCalledWith('v1');
    });

    it('rejects a price below the minimum', async () => {
      repository.findOne.mockResolvedValue(pending());
      await expect(reprice(6999)).rejects.toThrow('minimum of UGX 7,000');
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('allows raising the price above the list price', async () => {
      repository.findOne.mockResolvedValue(pending());
      await expect(reprice(12000)).resolves.toMatchObject({ amount: 24000 });
    });

    it('locks a charge without a minimum at its list price', async () => {
      repository.findOne.mockResolvedValue(pending({ minUnitPrice: null }));
      await expect(reprice(9000)).rejects.toThrow('no approved discount');
    });

    it('lets a freely priced charge go to any price', async () => {
      repository.findOne.mockResolvedValue(pending({ minUnitPrice: 0 }));
      await expect(reprice(0)).resolves.toMatchObject({ amount: 0 });
    });

    it('only re-prices pending charges', async () => {
      repository.findOne.mockResolvedValue(
        pending({ status: ChargeStatus.PAID }),
      );
      await expect(reprice(8000)).rejects.toThrow('Only pending charges');
    });

    it('refuses to lower the bill below what is already paid', async () => {
      repository.findOne.mockResolvedValue(pending());
      (
        invoices as unknown as { forVisit: jest.Mock }
      ).forVisit.mockResolvedValue({ total: 20000, paid: 18000 });
      await expect(reprice(7000)).rejects.toThrow('already paid');
    });
  });

  describe('prescription charges', () => {
    const remove = jest.fn();
    const forVisit = jest.fn();
    const amoxicillin = { prescriptionItemId: 'pi1', name: 'Amoxicillin' };
    const charge = (overrides: Partial<VisitCharge> = {}) => ({
      id: 'c1',
      visitId: 'v1',
      source: ChargeSource.PHARMACY,
      referenceId: 'rx1',
      referenceItemId: 'pi1',
      description: 'Amoxicillin',
      status: ChargeStatus.PENDING,
      quantity: 15,
      unitPrice: 300,
      amount: 4500,
      ...overrides,
    });
    const stored = (rows: ReturnType<typeof charge>[]) =>
      repository.find.mockImplementation(
        ({ where }: { where: Record<string, unknown> }) =>
          Promise.resolve(
            rows.filter((row) =>
              Object.entries(where).every(
                ([key, value]) => row[key as keyof typeof row] === value,
              ),
            ),
          ),
      );

    beforeEach(() => {
      Object.assign(repository, { remove });
      Object.assign(invoices, { forVisit });
      forVisit.mockResolvedValue({ total: 50000, paid: 0 });
    });

    it('links each priced medicine to its prescription item', async () => {
      const rows = await service.addPrescriptionCharges(
        'v1',
        'rx1',
        [
          { ...amoxicillin, quantity: 15, unitPrice: 300 },
          { prescriptionItemId: 'pi2', name: 'ORS', quantity: 2, unitPrice: 0 },
        ],
        'd1',
      );

      expect(rows).toEqual([
        expect.objectContaining({
          referenceId: 'rx1',
          referenceItemId: 'pi1',
          quantity: 15,
          amount: 4500,
        }),
      ]);
    });

    it('drops each unpaid charge to what was given at its adjusted price and removes what was never given', async () => {
      stored([
        charge({ unitPrice: 250, amount: 3750 }),
        charge({
          id: 'c2',
          referenceItemId: 'pi2',
          description: 'Paracetamol',
          quantity: 20,
          unitPrice: 100,
          amount: 2000,
        }),
      ]);

      await service.reducePrescriptionChargesToDispensed('rx1', [
        { ...amoxicillin, dispensedQuantity: 10 },
        {
          prescriptionItemId: 'pi2',
          name: 'Paracetamol',
          dispensedQuantity: 0,
        },
      ]);

      expect(repository.save).toHaveBeenCalledWith([
        expect.objectContaining({
          id: 'c1',
          quantity: 10,
          unitPrice: 250,
          amount: 2500,
        }),
      ]);
      expect(remove).toHaveBeenCalledWith([
        expect.objectContaining({ id: 'c2' }),
      ]);
      expect(invoices.syncForVisit).toHaveBeenCalledWith('v1');
    });

    it('matches a charge billed before item links by its medicine name', async () => {
      stored([charge({ referenceItemId: null })]);

      await service.reducePrescriptionChargesToDispensed('rx1', [
        {
          prescriptionItemId: 'pi9',
          name: 'Ceftriaxone',
          dispensedQuantity: 0,
        },
        { ...amoxicillin, dispensedQuantity: 5 },
      ]);

      expect(repository.save).toHaveBeenCalledWith([
        expect.objectContaining({ id: 'c1', quantity: 5, amount: 1500 }),
      ]);
      expect(remove).not.toHaveBeenCalled();
    });

    it('leaves a paid charge as it is', async () => {
      const paid = charge({ status: ChargeStatus.PAID });
      stored([paid]);

      await service.reducePrescriptionChargesToDispensed('rx1', [
        { ...amoxicillin, dispensedQuantity: 0 },
      ]);

      expect(paid).toMatchObject({ quantity: 15, amount: 4500 });
      expect(repository.save).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
      expect(invoices.syncForVisit).not.toHaveBeenCalled();
    });

    it('never takes the bill below what has already been paid', async () => {
      stored([charge()]);
      forVisit.mockResolvedValue({ total: 9500, paid: 8000 });

      await service.reducePrescriptionChargesToDispensed('rx1', [
        { ...amoxicillin, dispensedQuantity: 0 },
      ]);

      expect(repository.save).toHaveBeenCalledWith([
        expect.objectContaining({ id: 'c1', quantity: 10, amount: 3000 }),
      ]);
      expect(remove).not.toHaveBeenCalled();
    });
  });
});
