import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Playlist songs Seerr itself saves into the music library. */
export class AddDirectSong1799400000000 implements MigrationInterface {
  name = 'AddDirectSong1799400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "direct_song" ("id" SERIAL NOT NULL, "key" character varying NOT NULL, "title" character varying NOT NULL, "artistName" character varying NOT NULL, "length" integer NOT NULL, "albumTitle" character varying, "trackNumber" integer, "mainArtist" character varying, "userId" integer NOT NULL, "status" character varying NOT NULL DEFAULT 'searching', "percent" integer, "searches" integer NOT NULL DEFAULT '0', "searchAgainAt" TIMESTAMP WITH TIME ZONE, "download" text, "tried" text NOT NULL DEFAULT '[]', "savedPath" character varying, "startedAt" TIMESTAMP WITH TIME ZONE, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_2846a7767dc2182e22522a8251e" PRIMARY KEY ("id"))`
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_d72f45d44ec7bbdd5ab0268e30" ON "direct_song" ("key") `
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_6935589a25b3cd4df0877e38c8" ON "direct_song" ("userId") `
    );
    await queryRunner.query(
      `ALTER TABLE "media_list_song" ADD "directId" integer`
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
