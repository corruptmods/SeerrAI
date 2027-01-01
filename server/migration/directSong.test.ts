import dataSource from '@server/datasource';
import { AddDirectSong1799400000000 as PostgresMigration } from '@server/migration/postgres/1799400000000-AddDirectSong';
import { AddDirectSong1799400000000 as SqliteMigration } from '@server/migration/sqlite/1799400000000-AddDirectSong';
import { setupTestDb } from '@server/test/db';
import { isPgsql } from '@server/utils/dbType';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

/* Playlist songs Seerr itself saves into the music library. */

setupTestDb();

describe('the directly saved songs migration', () => {
  it('adds the table, and takes it away again', async () => {
    const migration = isPgsql ? new PostgresMigration() : new SqliteMigration();
    const runner = dataSource.createQueryRunner();
    try {
      await migration.down(runner);
      assert.equal(await runner.hasTable('direct_song'), false);
      await migration.up(runner);
      assert.equal(await runner.hasTable('direct_song'), true);
    } finally {
      await runner.release();
    }

    const pending = await dataSource.driver.createSchemaBuilder().log();
    assert.deepEqual(
      pending.upQueries
        .map((query) => query.query)
        .filter((query) =>
          /direct_song|media_list_song|song_request/.test(query)
        ),
      []
    );
  });
});
