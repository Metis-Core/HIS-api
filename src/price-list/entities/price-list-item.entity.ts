import { ViewColumn, ViewEntity } from 'typeorm';
import { PriceListKind } from '../enums/price-list-kind.enum';

@ViewEntity({
  name: 'price_list',
  expression: `
    SELECT s."id" AS "id", 'service'::varchar AS "kind", s."name" AS "name", s."code" AS "code",
      NULL::varchar AS "abbreviation", NULL::varchar AS "category",
      s."fee" AS "price", s."minFee" AS "minPrice", s."isActive" AS "isActive"
    FROM "services" s WHERE s."deletedAt" IS NULL
    UNION ALL
    SELECT t."id", 'lab'::varchar, t."name", t."code", t."abbreviation", t."category"::varchar,
      t."price", t."minPrice", t."isActive"
    FROM "lab_tests" t WHERE t."deletedAt" IS NULL
    UNION ALL
    SELECT p."id", (CASE p."kind" WHEN 'radiology' THEN 'imaging' ELSE 'procedure' END)::varchar,
      p."name", p."code", p."abbreviation", p."category"::varchar, p."price", p."minPrice", p."isActive"
    FROM "procedure_tests" p WHERE p."deletedAt" IS NULL
  `,
})
export class PriceListItem {
  @ViewColumn()
  id: string;

  @ViewColumn()
  kind: PriceListKind;

  @ViewColumn()
  name: string;

  @ViewColumn()
  code: string | null;

  @ViewColumn()
  abbreviation: string | null;

  @ViewColumn()
  category: string | null;

  @ViewColumn()
  price: number;

  @ViewColumn()
  minPrice: number | null;

  @ViewColumn()
  isActive: boolean;
}
