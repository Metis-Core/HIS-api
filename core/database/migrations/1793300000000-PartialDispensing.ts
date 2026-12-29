import { MigrationInterface, QueryRunner } from 'typeorm';

export class PartialDispensing1793300000000 implements MigrationInterface {
  name = 'PartialDispensing1793300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "visit_charges" ADD "referenceItemId" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "prescription_items" ADD "closedReason" character varying(255)`,
    );
    await queryRunner.query(
      `ALTER TABLE "prescription_items" ADD "closedAt" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "prescription_items" ADD "closedById" uuid`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."prescription_items_status_enum" ADD VALUE 'not_given'`,
    );
    await queryRunner.query(
      `ALTER TABLE "prescription_items" ADD CONSTRAINT "FK_c524aecdf04317e679638e5f6d6" FOREIGN KEY ("closedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "prescription_items" DROP CONSTRAINT "FK_c524aecdf04317e679638e5f6d6"`,
    );
    await queryRunner.query(
      `UPDATE "prescription_items" SET "status" = 'cancelled' WHERE "status" = 'not_given'`,
    );
    await queryRunner.query(
      `ALTER TABLE "prescription_items" ALTER COLUMN "status" DROP DEFAULT`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."prescription_items_status_enum_old" AS ENUM('pending', 'partial', 'dispensed', 'cancelled')`,
    );
    await queryRunner.query(
      `ALTER TABLE "prescription_items" ALTER COLUMN "status" TYPE "public"."prescription_items_status_enum_old" USING "status"::"text"::"public"."prescription_items_status_enum_old"`,
    );
    await queryRunner.query(
      `DROP TYPE "public"."prescription_items_status_enum"`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."prescription_items_status_enum_old" RENAME TO "prescription_items_status_enum"`,
    );
    await queryRunner.query(
      `ALTER TABLE "prescription_items" ALTER COLUMN "status" SET DEFAULT 'pending'`,
    );
    await queryRunner.query(
      `ALTER TABLE "prescription_items" DROP COLUMN "closedById"`,
    );
    await queryRunner.query(
      `ALTER TABLE "prescription_items" DROP COLUMN "closedAt"`,
    );
    await queryRunner.query(
      `ALTER TABLE "prescription_items" DROP COLUMN "closedReason"`,
    );
    await queryRunner.query(
      `ALTER TABLE "visit_charges" DROP COLUMN "referenceItemId"`,
    );
  }
}
