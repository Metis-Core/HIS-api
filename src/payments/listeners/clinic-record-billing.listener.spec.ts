import { Logger } from '@nestjs/common';
import { ClinicRecordKind } from 'src/clinic/enums/clinic-record-kind.enum';
import { ClinicRecordAmendedEvent } from 'src/clinic/events/clinic-record-amended.event';
import { ServiceFeeCorrectionsService } from '../service-fee-corrections.service';
import { ClinicRecordBillingListener } from './clinic-record-billing.listener';

const corrections = { replaceServiceFee: jest.fn() };
const listener = new ClinicRecordBillingListener(
  corrections as unknown as ServiceFeeCorrectionsService,
);

const amended = (
  visitId: string | null,
  from: string | null,
  to: string | null,
) =>
  new ClinicRecordAmendedEvent(
    'r1',
    ClinicRecordKind.IMMUNIZATION,
    'p1',
    visitId,
    'n1',
    from,
    to,
  );

describe('ClinicRecordBillingListener', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    corrections.replaceServiceFee.mockResolvedValue({
      removed: null,
      keptPaid: null,
      added: null,
    });
  });

  it('moves the visit charge to the new vaccine, billed to the editor', async () => {
    // Act
    await listener.onClinicRecordAmended(
      amended('v1', 'VAC_TYPHOID', 'VAC_HEPA'),
    );

    // Assert
    expect(corrections.replaceServiceFee).toHaveBeenCalledWith(
      'v1',
      'VAC_TYPHOID',
      'VAC_HEPA',
      'n1',
    );
  });

  it.each([
    ['the record has no visit', amended(null, 'VAC_TYPHOID', 'VAC_HEPA')],
    ['the charge code is the same', amended('v1', 'VAC_HEPA', 'VAC_HEPA')],
    ['neither vaccine is charged', amended('v1', null, null)],
  ])('leaves billing alone when %s', async (_case, event) => {
    // Act
    await listener.onClinicRecordAmended(event);

    // Assert
    expect(corrections.replaceServiceFee).not.toHaveBeenCalled();
  });

  it('logs a paid charge it had to keep', async () => {
    // Arrange
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    corrections.replaceServiceFee.mockResolvedValue({
      removed: null,
      keptPaid: { description: 'Typhoid conjugate' },
      added: null,
    });

    // Act
    await listener.onClinicRecordAmended(
      amended('v1', 'VAC_TYPHOID', 'VAC_HEPA'),
    );

    // Assert
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(
        '"Typhoid conjugate" on visit v1 is already paid',
      ),
    );
    warn.mockRestore();
  });
});
