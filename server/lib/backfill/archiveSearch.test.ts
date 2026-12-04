import { ArchiveOrgAPI, useArchiveOrg } from '@server/api/archiveorg';
import QBittorrentAPI from '@server/api/downloadclients/qbittorrent';
import ProwlarrAPI from '@server/api/prowlarr';
import { getRepository } from '@server/datasource';
import BackfillCandidate from '@server/entity/BackfillCandidate';
import BackfillJob from '@server/entity/BackfillJob';
import BackfillSeries from '@server/entity/BackfillSeries';
import backfill from '@server/lib/backfill/engine';
import type {
  RadarrMovieDetail,
  RadarrParseResult,
} from '@server/lib/backfill/radarr';
import BackfillRadarr from '@server/lib/backfill/radarr';
import type {
  SonarrQuality,
  SonarrQualityProfile,
} from '@server/lib/backfill/sonarr';
import notificationManager from '@server/lib/notifications';
import type { RadarrSettings } from '@server/lib/settings';
import { BACKFILL_DEFAULTS, getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { Server } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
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
const GB = 1024 ** 3;
const WEBRIP_480: SonarrQuality = {
  quality: { id: 12, name: 'WEBRip-480p' },
  revision: { version: 1, real: 0 },
};
const PROFILE: SonarrQualityProfile = {
  id: 6,
  name: 'Any',
  upgradeAllowed: true,
  cutoff: 12,
  items: [{ quality: WEBRIP_480.quality, allowed: true }],
  minFormatScore: 0,
  cutoffFormatScore: 0,
};

const FILM: RadarrMovieDetail = {
  id: 55,
  title: 'Glasswing',
  year: 1931,
  tmdbId: 9001,
  imdbId: 'tt7700001',
  runtime: 72,
  path: '/movies/Glasswing (1931)',
  qualityProfileId: 6,
  monitored: true,
  isAvailable: true,
  hasFile: false,
  movieFileId: 0,
  lastSearchTime: '2026-01-01T00:00:00Z',
};

const parse = (title: string): RadarrParseResult =>
  title.startsWith('Glasswing (1931)')
    ? {
        title,
        movie: { id: 55, title: 'Glasswing', year: 1931 },
        parsedMovieInfo: { quality: WEBRIP_480 },
      }
    : { title };

const ben = (value: unknown): Buffer => {
  if (typeof value === 'number') return Buffer.from(`i${value}e`);
  if (typeof value === 'string' || Buffer.isBuffer(value)) {
    const b = Buffer.isBuffer(value) ? value : Buffer.from(value);
    return Buffer.concat([Buffer.from(`${b.length}:`), b]);
  }
  if (Array.isArray(value)) {
    return Buffer.concat([
      Buffer.from('l'),
      ...value.map(ben),
      Buffer.from('e'),
    ]);
  }
  const dict = value as Record<string, unknown>;
  return Buffer.concat([
    Buffer.from('d'),
    ...Object.keys(dict)
      .sort()
      .flatMap((k) => [ben(k), ben(dict[k])]),
    Buffer.from('e'),
  ]);
};

const INFO = {
  name: 'glasswing_1931',
  'piece length': 4194304,
  pieces: Buffer.alloc(20),
  files: [
    { length: 600 * MB, path: ['Glasswing.mp4'] },
    { length: 2000, path: ['glasswing_1931_meta.xml'] },
    { length: 30 * MB, path: ['Glasswing_trailer.mp4'] },
  ],
};
const TORRENT = ben({
  announce: 'http://bt1.archive.org:6969/announce',
  'url-list': ['https://archive.org/download/'],
  info: INFO,
});
const HASH = createHash('sha1').update(ben(INFO)).digest('hex');

const ITEM = {
  metadata: {
    identifier: 'glasswing_1931',
    title: 'Glasswing',
    year: '1931',
    mediatype: 'movies',
    collection: ['feature_films'],
    licenseurl: 'http://creativecommons.org/publicdomain/mark/1.0/',
  },
  files: [
    {
      name: 'Glasswing.mp4',
      source: 'original',
      format: 'h.264',
      size: String(600 * MB),
      length: '4321.5',
      height: '480',
      width: '640',
    },
    {
      name: 'Glasswing_trailer.mp4',
      source: 'original',
      size: String(30 * MB),
      length: '95',
    },
    { name: 'glasswing_1931_meta.xml', source: 'metadata', format: 'Metadata' },
    {
      name: 'glasswing_1931_archive.torrent',
      source: 'metadata',
      format: 'Archive BitTorrent',
    },
  ],
};

let server: Server;
let asked: string[];

before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '', 'http://x');
    asked.push(url.pathname);
    if (url.pathname === '/advancedsearch.php') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          response: {
            numFound: 2,
            docs: [
              {
                identifier: 'glasswing_1931',
                title: 'Glasswing',
                year: '1931',
              },
              {
                identifier: 'lantern_song_1950',
                title: 'Lantern Song',
                year: '1950',
              },
            ],
          },
        })
      );
      return;
    }
    if (url.pathname === '/metadata/glasswing_1931') {
      res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify(ITEM));
      return;
    }
    if (url.pathname === '/metadata/lantern_song_1950') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          metadata: { identifier: 'lantern_song_1950', title: 'Lantern Song' },
          files: [],
        })
      );
      return;
    }
    if (
      url.pathname === '/download/glasswing_1931/glasswing_1931_archive.torrent'
    ) {
      res.writeHead(200).end(TORRENT);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});

after(() => {
  useArchiveOrg(undefined);
  server.close();
});

let movie: RadarrMovieDetail;
let added: { torrent?: Buffer; hash: string }[];
let priorities: { indexes: number[]; priority: number }[];
let imports: { path: string; movieId: number }[][];
let done: boolean;

beforeEach(() => {
  asked = [];
  added = [];
  priorities = [];
  imports = [];
  done = false;
  movie = { ...FILM };
  useArchiveOrg(
    new ArchiveOrgAPI({
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      spacingMs: 0,
      wait: async () => undefined,
    })
  );
  const settings = getSettings();
  settings.backfill = {
    ...BACKFILL_DEFAULTS,
    enabled: true,
    searchWith: 'prowlarr',
    prowlarr: {
      ...BACKFILL_DEFAULTS.prowlarr,
      hostname: 'prowlarr',
      apiKey: 'k',
    },
    torrentClientId: 1,
    includeMovies: true,
    // Even with auto-approve on, an archive.org find waits for an admin.
    autoApprove: { enabled: true, minScore: -10_000, maxSizeGb: 100 },
    archiveOrg: { enabled: true, movies: true, series: true, music: true },
  };
  settings.sonarr = [];
  settings.radarr = [
    {
      id: 0,
      name: 'Radarr',
      hostname: 'radarr',
      port: 7878,
      apiKey: 'x',
      useSsl: false,
      is4k: false,
    } as unknown as RadarrSettings,
  ];
  settings.downloadClients = [
    {
      id: 1,
      name: 'qBittorrent',
      type: 'qbittorrent',
      hostname: 'qbittorrent',
      port: 8080,
      useSsl: false,
      urlBase: '',
      apiKey: '',
      username: '',
      password: '',
    },
  ];

  mock.method(notificationManager, 'sendNotification', () => undefined);
  const radarr = BackfillRadarr.prototype;
  mock.method(radarr, 'getWanted', async (kind: string) => ({
    records: kind === 'missing' && !movie.hasFile ? [movie] : [],
    complete: true,
  }));
  mock.method(radarr, 'getMovieQueueCount', async () => 0);
  mock.method(radarr, 'getMovieDetail', async () => movie);
  mock.method(radarr, 'getMovieFile', async () => null);
  mock.method(radarr, 'getQualityProfile', async () => PROFILE);
  mock.method(radarr, 'getQualityDefinitions', async () => []);
  mock.method(radarr, 'parse', async (title: string) => parse(title));
  mock.method(radarr, 'getRootFoldersNow', async () => [
    { path: '/movies', freeSpace: 50 * 1024 * GB },
  ]);
  mock.method(radarr, 'getRemotePathMappings', async () => [
    { host: 'qbittorrent', remotePath: '/downloads/', localPath: '/data/' },
  ]);
  mock.method(
    radarr,
    'manualImport',
    async (list: { path: string; movieId: number }[]) => {
      imports.push(list.map((f) => ({ path: f.path, movieId: f.movieId })));
      return 31;
    }
  );
  mock.method(radarr, 'getCommand', async () => ({
    id: 31,
    name: 'ManualImport',
    status: 'completed',
  }));
  // Prowlarr has nothing.
  mock.method(ProwlarrAPI.prototype, 'search', async () => []);
  mock.method(ProwlarrAPI.prototype, 'fetchRelease', async () => {
    throw new Error('Prowlarr is not asked for archive.org finds');
  });

  const qbit = QBittorrentAPI.prototype;
  let inClient = false;
  mock.method(qbit, 'ensureCategory', async () => undefined);
  mock.method(
    qbit,
    'addTorrent',
    async (t: { torrent?: Buffer; hash: string }) => {
      added.push({ torrent: t.torrent, hash: t.hash });
      inClient = true;
    }
  );
  mock.method(qbit, 'getTorrent', async () =>
    inClient
      ? {
          hash: HASH,
          name: INFO.name,
          state: done ? 'stoppedUP' : 'downloading',
          progress: done ? 1 : 0.5,
          size: 600 * MB,
          amount_left: done ? 0 : 300 * MB,
          eta: 60,
          dlspeed: 1000,
          save_path: '/downloads/backfill',
          content_path: '/downloads/backfill/glasswing_1931',
        }
      : undefined
  );
  mock.method(qbit, 'getFiles', async () =>
    INFO.files.map((f, index) => ({
      index,
      name: [INFO.name, ...f.path].join('/'),
      size: f.length,
      progress: done && index === 0 ? 1 : 0,
      priority: index === 0 ? 1 : 0,
    }))
  );
  mock.method(
    qbit,
    'setFilePriority',
    async (_hash: string, indexes: number[], priority: number) => {
      priorities.push({ indexes: [...indexes].sort(), priority });
    }
  );
  mock.method(qbit, 'startTorrent', async () => undefined);
  mock.method(qbit, 'getCategoryTorrents', async () => []);
  mock.method(qbit, 'stopTorrent', async () => undefined);
  mock.method(qbit, 'deleteTorrent', async () => {
    inClient = false;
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
  return getRepository(BackfillSeries).findOneOrFail({ where: { id: row.id } });
};

describe('Backfill: archive.org as a fallback', () => {
  it('is never asked while off', async () => {
    getSettings().backfill = {
      ...getSettings().backfill,
      archiveOrg: { ...BACKFILL_DEFAULTS.archiveOrg },
    };
    const row = await searched();
    assert.equal(row.status, 'none');
    assert.deepEqual(asked, []);
  });

  it('is never asked for a kind of title left out', async () => {
    getSettings().backfill = {
      ...getSettings().backfill,
      archiveOrg: { enabled: true, movies: false, series: true, music: true },
    };
    await searched();
    assert.deepEqual(asked, []);
  });

  it('offers what it finds for approval, then hands the approved torrent to the usual download and import', async () => {
    const row = await searched();
    assert.equal(row.status, 'found');
    const candidates = await getRepository(BackfillCandidate).find({
      where: { seriesId: row.id },
    });
    // The unrelated item is left out altogether.
    assert.equal(candidates.length, 1);
    const [candidate] = candidates;
    assert.equal(candidate.status, 'ready');
    assert.equal(candidate.guid, 'archive.org:glasswing_1931');
    assert.equal(candidate.indexer, 'archive.org');
    assert.equal(candidate.infoHash, HASH);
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
    assert.equal(added.length, 0);

    const job = await backfill.approve(candidate.id, { mode: 'missing' });
    assert.equal(added.length, 1);
    assert.equal(added[0].hash, HASH);
    assert.ok(added[0].torrent?.equals(TORRENT), 'archive.org’s own torrent');
    assert.deepEqual(priorities, [
      { indexes: [1, 2], priority: 0 },
      { indexes: [0], priority: 1 },
    ]);

    done = true;
    await backfill.tick();
    assert.deepEqual(imports, [
      [{ path: '/data/backfill/glasswing_1931/Glasswing.mp4', movieId: 55 }],
    ]);
    movie = { ...movie, hasFile: true, movieFileId: 901 };
    await backfill.tick();
    const finished = await getRepository(BackfillJob).findOneOrFail({
      where: { id: job.id },
    });
    assert.equal(finished.status, 'done');
  });

  it('turns down an item from another year, saying why', async () => {
    movie = { ...FILM, year: 1958, imdbId: undefined };
    const row = await searched();
    assert.equal(row.status, 'none');
    const [candidate] = await getRepository(BackfillCandidate).find({
      where: { seriesId: row.id },
    });
    assert.equal(candidate.status, 'rejected');
    assert.equal(candidate.reason, 'From 1931, not 1958');
    assert.ok(
      !asked.includes(
        '/download/glasswing_1931/glasswing_1931_archive.torrent'
      ),
      'no torrent fetched for an item turned down'
    );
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
    assert.deepEqual(asked, []);
  });
});
