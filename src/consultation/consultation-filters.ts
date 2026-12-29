import { SelectQueryBuilder } from 'typeorm';
import { containsPattern } from 'common/utils/like-pattern';
import { Consultation } from './entities/consultation.entity';
import { QueryConsultationsDto } from './dto/query-consultations.dto';

type Filterable = Pick<
  QueryConsultationsDto,
  | 'patientId'
  | 'doctorId'
  | 'visitId'
  | 'triageId'
  | 'status'
  | 'type'
  | 'department'
>;

const EQUALS: ReadonlyArray<keyof Filterable> = [
  'patientId',
  'doctorId',
  'visitId',
  'triageId',
  'status',
  'type',
  'department',
];

const RANGES: ReadonlyArray<{
  key: keyof QueryConsultationsDto;
  column: 'startedAt' | 'createdAt';
  op: '>=' | '<=';
}> = [
  { key: 'startedFrom', column: 'startedAt', op: '>=' },
  { key: 'startedTo', column: 'startedAt', op: '<=' },
  { key: 'createdFrom', column: 'createdAt', op: '>=' },
  { key: 'createdTo', column: 'createdAt', op: '<=' },
];

const TEXT_MATCH = `(
  consultation.chiefComplaint ILIKE :term OR
  consultation.diagnosis ILIKE :term OR
  EXISTS (
    SELECT 1 FROM "consultation_diagnoses" coded
    WHERE coded."consultationId" = consultation.id
      AND (coded.code ILIKE :term OR coded.title ILIKE :term)
  ) OR
  patient.mrn ILIKE :term OR
  patient.firstName ILIKE :term OR
  patient.lastName ILIKE :term
)`;

/** Applies the list filters to a query on alias `consultation` joined to `patient`. */
export function applyConsultationFilters(
  qb: SelectQueryBuilder<Consultation>,
  query: QueryConsultationsDto,
): SelectQueryBuilder<Consultation> {
  EQUALS.filter((key) => query[key]).forEach((key) =>
    qb.andWhere(`consultation.${key} = :${key}`, { [key]: query[key] }),
  );
  RANGES.filter(({ key }) => query[key]).forEach(({ key, column, op }) =>
    qb.andWhere(`consultation.${column} ${op} :${key}`, { [key]: query[key] }),
  );
  const term = query.q?.trim();
  if (term) qb.andWhere(TEXT_MATCH, { term: containsPattern(term) });
  return qb;
}
