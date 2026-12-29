import type { DispensedLine } from './dispensed-line';

export class PrescriptionRemainderClosedEvent {
  static readonly channel = 'pharmacy.prescription.remainder-closed';

  constructor(
    readonly prescriptionId: string,
    readonly patientId: string,
    readonly closedById: string | null,
    readonly reason: string,
    readonly lines: readonly DispensedLine[],
  ) {}
}
