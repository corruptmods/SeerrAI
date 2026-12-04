import { ArchiveOrgAPI, ArchiveUnavailable } from '@server/api/archiveorg';
import ProwlarrAPI from '@server/api/prowlarr';
import { getRepository } from '@server/datasource';
import BackfillCandidate from '@server/entity/BackfillCandidate';
import BackfillJob from '@server/entity/BackfillJob';
import BackfillSeries from '@server/entity/BackfillSeries';
import backfill from '@server/lib/backfill/engine';
import { BACKFILL_DEFAULTS, getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import type { FakeArchiveOrg } from '@server/test/fakeArchiveOrg';
import {
  FILM_HASH,
  FILM_TORRENT,
  ben,
  startFakeArchiveOrg,
  useFakeArchiveOrg,
} from '@server/test/fakeArchiveOrg';
import type { FilmBackfill } from '@server/test/fakeFilmBackfill';
import { FILM, stubFilmBackfill } from '@server/test/fakeFilmBackfill';
import assert from 'node:assert/strict';
import {
  after,
  afterEach,
  before,
  beforeEach,
  describe,
  it,
  mock,
} from 'node:test';

setupTestDb();

/*
 * archive.org as Backfill's fallback, end to end: Prowlarr finds nothing, a
 * stand-in archive.org has the film; it is offered for approval (never
 * taken on its own), and once approved its torrent goes to qBittorrent with
 * only the film chosen, and Radarr imports it. Off, archive.org is never
 * asked.
 */

const MB = 1024 ** 2;

let archive: FakeArchiveOrg;
let film: FilmBackfill;

before(async () => {
  archive = await startFakeArchiveOrg();
});

after(() => archive.close());

beforeEach(() => {
  useFakeArchiveOrg(archive);
  // Even with auto-approve on, an archive.org find waits for an admin.
  film = stubFilmBackfill({
    autoApprove: { enabled: true, minScore: -10_000, maxSizeGb: 100 },
  });
});

afterEach(() => {
  mock.restoreAll();
});

const searched = async (): Promise<BackfillSeries> => {
  await backfill.scan();
  const row = await getRepository(BackfillSeries).findOneOrFail({
    where: { kind: 'movie', arrId: 55 },
  });
  while (backfill.isSearching(row.id)) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return getRepository(BackfillSeries).findOneOrFail({
    where: { id: row.id },
  });
};

describe('Backfill: archive.org as a fallback', () => {
  it('is never asked while off', async () => {
    getSettings().backfill = {
      ...getSettings().backfill,
      archiveOrg: { ...BACKFILL_DEFAULTS.archiveOrg },
    };
    const row = await searched();
    assert.equal(row.status, 'none');
    assert.deepEqual(archive.asked, []);
  });

  it('is never asked for a kind of title left out', async () => {
    getSettings().backfill = {
      ...getSettings().backfill,
      archiveOrg: { enabled: true, movies: false, series: true, music: true },
    };
    await searched();
    assert.deepEqual(archive.asked, []);
  });

  it('offers what it finds for approval, then hands the approved torrent to the usual download and import', async () => {
    const row = await searched();
    assert.equal(row.status, 'found');
    const candidates = await getRepository(BackfillCandidate).find({
      where: { seriesId: row.id },
    });
    // The unrelated item is left out altogether, without being opened.
    assert.equal(candidates.length, 1);
    assert.ok(!archive.asked.includes('/metadata/lantern_song_1950'));
    const [candidate] = candidates;
    assert.equal(candidate.status, 'ready');
    assert.equal(candidate.guid, 'archive.org:glasswing_1931');
    assert.equal(candidate.indexer, 'archive.org');
    assert.equal(candidate.infoHash, FILM_HASH);
    assert.equal(candidate.summary?.fill, 1);
    const find = candidate.summary?.archive;
    assert.equal(
      find?.licence,
      'http://creativecommons.org/publicdomain/mark/1.0/'
    );
    assert.deepEqual(find?.collections, ['feature_films']);
    assert.equal(find?.confidence, 'high');
    assert.match(find?.url ?? '', /\/details\/glasswing_1931$/);
    assert.equal(find?.resolution, '640×480');

    // Not taken on its own, auto-approve or not: nothing downloads yet.
    assert.equal(await getRepository(BackfillJob).count(), 0);
    assert.equal(film.added.length, 0);

    const job = await backfill.approve(candidate.id, { mode: 'missing' });
    assert.equal(film.added.length, 1);
    assert.equal(film.added[0].hash, FILM_HASH);
    assert.ok(
      film.added[0].torrent?.equals(FILM_TORRENT),
      'archive.org’s own torrent'
    );
    assert.deepEqual(film.priorities, [
      { indexes: [1, 2], priority: 0 },
      { indexes: [0], priority: 1 },
    ]);

    film.done = true;
    await backfill.tick();
    assert.deepEqual(film.imports, [
      [{ path: '/data/backfill/glasswing_1931/Glasswing.mp4', movieId: 55 }],
    ]);
    film.movie = { ...film.movie, hasFile: true, movieFileId: 901 };
    await backfill.tick();
    const finished = await getRepository(BackfillJob).findOneOrFail({
      where: { id: job.id },
    });
    assert.equal(finished.status, 'done');
  });

  it('leaves out a search result from another year without opening it', async () => {
    film.movie = { ...FILM, year: 1958, imdbId: undefined };
    const row = await searched();
    assert.equal(row.status, 'none');
    assert.equal(
      await getRepository(BackfillCandidate).count({
        where: { seriesId: row.id },
      }),
      0
    );
    assert.deepEqual(archive.asked, ['/advancedsearch.php']);
  });

  it('keeps an approved download waiting while archive.org is busy, without failing it', async () => {
    const row = await searched();
    const candidate = await getRepository(BackfillCandidate).findOneOrFail({
      where: { seriesId: row.id, status: 'ready' },
    });
    const until = new Date(Date.now() + 30 * 60_000);
    const busy = mock.method(ArchiveOrgAPI.prototype, 'torrent', async () => {
      throw new ArchiveUnavailable('archive.org asked to slow down', until);
    });
    const job = await backfill.approve(candidate.id, { mode: 'missing' });
    // Well past the ten tries an ordinary problem gets.
    for (let i = 0; i < 12; i++) await backfill.tick();
    const waiting = await getRepository(BackfillJob).findOneOrFail({
      where: { id: job.id },
    });
    assert.equal(waiting.status, 'queued');
    assert.equal(waiting.stage, 'Waiting for archive.org');
    assert.equal(
      waiting.log?.filter((l) => /Waiting for archive\.org/.test(l.message))
        .length,
      1,
      'said once'
    );
    assert.equal(film.added.length, 0);
    // Back: the torrent is fetched and the download starts.
    busy.mock.restore();
    await backfill.tick();
    assert.equal(film.added.length, 1);
  });

  it('refuses to approve a find once rTorrent is the torrent client', async () => {
    const row = await searched();
    const candidate = await getRepository(BackfillCandidate).findOneOrFail({
      where: { seriesId: row.id, status: 'ready' },
    });
    const settings = getSettings();
    settings.downloadClients = settings.downloadClients.map((c) =>
      c.id === settings.backfill.torrentClientId
        ? { ...c, type: 'rtorrent' }
        : c
    );
    await assert.rejects(
      backfill.approve(candidate.id, { mode: 'missing' }),
      /rTorrent can’t use/
    );
    assert.equal(film.added.length, 0);
    assert.equal(await getRepository(BackfillJob).count(), 0);
  });

  it('is not searched when the usual sources found something usable', async () => {
    const searchArchive = mock.method(backfill, 'searchArchive');
    mock.method(ProwlarrAPI.prototype, 'search', async () => [
      {
        guid: 'https://indexer/1',
        title: 'Glasswing 1931 480p WEBRip',
        size: 600 * MB,
        indexerId: 3,
        indexer: 'Knaben',
        protocol: 'torrent',
        seeders: 5,
        downloadUrl: 'http://prowlarr/3/download',
      },
    ]);
    mock.method(ProwlarrAPI.prototype, 'fetchRelease', async () => ({
      kind: 'torrent',
      data: ben({
        info: {
          name: 'Glasswing 1931',
          'piece length': 4194304,
          pieces: Buffer.alloc(20),
          files: [{ length: 600 * MB, path: ['Glasswing (1931) 480p.mkv'] }],
        },
      }),
    }));
    getSettings().backfill = {
      ...getSettings().backfill,
      autoApprove: { ...getSettings().backfill.autoApprove, enabled: false },
    };
    await searched();
    assert.equal(searchArchive.mock.callCount(), 0);
    assert.deepEqual(archive.asked, []);
  });
});
