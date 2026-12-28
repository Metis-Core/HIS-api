import { MigrationInterface, QueryRunner } from 'typeorm';

export class CataloguePricing1793100000000 implements MigrationInterface {
  name = 'CataloguePricing1793100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "lab_tests" ADD "minPrice" integer`);
    await queryRunner.query(
      `ALTER TABLE "procedure_tests" ADD "minPrice" integer`,
    );
    await queryRunner.query(
      `ALTER TABLE "visit_charges" ADD "listUnitPrice" integer`,
    );
    await queryRunner.query(
      `UPDATE "visit_charges" SET "listUnitPrice" = "unitPrice"`,
    );
    await queryRunner.query(
      `ALTER TABLE "visit_charges" ALTER COLUMN "listUnitPrice" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "visit_charges" ADD "minUnitPrice" integer`,
    );
    await queryRunner.query(
      `UPDATE "visit_charges" SET "minUnitPrice" = 0 WHERE "source" IN ('pharmacy', 'other')`,
    );
    await queryRunner.query(
      `ALTER TABLE "visit_charges" ADD "priceAdjustmentReason" character varying(255)`,
    );
    await queryRunner.query(
      `ALTER TABLE "visit_charges" ADD "priceAdjustedAt" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "visit_charges" ADD "priceAdjustedById" uuid`,
    );
    await queryRunner.query(`ALTER TABLE "services" ADD "minFee" integer`);
    await queryRunner.query(
      `ALTER TABLE "visit_charges" ADD CONSTRAINT "FK_0456be98e8cffe3adec1d7aa8a3" FOREIGN KEY ("priceAdjustedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(`CREATE VIEW "price_list" AS 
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
  `);
    await queryRunner.query(
      `INSERT INTO "typeorm_metadata"("database", "schema", "table", "type", "name", "value") VALUES (DEFAULT, $1, DEFAULT, $2, $3, $4)`,
      [
        'public',
        'VIEW',
        'price_list',
        'SELECT s."id" AS "id", \'service\'::varchar AS "kind", s."name" AS "name", s."code" AS "code",\n      NULL::varchar AS "abbreviation", NULL::varchar AS "category",\n      s."fee" AS "price", s."minFee" AS "minPrice", s."isActive" AS "isActive"\n    FROM "services" s WHERE s."deletedAt" IS NULL\n    UNION ALL\n    SELECT t."id", \'lab\'::varchar, t."name", t."code", t."abbreviation", t."category"::varchar,\n      t."price", t."minPrice", t."isActive"\n    FROM "lab_tests" t WHERE t."deletedAt" IS NULL\n    UNION ALL\n    SELECT p."id", (CASE p."kind" WHEN \'radiology\' THEN \'imaging\' ELSE \'procedure\' END)::varchar,\n      p."name", p."code", p."abbreviation", p."category"::varchar, p."price", p."minPrice", p."isActive"\n    FROM "procedure_tests" p WHERE p."deletedAt" IS NULL',
      ],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "typeorm_metadata" WHERE "type" = $1 AND "name" = $2 AND "schema" = $3`,
      ['VIEW', 'price_list', 'public'],
    );
    await queryRunner.query(`DROP VIEW "price_list"`);
    await queryRunner.query(
      `ALTER TABLE "visit_charges" DROP CONSTRAINT "FK_0456be98e8cffe3adec1d7aa8a3"`,
    );
    await queryRunner.query(`ALTER TABLE "services" DROP COLUMN "minFee"`);
    await queryRunner.query(
      `ALTER TABLE "visit_charges" DROP COLUMN "priceAdjustedById"`,
    );
    await queryRunner.query(
      `ALTER TABLE "visit_charges" DROP COLUMN "priceAdjustedAt"`,
    );
    await queryRunner.query(
      `ALTER TABLE "visit_charges" DROP COLUMN "priceAdjustmentReason"`,
    );
    await queryRunner.query(
      `ALTER TABLE "visit_charges" DROP COLUMN "minUnitPrice"`,
    );
    await queryRunner.query(
      `ALTER TABLE "visit_charges" DROP COLUMN "listUnitPrice"`,
    );
    await queryRunner.query(
      `ALTER TABLE "procedure_tests" DROP COLUMN "minPrice"`,
    );
    await queryRunner.query(`ALTER TABLE "lab_tests" DROP COLUMN "minPrice"`);
  }
}
