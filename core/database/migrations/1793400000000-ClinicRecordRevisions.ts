import { MigrationInterface, QueryRunner } from 'typeorm';

export class ClinicRecordRevisions1793400000000 implements MigrationInterface {
  name = 'ClinicRecordRevisions1793400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "clinic_record_revisions" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP WITH TIME ZONE, "metadata" jsonb, "recordId" uuid NOT NULL, "data" jsonb NOT NULL, "flags" jsonb, "reason" character varying(255) NOT NULL, "editedById" uuid NOT NULL, CONSTRAINT "PK_659975b7317f41a67cc3bbfa539" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_bb89b1a704342b65d808c21772" ON "clinic_record_revisions"  ("recordId") `,
    );
    await queryRunner.query(
      `ALTER TABLE "clinic_records" ADD "amendedAt" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "clinic_records" ADD "amendedById" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "clinic_records" ADD CONSTRAINT "FK_e47d1f95da2c11149eeb0da8e6c" FOREIGN KEY ("amendedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "clinic_record_revisions" ADD CONSTRAINT "FK_bb89b1a704342b65d808c217727" FOREIGN KEY ("recordId") REFERENCES "clinic_records"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "clinic_record_revisions" ADD CONSTRAINT "FK_2d50dcda20262ed964179610114" FOREIGN KEY ("editedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "clinic_record_revisions" DROP CONSTRAINT "FK_2d50dcda20262ed964179610114"`,
    );
    await queryRunner.query(
      `ALTER TABLE "clinic_record_revisions" DROP CONSTRAINT "FK_bb89b1a704342b65d808c217727"`,
    );
    await queryRunner.query(
      `ALTER TABLE "clinic_records" DROP CONSTRAINT "FK_e47d1f95da2c11149eeb0da8e6c"`,
    );
    await queryRunner.query(
      `ALTER TABLE "clinic_records" DROP COLUMN "amendedById"`,
    );
    await queryRunner.query(
      `ALTER TABLE "clinic_records" DROP COLUMN "amendedAt"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_bb89b1a704342b65d808c21772"`,
    );
    await queryRunner.query(`DROP TABLE "clinic_record_revisions"`);
  }
}
