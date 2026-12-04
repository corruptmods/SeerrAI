import { MediaType } from '@server/constants/media';
import dataSource, { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { AddMediaMissingSince1798900000000 as PostgresMigration } from '@server/migration/postgres/1798900000000-AddMediaMissingSince';
import { AddMediaMissingSince1798900000000 as SqliteMigration } from '@server/migration/sqlite/1798900000000-AddMediaMissingSince';
import { setupTestDb } from '@server/test/db';
import { isPgsql } from '@server/utils/dbType';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

/*
 * When the availability sync first missed each version of a title, added by
 * the migration for whichever database the tests run on (DB_TYPE=postgres for
 * Postgres).
 */

setupTestDb();

const columnsOf = async () => {
  const runner = dataSource.createQueryRunner();
  try {
    const table = await runner.getTable('media');
    return new Map(table?.columns.map((column) => [column.name, column]));
  } finally {
    await runner.release();
  }
};

describe('the media missing-since migration', () => {
  it('adds empty columns that agree with the entity', async () => {
    await getRepository(Media).save(
      new Media({ tmdbId: 7101, mediaType: MediaType.TV })
    );
    const migration = isPgsql ? new PostgresMigration() : new SqliteMigration();
    const runner = dataSource.createQueryRunner();
    try {
      await migration.down(runner);
      let columns = await columnsOf();
      assert.equal(columns.has('missingSince'), false);
      assert.equal(columns.has('missingSince4k'), false);

      await migration.up(runner);
      columns = await columnsOf();
      for (const name of ['missingSince', 'missingSince4k']) {
        assert.equal(columns.get(name)?.isNullable, true);
      }
    } finally {
      await runner.release();
    }

    const media = await getRepository(Media).findOneByOrFail({ tmdbId: 7101 });
    assert.equal(media.missingSince, null);
    assert.equal(media.missingSince4k, null);

    const when = new Date('2026-12-01T12:00:00.000Z');
    await getRepository(Media).update(media.id, { missingSince: when });
    const saved = await getRepository(Media).findOneByOrFail({ tmdbId: 7101 });
    assert.equal(new Date(saved.missingSince!).getTime(), when.getTime());

    const pending = await dataSource.driver.createSchemaBuilder().log();
    assert.deepEqual(
      pending.upQueries
        .map((query) => query.query)
        .filter((query) => /"missingSince/.test(query)),
      []
    );
  });
});
