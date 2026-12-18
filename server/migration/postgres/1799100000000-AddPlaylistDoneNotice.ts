import type { MigrationInterface, QueryRunner } from 'typeorm';

/** What a playlist last announced it was done with. */
export class AddPlaylistDoneNotice1799100000000 implements MigrationInterface {
  name = 'AddPlaylistDoneNotice1799100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "media_list" ADD "doneNotice" text`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "media_list" DROP COLUMN "doneNotice"`
    );
  }
}
