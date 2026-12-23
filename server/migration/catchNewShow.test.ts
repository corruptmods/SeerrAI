import dataSource from '@server/datasource';
import { AddCatchNewShow1799200000000 as PostgresMigration } from '@server/migration/postgres/1799200000000-AddCatchNewShow';
import { AddCatchNewShow1799200000000 as SqliteMigration } from '@server/migration/sqlite/1799200000000-AddCatchNewShow';
import { setupTestDb } from '@server/test/db';
import { isPgsql } from '@server/utils/dbType';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

/*
 * Catch New Episodes' per-show table: added by the migration for whichever
 * database the tests run on, and nothing left for the schema to change
 * after it.
 */

setupTestDb();

describe('the Catch New Episodes migration', () => {
  it('adds the table, and takes it away again', async () => {
    const migration = isPgsql ? new PostgresMigration() : new SqliteMigration();
    const runner = dataSource.createQueryRunner();
    try {
      await migration.down(runner);
      assert.equal(await runner.hasTable('catch_new_show'), false);
      await migration.up(runner);
      assert.equal(await runner.hasTable('catch_new_show'), true);
    } finally {
      await runner.release();
    }

    const pending = await dataSource.driver.createSchemaBuilder().log();
    assert.deepEqual(
      pending.upQueries
        .map((query) => query.query)
        .filter((query) => /catch_new_show/.test(query)),
      []
    );
  });
});
