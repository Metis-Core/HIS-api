import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { ClinicRecordAmendedEvent } from 'src/clinic/events/clinic-record-amended.event';
import { ServiceFeeCorrectionsService } from '../service-fee-corrections.service';

@Injectable()
export class ClinicRecordBillingListener {
  private readonly logger = new Logger(ClinicRecordBillingListener.name);

  constructor(private readonly corrections: ServiceFeeCorrectionsService) {}

  @OnEvent(ClinicRecordAmendedEvent.channel, { async: true })
  async onClinicRecordAmended(event: ClinicRecordAmendedEvent) {
    if (
      !event.visitId ||
      event.previousVaccineServiceCode === event.vaccineServiceCode
    ) {
      return;
    }
    try {
      const { keptPaid } = await this.corrections.replaceServiceFee(
        event.visitId,
        event.previousVaccineServiceCode,
        event.vaccineServiceCode,
        event.amendedById,
      );
      if (keptPaid) {
        this.logger.warn(
          `Record ${event.recordId} changed vaccine, but "${keptPaid.description}" on visit ${event.visitId} is already paid; it was kept and needs a manual refund or adjustment`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Failed to correct the vaccine charge for record ${event.recordId}`,
        error as Error,
      );
    }
  }
}
