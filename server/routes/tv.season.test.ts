import SonarrAPI from '@server/api/servarr/sonarr';
import TheMovieDb from '@server/api/themoviedb';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { MediaServerType } from '@server/constants/server';
import { getRepository } from '@server/datasource';
import Episode from '@server/entity/Episode';
import EpisodeRequest from '@server/entity/EpisodeRequest';
import Media from '@server/entity/Media';
import MediaLibraryItem from '@server/entity/MediaLibraryItem';
import { MediaRequest } from '@server/entity/MediaRequest';
import Season from '@server/entity/Season';
import SeasonRequest from '@server/entity/SeasonRequest';
import { User } from '@server/entity/User';
import cacheManager from '@server/lib/cache';
import downloadTracker from '@server/lib/downloadtracker';
import episodeSync from '@server/lib/episodeSync';
import libraryAccess from '@server/lib/libraryAccess';
import { Permission } from '@server/lib/permissions';
import type { SonarrSettings } from '@server/lib/settings';
import { getSettings, jellyfinDefaults } from '@server/lib/settings';
import tvRoutes from '@server/routes/tv';
import { setupTestDb } from '@server/test/db';
import express from 'express';
import * as OpenApiValidator from 'express-openapi-validator';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import http from 'node:http';
import path from 'node:path';
import { after, afterEach, beforeEach, describe, it, mock } from 'node:test';

/*
 * The season endpoint reports which episodes active requests cover, so the
 * series page never offers Request for one on its way.
 */

setupTestDb();

const TV_ID = 4000;

Object.defineProperty(TheMovieDb.prototype, 'getTvShow', {
  configurable: true,
  set() {},
  get() {
    return async () => ({ id: TV_ID, keywords: { results: [] } });
  },
});

Object.defineProperty(TheMovieDb.prototype, 'getTvSeason', {
  configurable: true,
  set() {},
  get() {
    return async ({ seasonNumber }: { seasonNumber: number }) => ({
      id: 9000 + seasonNumber,
      air_date: '2020-01-01',
      name: `Season ${seasonNumber}`,
      overview: '',
      poster_path: null,
      season_number: seasonNumber,
      external_ids: {},
      episodes: [1, 2, 3, 4].map((n) => ({
        id: seasonNumber * 100 + n,
        air_date: '2020-01-01',
        episode_number: n,
        name: `Episode ${n}`,
        overview: '',
        production_code: '',
        season_number: seasonNumber,
        show_id: TV_ID,
        still_path: null,
        vote_average: 0,
        vote_count: 0,
      })),
    });
  },
});

let server: Server;
let port: number;
let requester: User;
let actingAs: User | undefined;

const season = async (n: number) =>
  new Promise<
    {
      episodeNumber: number;
      requested?: boolean;
      requested4k?: boolean;
      available?: boolean;
      download?: { stage: string; size: number; sizeLeft: number };
    }[]
  >((resolve, reject) => {
    http
      .get(
        { host: '127.0.0.1', port, path: `/api/v1/tv/${TV_ID}/season/${n}` },
        (res) => {
          let raw = '';
          res.on('data', (c) => (raw += c));
          res.on('end', () => {
            try {
              resolve(JSON.parse(raw).episodes);
            } catch {
              reject(new Error(`${res.statusCode}: ${raw.slice(0, 200)}`));
            }
          });
        }
      )
      .on('error', reject);
  });

const request = async (
  media: Media,
  status: MediaRequestStatus,
  seasonNumber: number,
  episodes: number[] = [],
  is4k = false
) =>
  getRepository(MediaRequest).save(
    new MediaRequest({
      type: MediaType.TV,
      media,
      requestedBy: requester,
      status,
      is4k,
      seasons: [
        new SeasonRequest({
          seasonNumber,
          status,
          episodes: episodes.map(
            (episodeNumber) => new EpisodeRequest({ episodeNumber })
          ),
        }),
      ],
    })
  );

const flags = (
  eps: { episodeNumber: number; requested?: boolean; requested4k?: boolean }[]
) =>
  eps
    .map(
      (e) =>
        `${e.episodeNumber}:${e.requested ? 'R' : '-'}${e.requested4k ? '4' : '-'}`
    )
    .join(' ');

beforeEach(async () => {
  await getRepository(User).save(
    new User({
      email: 'tv-req@test.local',
      plexUsername: 'tv-req',
      permissions: Permission.REQUEST,
      avatar: '',
    })
  );
  requester = await getRepository(User).findOneOrFail({
    where: { plexUsername: 'tv-req' },
  });

  if (!server) {
    const app = express();
    app.use(express.json());
    app.use(
      OpenApiValidator.middleware({
        apiSpec: path.join(process.cwd(), 'seerr-api.yml'),
        validateRequests: true,
        validateSecurity: false,
      })
    );
    app.use((req, _res, next) => {
      (req as unknown as { user?: User }).user = actingAs;
      next();
    });
    app.use('/api/v1/tv', tvRoutes);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    port = (server.address() as { port: number }).port;
  }
});

after(() => server?.close());

describe('episodes already requested, on the season endpoint', () => {
  it('reports nothing requested for a title nobody has asked for', async () => {
    assert.equal(flags(await season(1)), '1:-- 2:-- 3:-- 4:--');
  });

  it('counts a whole-season request for every episode, and only that season', async () => {
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: TV_ID,
        mediaType: MediaType.TV,
        status: MediaStatus.PENDING,
      })
    );
    await request(media, MediaRequestStatus.PENDING, 1);
    assert.equal(flags(await season(1)), '1:R- 2:R- 3:R- 4:R-');
    assert.equal(flags(await season(2)), '1:-- 2:-- 3:-- 4:--');
  });

  it('counts only the episodes an episode request names', async () => {
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: TV_ID,
        mediaType: MediaType.TV,
        status: MediaStatus.PENDING,
      })
    );
    await request(media, MediaRequestStatus.APPROVED, 2, [2, 4]);
    assert.equal(flags(await season(2)), '1:-- 2:R- 3:-- 4:R-');
  });

  it('ignores declined and completed requests', async () => {
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: TV_ID,
        mediaType: MediaType.TV,
        status: MediaStatus.UNKNOWN,
      })
    );
    await request(media, MediaRequestStatus.DECLINED, 1);
    await request(media, MediaRequestStatus.COMPLETED, 1, [3]);
    assert.equal(flags(await season(1)), '1:-- 2:-- 3:-- 4:--');
  });

  it('keeps 4K separate', async () => {
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: TV_ID,
        mediaType: MediaType.TV,
        status: MediaStatus.UNKNOWN,
      })
    );
    await request(media, MediaRequestStatus.PENDING, 1, [1], true);
    assert.equal(flags(await season(1)), '1:-4 2:-- 3:-- 4:--');
  });
});

describe('episodes on their way, on the season endpoint', () => {
  it('says how far Backfill’s download of an episode has got', async () => {
    await getRepository(Media).save(
      new Media({
        tmdbId: TV_ID,
        mediaType: MediaType.TV,
        status: MediaStatus.PROCESSING,
        serviceId: 0,
        externalServiceId: 77,
      })
    );
    const item = (episodeNumber: number, stage: 'downloading' | 'queued') => ({
      mediaType: MediaType.TV,
      externalId: 77,
      size: 1000,
      sizeLeft: stage === 'queued' ? 1000 : 400,
      status: stage,
      stage,
      timeLeft: '',
      title: 'Harbour Lights S01',
      downloadId: `job-${episodeNumber}`,
      episode: {
        id: 500 + episodeNumber,
        seasonNumber: 1,
        episodeNumber,
        absoluteEpisodeNumber: episodeNumber,
      },
    });
    downloadTracker.setBackfillDownloads([
      { kind: 'series', serverId: 0, jobId: 1, item: item(2, 'downloading') },
      { kind: 'series', serverId: 0, jobId: 2, item: item(2, 'queued') },
      { kind: 'series', serverId: 0, jobId: 1, item: item(3, 'queued') },
    ]);
    try {
      const episodes = await season(1);
      assert.deepEqual(
        episodes.map((e) => [e.episodeNumber, e.download ?? null]),
        [
          [1, null],
          // Two downloads of it: the furthest along wins.
          [2, { stage: 'downloading', size: 1000, sizeLeft: 400 }],
          [3, { stage: 'queued', size: 1000, sizeLeft: 1000 }],
          [4, null],
        ]
      );
    } finally {
      downloadTracker.setBackfillDownloads([]);
    }
  });
});

describe('episodes of a series the viewer’s libraries don’t hold', () => {
  beforeEach(async () => {
    const settings = getSettings();
    settings.main.mediaServerType = MediaServerType.PLEX;
    settings.main.limitToLibraries = true;
    settings.jellyfin = { ...jellyfinDefaults(), connected: false };
    settings.emby = { ...jellyfinDefaults(), connected: false };
    cacheManager.getCache('libraryaccess').flush();
    mock.method(libraryAccess, 'server', async () => ({
      canGiveAll: false,
      async read() {
        return {
          libraries: [
            { id: '9001', title: 'Family Shows', type: 'show' as const },
            { id: '9002', title: 'Shows', type: 'show' as const },
          ],
          people: [
            {
              id: '501',
              name: 'kid',
              ref: '1',
              all: false,
              libraries: ['9001'],
            },
          ],
          scanIds: new Map([
            ['9001', '1'],
            ['9002', '2'],
          ]),
        };
      },
      async write() {},
    }));

    // Static Garden, only in the Shows library.
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: TV_ID,
        mediaType: MediaType.TV,
        status: MediaStatus.AVAILABLE,
        ratingKey: 'k-garden',
        seasons: [
          new Season({ seasonNumber: 1, status: MediaStatus.AVAILABLE }),
        ],
      })
    );
    const [first] = media.seasons;
    await getRepository(Episode).save(
      [1, 2].map(
        (episodeNumber) =>
          new Episode({
            episodeNumber,
            status: MediaStatus.AVAILABLE,
            season: Promise.resolve(first),
          })
      )
    );
    await getRepository(MediaLibraryItem).save(
      new MediaLibraryItem({
        mediaId: media.id,
        server: 'plex',
        libraryId: '2',
        is4k: false,
        itemId: 'k-garden',
      })
    );
  });

  afterEach(() => {
    mock.restoreAll();
    getSettings().main.limitToLibraries = false;
    actingAs = undefined;
  });

  const available = async () =>
    (await season(1)).filter((e) => e.available).map((e) => e.episodeNumber);

  it('shows none of its episodes as available', async () => {
    actingAs = await getRepository(User).save(
      new User({
        email: 'garden-kid@example.invalid',
        permissions: Permission.REQUEST,
        plexId: 501,
        avatar: '',
      })
    );
    assert.deepEqual(await available(), []);
  });

  it('still shows them to someone who sees everything', async () => {
    actingAs = await getRepository(User).save(
      new User({
        email: 'garden-admin@example.invalid',
        permissions: Permission.ADMIN,
        avatar: '',
      })
    );
    assert.deepEqual(await available(), [1, 2]);
  });
});

describe('a season the media server holds but no episode is marked in yet', () => {
  const body = async (n: number) =>
    new Promise<{
      episodesUnknown?: boolean;
      episodes: { episodeNumber: number; available?: boolean }[];
    }>((resolve, reject) => {
      http
        .get(
          {
            host: '127.0.0.1',
            port,
            path: `/api/v1/tv/${TV_ID}/season/${n}`,
          },
          (res) => {
            let raw = '';
            res.on('data', (c) => (raw += c));
            res.on('end', () => resolve(JSON.parse(raw)));
          }
        )
        .on('error', reject);
    });

  const marks = (eps: { episodeNumber: number; available?: boolean }[]) =>
    eps.map((e) => `${e.episodeNumber}:${e.available ? 'A' : '-'}`).join(' ');

  const title = async (
    seasonStatus: MediaStatus,
    sonarrId?: number,
    rows: [number, MediaStatus][] = []
  ) => {
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: TV_ID,
        mediaType: MediaType.TV,
        status: MediaStatus.PARTIALLY_AVAILABLE,
        ...(sonarrId ? { serviceId: 0, externalServiceId: sonarrId } : {}),
      })
    );
    const saved = await getRepository(Season).save(
      new Season({
        seasonNumber: 1,
        status: seasonStatus,
        media: Promise.resolve(media),
      } as never)
    );
    for (const [episodeNumber, status] of rows) {
      const row = new Episode({ episodeNumber, status });
      row.season = Promise.resolve(saved);
      await getRepository(Episode).save(row);
    }
    await request(media, MediaRequestStatus.APPROVED, 1);
    return media;
  };

  beforeEach(() => {
    getSettings().sonarr = [
      {
        id: 0,
        name: 'Sonarr',
        hostname: '127.0.0.1',
        port: 8989,
        apiKey: 'k',
        useSsl: false,
        is4k: false,
        isDefault: true,
      } as SonarrSettings,
    ];
    Reflect.set(episodeSync, 'readAt', new Map());
  });
  afterEach(() => {
    getSettings().sonarr = [];
    mock.restoreAll();
  });

  it('reads the title from Sonarr straight away, so the episodes there show as there', async () => {
    // Just requested: rows made, Sonarr not read since its files went in.
    await title(MediaStatus.PARTIALLY_AVAILABLE, 88, [
      [1, MediaStatus.UNKNOWN],
      [2, MediaStatus.UNKNOWN],
      [3, MediaStatus.UNKNOWN],
      [4, MediaStatus.UNKNOWN],
    ]);
    const asked = mock.method(SonarrAPI.prototype, 'getEpisodes', async () =>
      [1, 2, 3, 4].map((episodeNumber) => ({
        seasonNumber: 1,
        episodeNumber,
        hasFile: episodeNumber !== 2,
      }))
    );
    const result = await body(1);
    assert.equal(asked.mock.callCount(), 1);
    assert.equal(marks(result.episodes), '1:A 2:- 3:A 4:A');
    assert.ok(!result.episodesUnknown);
  });

  it('says it doesn’t know which when Sonarr can’t say', async () => {
    await title(MediaStatus.PARTIALLY_AVAILABLE);
    const result = await body(1);
    assert.equal(result.episodesUnknown, true);
    assert.equal(marks(result.episodes), '1:- 2:- 3:- 4:-');
  });

  it('marks every episode of a season that’s all there', async () => {
    await title(MediaStatus.AVAILABLE);
    const result = await body(1);
    assert.ok(!result.episodesUnknown);
    assert.equal(marks(result.episodes), '1:A 2:A 3:A 4:A');
  });

  it('leaves a season Sonarr has been read for as it is', async () => {
    await title(MediaStatus.PARTIALLY_AVAILABLE, 89, [
      [1, MediaStatus.AVAILABLE],
      [2, MediaStatus.UNKNOWN],
    ]);
    const asked = mock.method(
      SonarrAPI.prototype,
      'getEpisodes',
      async () => []
    );
    const result = await body(1);
    assert.equal(asked.mock.callCount(), 0);
    assert.equal(marks(result.episodes), '1:A 2:- 3:- 4:-');
  });
});
