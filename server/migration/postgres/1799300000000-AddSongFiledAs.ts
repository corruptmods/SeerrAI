import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The recording whose track a song only on others' compilations is imported
 * as. Playlist songs refused for that reason are asked for again.
 */
export class AddSongFiledAs1799300000000 implements MigrationInterface {
  name = 'AddSongFiledAs1799300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "song_request" ADD "filedAsMbid" character varying`
    );
    await queryRunner.query(
      `UPDATE "media_list_song" SET "state" = 'matched', "problem" = NULL WHERE "state" = 'failed' AND "problem" LIKE '%only on compilations%'`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "song_request" DROP COLUMN "filedAsMbid"`
    );
  }
}
