import { ClinicRecordKind } from '../enums/clinic-record-kind.enum';

export class ClinicRecordAmendedEvent {
  static readonly channel = 'clinic.record.amended';

  constructor(
    readonly recordId: string,
    readonly kind: ClinicRecordKind,
    readonly patientId: string,
    readonly visitId: string | null,
    readonly amendedById: string,
    readonly previousVaccineServiceCode: string | null,
    readonly vaccineServiceCode: string | null,
  ) {}
}
