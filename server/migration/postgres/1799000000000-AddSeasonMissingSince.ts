import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * When the availability sync first found each version of a season missing
 * while its show is still there, until a later sync confirms the removal.
 */
export class AddSeasonMissingSince1799000000000 implements MigrationInterface {
  name = 'AddSeasonMissingSince1799000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "season" ADD "missingSince" TIMESTAMP WITH TIME ZONE`
    );
    await queryRunner.query(
      `ALTER TABLE "season" ADD "missingSince4k" TIMESTAMP WITH TIME ZONE`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "season" DROP COLUMN "missingSince4k"`
    );
    await queryRunner.query(`ALTER TABLE "season" DROP COLUMN "missingSince"`);
  }
}
