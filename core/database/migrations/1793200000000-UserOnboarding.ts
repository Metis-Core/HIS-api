import { MigrationInterface, QueryRunner } from 'typeorm';

export class UserOnboarding1793200000000 implements MigrationInterface {
  name = 'UserOnboarding1793200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD "onboardedAt" TIMESTAMP WITH TIME ZONE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "onboardedAt"`);
  }
}
