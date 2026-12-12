import QBittorrentAPI from '@server/api/downloadclients/qbittorrent';
import { getRepository } from '@server/datasource';
import BackfillJob from '@server/entity/BackfillJob';
import BackfillSeries from '@server/entity/BackfillSeries';
import backfill from '@server/lib/backfill/engine';
import { getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

/*
 * A download a finished job kept (files that didn't import, or a failed job
 * with them all in) is removed two weeks on, unless something running still
 * uses it.
 */

setupTestDb();

const DAY = 24 * 60 * 60_000;
const now = Date.parse('2026-12-12T12:00:00Z');
// Each test's sweep is due: the engine only sweeps every few hours.
let clock = now;

let nextArrId = 1;
let inClient: Set<string>;
let deleted: string[];

const job = async (
  downloadId: string,
  over: Partial<BackfillJob> = {}
): Promise<BackfillJob> => {
  const series = await getRepository(BackfillSeries).save(
    new BackfillSeries({
      serverId: 0,
      arrId: nextArrId++,
      tmdbId: 2,
      tvdbId: 3,
      title: 'Glasswing',
      year: 2020,
      seriesType: 'standard',
      status: 'found',
      missing: 0,
      searchTerms: [],
    })
  );
  return getRepository(BackfillJob).save(
    new BackfillJob({
      seriesId: series.id,
      title: 'Glasswing S01',
      status: 'done',
      protocol: 'torrent',
      clientId: 1,
      downloadId,
      finishedAt: new Date(now - 15 * DAY),
      ...over,
    })
  );
};

const stored = (id: number) =>
  getRepository(BackfillJob).findOneOrFail({ where: { id } });

beforeEach(() => {
  clock += 7 * DAY;
  inClient = new Set();
  deleted = [];
  getSettings().downloadClients = [
    {
      id: 1,
      name: 'qBittorrent',
      type: 'qbittorrent',
      hostname: '127.0.0.1',
      port: 1,
      useSsl: false,
      urlBase: '',
      apiKey: '',
      username: '',
      password: '',
    },
  ];
  mock.method(QBittorrentAPI.prototype, 'findTorrent', async (hash: string) =>
    inClient.has(hash) ? { hash } : undefined
  );
  mock.method(
    QBittorrentAPI.prototype,
    'deleteTorrent',
    async (hash: string) => {
      deleted.push(hash);
    }
  );
});

afterEach(() => {
  mock.restoreAll();
  getSettings().downloadClients = [];
});

describe('a download a finished job kept', () => {
  it('is removed two weeks after the job finished', async () => {
    const kept = await job('aaa', { status: 'failed' });
    const recent = await job('bbb', { finishedAt: new Date(clock - 3 * DAY) });
    inClient = new Set(['aaa', 'bbb']);

    assert.equal(await backfill.sweepKept(clock), 1);

    assert.deepEqual(deleted, ['aaa']);
    assert.equal((await stored(kept.id)).downloadId, null);
    assert.match(
      (await stored(kept.id)).log.map((l) => l.message).join('\n'),
      /Removed the download kept/
    );
    assert.equal((await stored(recent.id)).downloadId, 'bbb');
  });

  it('is left while a running job uses the same download', async () => {
    const kept = await job('ccc', { finishedAt: new Date(clock - 20 * DAY) });
    await job('ccc', { status: 'downloading', finishedAt: null });
    inClient = new Set(['ccc']);

    assert.equal(await backfill.sweepKept(clock), 0);
    assert.deepEqual(deleted, []);
    assert.equal((await stored(kept.id)).downloadId, 'ccc');
  });

  it('is only forgotten when it is already gone from the client', async () => {
    const gone = await job('ddd', { finishedAt: new Date(clock - 20 * DAY) });

    assert.equal(await backfill.sweepKept(clock), 0);
    assert.deepEqual(deleted, []);
    assert.equal((await stored(gone.id)).downloadId, null);
  });
});
