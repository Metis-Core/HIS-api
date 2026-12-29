import { BadRequestException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import { Department } from 'common/enums/department.enum';
import { RequestContext } from 'core/request-context/request-context';
import { InventoryItem } from 'src/inventory/entities/inventory-item.entity';
import { InventoryStockService } from 'src/inventory/inventory-stock.service';
import { PatientsService } from 'src/patients/patients.service';
import { QueueEntriesService } from 'src/queue/queue-entries.service';
import { UsersService } from 'src/users/users.service';
import { Dispense } from './entities/dispense.entity';
import { PrescriptionItem } from './entities/prescription-item.entity';
import { Prescription } from './entities/prescription.entity';
import { PrescriptionItemStatus } from './enums/prescription-item-status.enum';
import { PrescriptionStatus } from './enums/prescription-status.enum';
import { PrescriptionCancelledEvent } from './events/prescription-cancelled.event';
import { PrescriptionCreatedEvent } from './events/prescription-created.event';
import { PrescriptionRemainderClosedEvent } from './events/prescription-remainder-closed.event';
import { PharmacyService } from './pharmacy.service';

const STILL_DUE = In([
  PrescriptionItemStatus.PENDING,
  PrescriptionItemStatus.PARTIAL,
]);

const manager = {
  create: jest.fn((_target: unknown, value: object) => ({ ...value })),
  save: jest.fn((value: unknown) => Promise.resolve(value)),
  update: jest.fn(),
  find: jest.fn(),
  findOne: jest.fn(),
  findOneOrFail: jest.fn(),
  count: jest.fn(),
};
const dataSource = {
  manager,
  transaction: jest.fn((work: (m: typeof manager) => unknown) => work(manager)),
};
const prescriptions = { findOne: jest.fn() };
const inventoryItems = { find: jest.fn() };
const events = { emit: jest.fn() };
const queueEntries = { completeCurrentFor: jest.fn(), ensureIntent: jest.fn() };
const stock = { recordTransaction: jest.fn(), notifyIfLow: jest.fn() };
const found = { findOne: jest.fn().mockResolvedValue({ id: 'found' }) };

const line = (overrides: Partial<PrescriptionItem> = {}) =>
  ({
    id: 'pi1',
    prescriptionId: 'rx1',
    itemId: 'i1',
    item: { name: 'Amoxicillin 500 mg' },
    quantity: 15,
    dispensedQuantity: 10,
    status: PrescriptionItemStatus.PARTIAL,
    ...overrides,
  }) as PrescriptionItem;

const paracetamol = (overrides: Partial<PrescriptionItem> = {}) =>
  line({
    id: 'pi2',
    itemId: 'i2',
    item: { name: 'Paracetamol 500 mg' } as InventoryItem,
    quantity: 20,
    dispensedQuantity: 20,
    status: PrescriptionItemStatus.DISPENSED,
    ...overrides,
  });

const prescription = (
  status: PrescriptionStatus,
  items: PrescriptionItem[] = [line()],
) => ({ id: 'rx1', patientId: 'p1', consultationId: 'c1', status, items });

describe('PharmacyService', () => {
  let service: PharmacyService;

  const closeRemaining = () =>
    RequestContext.run({ correlationId: 'req-1', userId: 'ph1' }, () =>
      service.closeRemaining('rx1', { reason: 'Out of stock' }),
    );

  beforeEach(async () => {
    jest.clearAllMocks();
    manager.findOne.mockResolvedValue({ id: 'c1', visitId: 'v1' });
    manager.count.mockResolvedValue(0);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PharmacyService,
        { provide: getRepositoryToken(Prescription), useValue: prescriptions },
        { provide: getRepositoryToken(PrescriptionItem), useValue: {} },
        { provide: getRepositoryToken(Dispense), useValue: {} },
        {
          provide: getRepositoryToken(InventoryItem),
          useValue: inventoryItems,
        },
        { provide: PatientsService, useValue: found },
        { provide: UsersService, useValue: found },
        { provide: InventoryStockService, useValue: stock },
        { provide: DataSource, useValue: dataSource },
        { provide: EventEmitter2, useValue: events },
        { provide: QueueEntriesService, useValue: queueEntries },
      ],
    }).compile();
    service = module.get(PharmacyService);
  });

  describe('closeRemaining', () => {
    it('closes what is still due with the reason and who, and finishes a part-given prescription as dispensed', async () => {
      prescriptions.findOne.mockResolvedValue(
        prescription(PrescriptionStatus.PARTIALLY_DISPENSED, [
          line(),
          paracetamol(),
        ]),
      );
      manager.find.mockResolvedValue([
        line({ status: PrescriptionItemStatus.NOT_GIVEN }),
        paracetamol(),
      ]);

      await closeRemaining();

      expect(manager.update).toHaveBeenCalledWith(
        PrescriptionItem,
        { prescriptionId: 'rx1', status: STILL_DUE },
        {
          status: PrescriptionItemStatus.NOT_GIVEN,
          closedReason: 'Out of stock',
          closedAt: expect.any(Date) as Date,
          closedById: 'ph1',
        },
      );
      expect(manager.update).toHaveBeenCalledWith(
        Prescription,
        { id: 'rx1' },
        { status: PrescriptionStatus.DISPENSED },
      );
      expect(events.emit).toHaveBeenCalledWith(
        PrescriptionRemainderClosedEvent.channel,
        new PrescriptionRemainderClosedEvent(
          'rx1',
          'p1',
          'ph1',
          'Out of stock',
          [
            {
              prescriptionItemId: 'pi1',
              name: 'Amoxicillin 500 mg',
              dispensedQuantity: 10,
            },
            {
              prescriptionItemId: 'pi2',
              name: 'Paracetamol 500 mg',
              dispensedQuantity: 20,
            },
          ],
        ),
      );
    });

    it('finishes the prescription as cancelled when nothing at all was given', async () => {
      const untouched = line({
        dispensedQuantity: 0,
        status: PrescriptionItemStatus.PENDING,
      });
      prescriptions.findOne.mockResolvedValue(
        prescription(PrescriptionStatus.PENDING, [untouched]),
      );
      manager.find.mockResolvedValue([
        { ...untouched, status: PrescriptionItemStatus.NOT_GIVEN },
      ]);

      await closeRemaining();

      expect(manager.update).toHaveBeenCalledWith(
        Prescription,
        { id: 'rx1' },
        { status: PrescriptionStatus.CANCELLED },
      );
    });

    it('completes the pharmacy stage when no other prescription on the visit is open', async () => {
      prescriptions.findOne.mockResolvedValue(
        prescription(PrescriptionStatus.PARTIALLY_DISPENSED),
      );
      manager.find.mockResolvedValue([line()]);

      await closeRemaining();

      expect(queueEntries.completeCurrentFor).toHaveBeenCalledWith(
        'v1',
        Department.MAIN_PHARMACY,
      );
    });

    it('keeps the patient in the pharmacy queue while another prescription on the visit is open', async () => {
      prescriptions.findOne.mockResolvedValue(
        prescription(PrescriptionStatus.PARTIALLY_DISPENSED),
      );
      manager.find.mockResolvedValue([line()]);
      manager.count.mockResolvedValue(1);

      await closeRemaining();

      expect(queueEntries.completeCurrentFor).not.toHaveBeenCalled();
    });

    it.each([
      [
        PrescriptionStatus.CANCELLED,
        'Cancelled prescriptions have nothing left to close',
      ],
      [
        PrescriptionStatus.DISPENSED,
        'Fully dispensed prescriptions have nothing left to close',
      ],
    ])('refuses a %s prescription', async (status, message) => {
      prescriptions.findOne.mockResolvedValue(prescription(status));

      const act = closeRemaining();

      await expect(act).rejects.toThrow(new BadRequestException(message));
      expect(manager.update).not.toHaveBeenCalled();
      expect(events.emit).not.toHaveBeenCalled();
    });
  });

  it('tells billing how much of each medicine was handed over when a prescription is cancelled', async () => {
    prescriptions.findOne.mockResolvedValue(
      prescription(PrescriptionStatus.PARTIALLY_DISPENSED),
    );

    await service.cancelPrescription('rx1');

    expect(manager.update).toHaveBeenCalledWith(
      PrescriptionItem,
      { prescriptionId: 'rx1', status: STILL_DUE },
      { status: PrescriptionItemStatus.CANCELLED },
    );
    expect(events.emit).toHaveBeenCalledWith(
      PrescriptionCancelledEvent.channel,
      new PrescriptionCancelledEvent('rx1', [
        {
          prescriptionItemId: 'pi1',
          name: 'Amoxicillin 500 mg',
          dispensedQuantity: 10,
        },
      ]),
    );
  });

  it('bills each prescribed medicine against its prescription item', async () => {
    inventoryItems.find.mockResolvedValue([{ id: 'i1', isActive: true }]);
    manager.save.mockImplementationOnce((value: object) =>
      Promise.resolve({ id: 'rx1', ...value }),
    );
    manager.findOneOrFail.mockResolvedValue({
      id: 'rx1',
      patientId: 'p1',
      consultationId: null,
      items: [
        line({
          quantity: 15,
          item: { name: 'Amoxicillin 500 mg', unitPrice: 300 } as InventoryItem,
        }),
      ],
    });

    await service.createPrescription(
      {
        patientId: 'p1',
        visitId: 'v1',
        items: [
          { itemId: 'i1', dosage: '500mg', frequency: 'TDS', quantity: 15 },
        ],
      },
      'd1',
    );

    expect(events.emit).toHaveBeenCalledWith(
      PrescriptionCreatedEvent.name,
      expect.objectContaining({
        visitId: 'v1',
        lines: [
          {
            prescriptionItemId: 'pi1',
            name: 'Amoxicillin 500 mg',
            quantity: 15,
            unitPrice: 300,
          },
        ],
      }),
    );
  });

  describe('dispense', () => {
    const pending = () =>
      line({ dispensedQuantity: 0, status: PrescriptionItemStatus.PENDING });

    it('gives part of a medicine and leaves the rest due', async () => {
      const due = pending();
      prescriptions.findOne.mockResolvedValue(
        prescription(PrescriptionStatus.PENDING, [due]),
      );
      manager.find.mockResolvedValue([due]);

      await service.dispense(
        'rx1',
        { storeId: 's1', items: [{ prescriptionItemId: 'pi1', quantity: 10 }] },
        'ph1',
      );

      expect(due).toMatchObject({
        dispensedQuantity: 10,
        status: PrescriptionItemStatus.PARTIAL,
      });
      expect(manager.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'rx1',
          status: PrescriptionStatus.PARTIALLY_DISPENSED,
        }),
      );
      expect(queueEntries.completeCurrentFor).not.toHaveBeenCalled();
    });

    it('completes the pharmacy stage once the last medicine on the visit is given', async () => {
      const due = pending();
      prescriptions.findOne.mockResolvedValue(
        prescription(PrescriptionStatus.PENDING, [due]),
      );
      manager.find.mockResolvedValue([due]);

      await service.dispense(
        'rx1',
        { storeId: 's1', items: [{ prescriptionItemId: 'pi1', quantity: 15 }] },
        'ph1',
      );

      expect(queueEntries.completeCurrentFor).toHaveBeenCalledWith(
        'v1',
        Department.MAIN_PHARMACY,
      );
    });

    it('refuses more than is still due, naming the medicine', async () => {
      prescriptions.findOne.mockResolvedValue(
        prescription(PrescriptionStatus.PARTIALLY_DISPENSED),
      );

      const act = service.dispense(
        'rx1',
        { storeId: 's1', items: [{ prescriptionItemId: 'pi1', quantity: 6 }] },
        'ph1',
      );

      await expect(act).rejects.toThrow(
        'Only 5 of Amoxicillin 500 mg is still due',
      );
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });
  });
});
