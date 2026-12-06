import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * When the availability sync first found each version of a title missing
 * everywhere, while it waits for a later sync to confirm the removal.
 */
export class AddMediaMissingSince1798900000000 implements MigrationInterface {
  name = 'AddMediaMissingSince1798900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "media" ADD "missingSince" TIMESTAMP WITH TIME ZONE`
    );
    await queryRunner.query(
      `ALTER TABLE "media" ADD "missingSince4k" TIMESTAMP WITH TIME ZONE`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "media" DROP COLUMN "missingSince4k"`);
    await queryRunner.query(`ALTER TABLE "media" DROP COLUMN "missingSince"`);
  }
}
