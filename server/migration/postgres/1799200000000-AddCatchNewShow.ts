import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Catch New Episodes: each show's own choice, and the new episodes it is
 * following.
 */
export class AddCatchNewShow1799200000000 implements MigrationInterface {
  name = 'AddCatchNewShow1799200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "catch_new_show" ("id" SERIAL NOT NULL, "serverId" integer NOT NULL, "arrId" integer NOT NULL, "title" character varying, "mode" character varying, "episodes" text NOT NULL DEFAULT '[]', "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_beee1ce9c24b08619c3857501ab" UNIQUE ("serverId", "arrId"), CONSTRAINT "PK_f47453110f79a46e7140a99b918" PRIMARY KEY ("id"))`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "catch_new_show"`);
  }
}
