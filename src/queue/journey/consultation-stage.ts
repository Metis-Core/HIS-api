import { Department } from 'common/enums/department.enum';
import { VisitIntenentsEnum } from '../enums/visit-type.enum';

const STAGE_INTENT: Partial<Record<Department, VisitIntenentsEnum>> = {
  [Department.OUTPATIENT_CLINIC]: VisitIntenentsEnum.CONSULTATION,
  [Department.DENTAL]: VisitIntenentsEnum.DENTAL,
  [Department.ANTENATAL]: VisitIntenentsEnum.ANTENATAL,
};

export function consultationStageIntent(
  department: Department,
): VisitIntenentsEnum | null {
  return STAGE_INTENT[department] ?? null;
}
