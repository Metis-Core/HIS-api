import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { VisitCharge } from 'src/payments/entities/visit-charge.entity';
import { ChargeSource } from 'src/payments/enums/charge.enum';
import { InvoicesService } from 'src/payments/invoices.service';
import { BillingListener } from 'src/payments/listeners/billing.listener';
import { PaymentsService } from 'src/payments/payments.service';
import { VisitIntenentsEnum } from 'src/queue/enums/visit-type.enum';
import { VisitCheckedInEvent } from 'src/queue/events/visit-checked-in.event';
import { QueueEntriesService } from 'src/queue/queue-entries.service';
import { ServicesService } from 'src/services/services.service';
import { ConsultationType } from './enums/consultation-type.enum';
import { ConsultationStartedEvent } from './events/consultation-started.event';

type Where = { where: Pick<VisitCharge, 'visitId' | 'source'> };

const charges: Partial<VisitCharge>[] = [];
const chargesRepo = {
  findOne: jest.fn(({ where }: Where) =>
    Promise.resolve(
      charges.find(
        (charge) =>
          charge.visitId === where.visitId && charge.source === where.source,
      ) ?? null,
    ),
  ),
  create: jest.fn((value: Partial<VisitCharge>) => value),
  save: jest.fn((value: Partial<VisitCharge>) => {
    charges.push(value);
    return Promise.resolve(value);
  }),
};
const consultationService = {
  id: 'svc-consultation',
  name: 'Consultation',
  fee: 20000,
  minFee: null,
};

const consultationFees = () =>
  charges.filter((charge) => charge.source === ChargeSource.CONSULTATION);

describe('Consultation fee on the visit a consultation joins', () => {
  let billing: BillingListener;

  beforeEach(async () => {
    jest.clearAllMocks();
    charges.length = 0;
    const module = await Test.createTestingModule({
      providers: [
        BillingListener,
        PaymentsService,
        { provide: getRepositoryToken(VisitCharge), useValue: chargesRepo },
        {
          provide: ServicesService,
          useValue: {
            findConsultationService: jest
              .fn()
              .mockResolvedValue(consultationService),
          },
        },
        { provide: InvoicesService, useValue: { syncForVisit: jest.fn() } },
        { provide: QueueEntriesService, useValue: { ensureIntent: jest.fn() } },
      ],
    }).compile();
    billing = module.get(BillingListener);
  });

  it('bills a walk-in opened for a consultation once: at check-in, not again when the consultation starts', async () => {
    // Act
    await billing.onVisitCheckedIn(
      new VisitCheckedInEvent(
        'v1',
        'p1',
        'd1',
        [VisitIntenentsEnum.CONSULTATION],
        'd1',
      ),
    );
    await billing.onConsultationStarted(
      new ConsultationStartedEvent(
        'c1',
        'v1',
        'd1',
        ConsultationType.OUTPATIENT,
      ),
    );

    // Assert
    expect(consultationFees()).toEqual([
      expect.objectContaining({
        visitId: 'v1',
        amount: 20000,
        addedById: 'd1',
      }),
    ]);
  });

  it('bills a lab-only visit once when consultations join it', async () => {
    // Act
    await billing.onVisitCheckedIn(
      new VisitCheckedInEvent('v1', 'p1', 'r1', [VisitIntenentsEnum.LAB]),
    );
    await billing.onConsultationStarted(
      new ConsultationStartedEvent(
        'c1',
        'v1',
        'd1',
        ConsultationType.OUTPATIENT,
      ),
    );
    await billing.onConsultationStarted(
      new ConsultationStartedEvent(
        'c2',
        'v1',
        'd1',
        ConsultationType.OUTPATIENT,
      ),
    );

    // Assert
    expect(consultationFees()).toHaveLength(1);
  });
});
