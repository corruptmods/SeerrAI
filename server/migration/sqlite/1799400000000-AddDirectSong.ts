import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Playlist songs Seerr itself saves into the music library. */
export class AddDirectSong1799400000000 implements MigrationInterface {
  name = 'AddDirectSong1799400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "direct_song" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "key" varchar NOT NULL, "title" varchar NOT NULL, "artistName" varchar NOT NULL, "length" integer NOT NULL, "albumTitle" varchar, "trackNumber" integer, "mainArtist" varchar, "userId" integer NOT NULL, "status" varchar NOT NULL DEFAULT ('searching'), "percent" integer, "searches" integer NOT NULL DEFAULT (0), "searchAgainAt" datetime, "download" text, "tried" text NOT NULL DEFAULT ('[]'), "savedPath" varchar, "startedAt" datetime, "createdAt" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP), "updatedAt" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP))`
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_d72f45d44ec7bbdd5ab0268e30" ON "direct_song" ("key") `
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_6935589a25b3cd4df0877e38c8" ON "direct_song" ("userId") `
    );
    await queryRunner.query(
      `ALTER TABLE "media_list_song" ADD COLUMN "directId" integer`
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_fd127b320fe042aa25c0df448f" ON "media_list_song" ("directId") `
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_fd127b320fe042aa25c0df448f"`);
    await queryRunner.query(
      `ALTER TABLE "media_list_song" DROP COLUMN "directId"`
    );
    await queryRunner.query(`DROP INDEX "IDX_6935589a25b3cd4df0877e38c8"`);
    await queryRunner.query(`DROP INDEX "IDX_d72f45d44ec7bbdd5ab0268e30"`);
    await queryRunner.query(`DROP TABLE "direct_song"`);
  }
}
