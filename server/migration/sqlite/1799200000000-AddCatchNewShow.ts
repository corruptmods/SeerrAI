import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Catch New Episodes: each show's own choice, and the new episodes it is
 * following.
 */
export class AddCatchNewShow1799200000000 implements MigrationInterface {
  name = 'AddCatchNewShow1799200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "catch_new_show" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "serverId" integer NOT NULL, "arrId" integer NOT NULL, "title" varchar, "mode" varchar, "episodes" text NOT NULL DEFAULT ('[]'), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')), CONSTRAINT "UQ_beee1ce9c24b08619c3857501ab" UNIQUE ("serverId", "arrId"))`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "catch_new_show"`);
  }
}
