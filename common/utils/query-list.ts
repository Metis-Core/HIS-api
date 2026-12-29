import type { TransformFnParams } from 'class-transformer';
import { Brackets, SelectQueryBuilder, ObjectLiteral } from 'typeorm';
import { containsPattern } from './like-pattern';

/** class-transformer helper: "a,b" (or repeated ?x=a&x=b) becomes ['a', 'b']. */
export const toList = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string'
    ? value
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
    : value;

export const toOptionalBoolean = ({
  obj,
  key,
}: TransformFnParams): boolean | undefined => {
  const raw: unknown = (obj as Record<string, unknown>)[key];
  if (raw === undefined || raw === null || raw === '') return undefined;
  return raw === true || raw === 'true';
};

/** Narrows a list by patient name, MRN or phone; every word must match one of them. */
export function wherePatientMatches<T extends ObjectLiteral>(
  qb: SelectQueryBuilder<T>,
  patientAlias: string,
  search?: string,
  fields: readonly string[] = ['firstName', 'lastName', 'mrn', 'phone'],
): void {
  const words = search?.trim().split(/\s+/).filter(Boolean) ?? [];
  const columns = fields.map((field) =>
    field.includes('.') ? field : `${patientAlias}.${field}`,
  );
  words.forEach((word, index) => {
    const param = `patientTerm${index}`;
    qb.andWhere(
      new Brackets((sub) => {
        columns.forEach((column) =>
          sub.orWhere(`${column} ILIKE :${param}`, {
            [param]: containsPattern(word),
          }),
        );
      }),
    );
  });
}
