import type { BazarrEpisode } from '@server/api/bazarr';
import BazarrAPI from '@server/api/bazarr';
import { MusicBrainz } from '@server/api/musicbrainz';
import LidarrAPI from '@server/api/servarr/lidarr';
import TheMovieDb from '@server/api/themoviedb';
import { IssueStatus, IssueType } from '@server/constants/issue';
import { MediaStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import AgentRun from '@server/entity/AgentRun';
import AutoFixMark from '@server/entity/AutoFixMark';
import type BackfillSeries from '@server/entity/BackfillSeries';
import Issue from '@server/entity/Issue';
import IssueComment from '@server/entity/IssueComment';
import Media from '@server/entity/Media';
import MusicAlbum from '@server/entity/MusicAlbum';
import { User } from '@server/entity/User';
import agent from '@server/lib/agent';
import { clearAiCache } from '@server/lib/ai';
import autofix, {
  classify,
  minutesOf,
  pickReplacement,
  seasonEpisodeIn,
  wrongLength,
} from '@server/lib/autofix';
import type {
  ArrEpisode,
  ArrExtras,
  ArrHistoryRecord,
  ArrRelease,
} from '@server/lib/autofix/arr';
import { FixRadarr, FixSonarr } from '@server/lib/autofix/arr';
import { titleInTheirWords } from '@server/lib/autofix/chat';
import { askAboutReport } from '@server/lib/autofix/understand';
import backfill from '@server/lib/backfill/engine';
import BackfillSonarr from '@server/lib/backfill/sonarr';
import notificationManager from '@server/lib/notifications';
import { Permission } from '@server/lib/permissions';
import type { RadarrSettings, SonarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import transcriber from '@server/lib/transcriber';
import aiRoutes from '@server/routes/ai';
import issueRoutes from '@server/routes/issue';
import { IssueCommentSubscriber } from '@server/subscriber/IssueCommentSubscriber';
import { IssueSubscriber } from '@server/subscriber/IssueSubscriber';
import { setupTestDb } from '@server/test/db';
import axios from 'axios';
import express from 'express';
import * as OpenApiValidator from 'express-openapi-validator';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import path from 'node:path';
import { after, afterEach, beforeEach, describe, it, mock } from 'node:test';

setupTestDb();

/*
 * Auto-fix with Sonarr, Radarr, Bazarr and the model stubbed at their API
 * clients. Rejection texts are real Sonarr output.
 */

const EXISTING =
  'Existing file on disk is of equal or higher preference: Bluray-1080p v1';

const release = (over: Partial<ArrRelease>): ArrRelease => ({
  guid: 'g',
  indexerId: 1,
  title: 'x',
  downloadAllowed: true,
  rejected: false,
  rejections: [],
  qualityWeight: 100,
  customFormatScore: 0,
  seeders: 1,
  ...over,
});

describe('Auto-fix: reading a report', () => {
  it('tells a wrong episode from a broken one and from missing ones', () => {
    assert.equal(
      classify('This is the wrong episode, it plays episode 5')?.kind,
      'wrongEpisode'
    );
    assert.equal(
      classify('episodes are mixed up in season 2')?.kind,
      'wrongEpisode'
    );
    assert.equal(
      classify("it won't play, just a black screen")?.kind,
      'broken'
    );
    assert.equal(classify('no sound at all')?.kind, 'broken');
    assert.equal(
      classify('there are a few missing episodes in season 3')?.kind,
      'missing'
    );
    assert.equal(classify('anything', IssueType.AUDIO)?.kind, 'broken');
    assert.equal(classify('great show, thanks'), undefined);
  });

  it('does not read ordinary words as a problem', () => {
    assert.equal(classify('the wrong guy wins in the end'), undefined);
    assert.equal(classify('I skipped the intro'), undefined);
    assert.equal(classify('it was buffering a bit last night'), undefined);
    assert.equal(
      classify('the episode is missing subtitles')?.kind,
      'subtitles'
    );
    assert.equal(
      classify('the subtitles are for the wrong episode', IssueType.SUBTITLES)
        ?.kind,
      'subtitles'
    );
    assert.equal(
      classify('this is the wrong episode', IssueType.VIDEO)?.kind,
      'wrongEpisode'
    );
  });

  it('reads subtitle requests, their language, and when they are wrong', () => {
    assert.deepEqual(classify('can I get spanish subtitles?'), {
      kind: 'subtitles',
      language: 'es',
      replace: undefined,
    });
    assert.deepEqual(classify('the subs are out of sync'), {
      kind: 'subtitles',
      language: undefined,
      replace: true,
    });
    assert.equal(classify('missing subtitles')?.kind, 'subtitles');
    assert.equal(
      classify('please transcribe the subtitles with whisper')?.kind,
      'transcribe'
    );
    assert.equal(
      classify('English and Spanish subtitles please')?.language,
      'en'
    );
  });

  it('reads how long a file runs, and when that is far off', () => {
    assert.equal(minutesOf('22:55')?.toFixed(2), '22.92');
    assert.equal(minutesOf('1:02:00'), 62);
    assert.equal(wrongLength(23, 22.9), false);
    assert.equal(wrongLength(23, 45), true);
    assert.equal(wrongLength(45, 42), false);
    assert.equal(wrongLength(undefined, 45), false);
  });
});

describe('Auto-fix: choosing another release', () => {
  const current = {
    title: '[Kaze-raws] Kitsuraga - 002 [480p]',
    group: 'Kaze-raws',
  };

  it('takes one Sonarr only turns down for the file already there, from another group', () => {
    const picked = pickReplacement(
      [
        release({
          guid: 'same',
          title: '[Kaze-raws] Kitsuraga - 002 [480p]',
          releaseGroup: 'Kaze-raws',
          rejected: true,
          rejections: [EXISTING],
          qualityWeight: 900,
        }),
        release({
          guid: 'pack',
          title: '[Tengu] Kitsuraga S01',
          fullSeason: true,
          rejected: true,
          rejections: ['Full season pack'],
        }),
        release({
          guid: 'low-score',
          title: '[X] Kitsuraga 002',
          rejected: true,
          rejections: [
            'Custom Formats Original Language , Required Size have score 0 below Series profile minimum 100',
          ],
        }),
        release({
          guid: 'other-episode',
          title: '[Tengu] Kitsuraga - 003',
          mappedEpisodeInfo: [{ id: 3 }],
        }),
        release({
          guid: 'good',
          title: '[Tengu] Kitsuraga - 002 [BD 1080p]',
          releaseGroup: 'Tengu',
          rejected: true,
          rejections: [EXISTING],
          mappedEpisodeInfo: [{ id: 2 }],
          qualityWeight: 700,
        }),
      ],
      current,
      2
    );
    assert.equal(picked?.guid, 'good');
  });

  it('finds nothing rather than the release the broken file came from', () => {
    assert.equal(
      pickReplacement(
        [
          release({
            title: '[Kaze-raws] Kitsuraga - 002 [480p].mkv',
            episodeRequested: true,
          }),
        ],
        current,
        2
      ),
      undefined
    );
  });
});

// ---- through the issue and AI routes ------------------------------------------

const SONARR = {
  id: 0,
  name: 'Sonarr',
  hostname: 'sonarr',
  port: 8989,
  apiKey: 'x',
  useSsl: false,
  is4k: false,
} as unknown as SonarrSettings;
const RADARR = {
  id: 0,
  name: 'Radarr',
  hostname: 'radarr',
  port: 7878,
  apiKey: 'x',
  useSsl: false,
  is4k: false,
} as unknown as RadarrSettings;

const episode = (n: number, over: Partial<ArrEpisode> = {}): ArrEpisode => ({
  id: 100 + n,
  seriesId: 77,
  seasonNumber: 1,
  episodeNumber: n,
  absoluteEpisodeNumber: n,
  runtime: 23,
  hasFile: true,
  episodeFileId: 500 + n,
  monitored: true,
  airDateUtc: '2005-01-01T00:00:00Z',
  ...over,
});

let server: Server;
let port = 0;
let actingAs: User;
let admin: User;
let member: User;
let series: Media;
let movie: Media;
let deleted: number[] = [];
let grabbed: string[] = [];
let searched: number[][] = [];
let downloads: string[] = [];
let episodes: ArrEpisode[] = [];
/** Source release per episode id. */
let origins: Record<number, string> = {};
let releases: ArrRelease[] = [];
let modelAnswer = '{}';
/** Sonarr's season search results. */
let seasonReleases: ArrRelease[] = [];
/** Season history: grabs and the files they became. */
let seasonHistory: ArrHistoryRecord[] = [];
/** History ids of grabs marked failed (blocklisted). */
let markedFailed: number[] = [];
let monitored: number[][] = [];
/** Sonarr actions, in order. */
let done: string[] = [];
let quietRavens: Media;
/** In-place imports, "from>to" episode numbers, and files renamed. */
let imported: string[] = [];
let renamed = 0;

const call = async (method: string, url: string, body?: unknown) => {
  const res = await fetch(`http://127.0.0.1:${port}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

/** The auto-fix comment, once the background fix finishes. */
const commentOn = async (issueId: number): Promise<string> => {
  for (let i = 0; i < 100; i++) {
    const comments = await getRepository(IssueComment).find({
      where: { issue: { id: issueId } },
      order: { id: 'ASC' },
    });
    const auto = comments.find((c) => c.message.startsWith('Automatic fix:'));
    if (auto) return auto.message;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('No automatic comment was written');
};

/**
 * Sonarr's in-place manual import and rename over `episodes`: an import
 * gives the file a new record linked to the episodes given, and the episode
 * it left has none. `ignore` ("1>2") is an import Sonarr does not make.
 */
const fakeImports = ({ ignore }: { ignore?: string } = {}) => {
  const SERIES_PATH = '/tv/Glasswing';
  const paths = new Map<number, string>(
    episodes
      .filter((ep) => ep.episodeFileId)
      .map((ep) => [
        ep.episodeFileId,
        `Season 01/Glasswing - S01E0${ep.episodeNumber} - old.mkv`,
      ])
  );
  let nextId = 900;
  const numberOf = (id: number) =>
    episodes.find((ep) => ep.id === id)?.episodeNumber;
  mock.method(
    BackfillSonarr.prototype,
    'getSeriesDetail',
    async () => ({ id: 77, path: SERIES_PATH }) as never
  );
  mock.method(BackfillSonarr.prototype, 'getSeriesEpisodes', async () =>
    episodes.map((ep) => ({ ...ep }))
  );
  mock.method(BackfillSonarr.prototype, 'getEpisodeFiles', async () =>
    [...paths].map(([id, relativePath]) => ({
      id,
      relativePath,
      seasonNumber: 1,
      size: 1,
      quality: { quality: { id: 3, name: 'WEBDL-1080p' } },
    }))
  );
  mock.method(
    BackfillSonarr.prototype,
    'manualImport',
    async (files: { path: string; episodeIds: number[] }[]) => {
      for (const file of files) {
        const relative = file.path.slice(SERIES_PATH.length + 1);
        const oldId = [...paths].find(([, p]) => p === relative)?.[0];
        const from = episodes.find((ep) => ep.episodeFileId === oldId);
        const move = `${from?.episodeNumber}>${file.episodeIds.map(numberOf).join(',')}`;
        if (oldId === undefined || move === ignore) continue;
        for (const ep of episodes) {
          // Sonarr would replace a file already there.
          if (
            file.episodeIds.includes(ep.id) &&
            ep.episodeFileId &&
            ep.episodeFileId !== oldId
          ) {
            deleted.push(ep.episodeFileId);
          }
        }
        const newId = nextId++;
        paths.delete(oldId);
        paths.set(newId, relative);
        episodes = episodes.map((ep) =>
          file.episodeIds.includes(ep.id)
            ? { ...ep, hasFile: true, episodeFileId: newId }
            : ep.episodeFileId === oldId
              ? { ...ep, hasFile: false, episodeFileId: 0 }
              : ep
        );
        imported.push(move);
        done.push(`import:${move}`);
      }
      return 1;
    }
  );
  mock.method(BackfillSonarr.prototype, 'getCommand', async (id: number) => ({
    id,
    name: 'Command',
    status: 'completed',
  }));
  mock.method(
    BackfillSonarr.prototype,
    'renameFiles',
    async (_seriesId: number, ids: number[]) => {
      for (const id of ids) {
        const ep = episodes.find((e) => e.episodeFileId === id);
        paths.set(id, `Season 01/Glasswing - S01E0${ep?.episodeNumber}.mkv`);
        renamed++;
      }
      return 2;
    }
  );
};

beforeEach(async () => {
  autofix.reset();
  clearAiCache();
  deleted = [];
  grabbed = [];
  searched = [];
  downloads = [];
  origins = {};
  releases = [];
  modelAnswer = '{}';
  seasonReleases = [];
  seasonHistory = [];
  markedFailed = [];
  monitored = [];
  done = [];
  imported = [];
  renamed = 0;
  episodes = [1, 2, 3, 4].map((n) => episode(n));

  const settings = getSettings();
  settings.main.disabledFeatures = [];
  settings.sonarr = [SONARR];
  settings.radarr = [RADARR];
  settings.backfill = { ...settings.backfill, enabled: false };
  settings.bazarr = {
    hostname: 'bazarr',
    port: 6767,
    useSsl: false,
    urlBase: '',
    apiKey: 'b',
  };
  settings.ai = {
    enabled: true,
    provider: 'anthropic',
    apiKey: 'test-key',
    baseUrl: '',
    model: 'claude-test',
    featureModels: {},
    dailyLimit: 0,
  };

  // Silence issue notifications.
  mock.method(
    IssueSubscriber.prototype as unknown as {
      sendIssueNotification: () => Promise<void>;
    },
    'sendIssueNotification',
    async () => undefined
  );
  mock.method(
    IssueCommentSubscriber.prototype as unknown as {
      sendIssueCommentNotification: () => Promise<void>;
    },
    'sendIssueCommentNotification',
    async () => undefined
  );
  mock.method(FixSonarr.prototype, 'episodes', async () => episodes);
  mock.method(FixSonarr.prototype, 'getSeriesById', async () => ({
    id: 77,
    seriesType: 'standard',
  }));
  mock.method(FixSonarr.prototype, 'episodeFile', async (id: number) => ({
    id,
    releaseGroup: 'Kaze-raws',
    mediaInfo: {
      runTime:
        episodes.find((e) => e.episodeFileId === id)?.runtime === 45
          ? '22:30'
          : '22:50',
    },
  }));
  mock.method(FixSonarr.prototype, 'history', async (episodeId: number) => [
    {
      id: 1,
      eventType: 'downloadFolderImported',
      sourceTitle: origins[episodeId] ?? `Show S01E${episodeId - 100}`,
      date: '2026-01-01T00:00:00Z',
      data: {
        fileId: String(episodes.find((e) => e.id === episodeId)?.episodeFileId),
        droppedPath: `/downloads/${origins[episodeId] ?? `Show S01E0${episodeId - 100}`}.mkv`,
      },
    },
  ]);
  mock.method(FixSonarr.prototype, 'parse', async (title: string) => {
    const n = Number(title.match(/S01E0?(\d+)/)?.[1]);
    const ep = episodes.find((e) => e.episodeNumber === n);
    return ep ? { series: { id: 77 }, episodes: [{ id: ep.id }] } : {};
  });
  mock.method(FixSonarr.prototype, 'releases', async () => releases);
  mock.method(FixSonarr.prototype, 'deleteEpisodeFile', async (id: number) => {
    deleted.push(id);
    done.push(`delete:${id}`);
  });
  mock.method(FixSonarr.prototype, 'grab', async (r: { guid: string }) => {
    grabbed.push(r.guid);
    done.push(`grab:${r.guid}`);
  });
  mock.method(
    FixSonarr.prototype,
    'seasonReleases',
    async () => seasonReleases
  );
  mock.method(FixSonarr.prototype, 'seasonHistory', async () => seasonHistory);
  mock.method(FixSonarr.prototype, 'seriesFacts', async () => ({
    title: 'Quiet Ravens',
    originalLanguage: 'English',
  }));
  mock.method(FixSonarr.prototype, 'monitorEpisodes', async (ids: number[]) => {
    monitored.push(ids);
  });
  mock.getter(
    FixSonarr.prototype,
    'extras',
    () =>
      ({
        markFailed: async (id: number) => {
          markedFailed.push(id);
          done.push(`failed:${id}`);
        },
      }) as unknown as ArrExtras
  );
  mock.method(FixSonarr.prototype, 'searchEpisodes', async (ids: number[]) => {
    searched.push(ids);
  });
  mock.method(FixRadarr.prototype, 'movieDetail', async () => ({
    id: 9,
    title: 'Hedgehog Morning',
    hasFile: true,
    movieFile: {
      id: 900,
      sceneName: 'Hedgehog.Morning.1993.1080p.BluRay.x264-OLD',
      releaseGroup: 'OLD',
    },
  }));
  mock.method(FixRadarr.prototype, 'history', async () => []);
  mock.method(FixRadarr.prototype, 'releases', async () => releases);
  mock.method(FixRadarr.prototype, 'deleteMovieFile', async (id: number) => {
    deleted.push(id);
  });
  mock.method(FixRadarr.prototype, 'grab', async (r: { guid: string }) => {
    grabbed.push(r.guid);
  });

  mock.method(BazarrAPI.prototype, 'getMovie', async () => ({
    radarrId: 9,
    title: 'Hedgehog Morning',
    profileId: 1,
    subtitles: [
      {
        name: 'English',
        code2: 'en',
        path: '/m/en.srt',
        forced: false,
        hi: false,
      },
    ],
    missing_subtitles: [],
  }));
  mock.method(BazarrAPI.prototype, 'getMovieHistory', async () => [
    { action: 1, provider: 'opensubtitles', subtitles_path: '/m/en.srt' },
  ]);
  mock.method(BazarrAPI.prototype, 'searchMovie', async () => [
    {
      provider: 'opensubtitles',
      subtitle: 'os-1',
      language: 'en',
      score: 97,
      hearing_impaired: 'False',
      forced: 'False',
      original_format: 'False',
      release_info: [],
      matches: [],
      dont_matches: [],
    },
    {
      provider: 'subdl',
      subtitle: 'subdl-1',
      language: 'en',
      score: 90,
      hearing_impaired: 'False',
      forced: 'False',
      original_format: 'False',
      release_info: [],
      matches: [],
      dont_matches: [],
    },
    {
      provider: 'subdl',
      subtitle: 'subdl-es',
      language: 'es',
      score: 99,
      hearing_impaired: 'False',
      forced: 'False',
      original_format: 'False',
      release_info: [],
      matches: [],
      dont_matches: [],
    },
    {
      provider: 'whisperai',
      subtitle: 'w',
      language: 'en',
      score: 50,
      hearing_impaired: 'False',
      forced: 'False',
      original_format: 'False',
      release_info: [],
      matches: [],
      dont_matches: [],
    },
  ]);
  mock.method(
    BazarrAPI.prototype,
    'downloadMovie',
    async (_id: number, choice: { subtitle: string }) => {
      downloads.push(choice.subtitle);
    }
  );

  // Stub the model's HTTP call, and TMDB for the title it names.
  mock.method(axios, 'post', async () => ({
    data: {
      content: [{ type: 'text', text: modelAnswer }],
      usage: { input_tokens: 1, output_tokens: 1 },
    },
  }));
  // TMDB assigns methods per instance; pin them to the prototype.
  Object.defineProperty(TheMovieDb.prototype, 'searchMovies', {
    configurable: true,
    set() {},
    get: () => async () => ({
      page: 1,
      total_pages: 1,
      total_results: 1,
      results: [
        {
          id: 137,
          title: 'Hedgehog Morning',
          release_date: '1993-02-11',
          media_type: 'movie',
          genre_ids: [],
          overview: '',
          popularity: 1,
          vote_average: 8,
          vote_count: 1,
          adult: false,
          original_language: 'en',
          original_title: 'Hedgehog Morning',
          video: false,
        },
      ],
    }),
  });

  const users = getRepository(User);
  admin = await users.save(
    new User({
      email: 'fix-admin@test.local',
      plexUsername: 'fix-admin',
      permissions: Permission.ADMIN,
      avatar: '',
    })
  );
  member = await users.save(
    new User({
      email: 'fix-member@test.local',
      plexUsername: 'fix-member',
      permissions: Permission.REQUEST | Permission.CREATE_ISSUES,
      avatar: '',
    })
  );
  admin = await users.findOneOrFail({ where: { id: admin.id } });
  member = await users.findOneOrFail({ where: { id: member.id } });
  actingAs = member;
  series = await getRepository(Media).save(
    new Media({
      tmdbId: 58371,
      tvdbId: 63914,
      mediaType: MediaType.TV,
      status: MediaStatus.AVAILABLE,
      serviceId: 0,
      externalServiceId: 77,
    })
  );
  quietRavens = await getRepository(Media).save(
    new Media({
      tmdbId: 87316,
      tvdbId: 521387,
      mediaType: MediaType.TV,
      status: MediaStatus.AVAILABLE,
      serviceId: 0,
      externalServiceId: 77,
    })
  );
  Object.defineProperty(TheMovieDb.prototype, 'searchTvShows', {
    configurable: true,
    set() {},
    get: () => async () => ({
      page: 1,
      total_pages: 1,
      total_results: 1,
      results: [
        {
          id: 87316,
          name: 'Quiet Ravens',
          first_air_date: '2022-04-01',
          media_type: 'tv',
          genre_ids: [],
          overview: '',
          popularity: 1,
          vote_average: 8,
          vote_count: 1,
          origin_country: ['GB'],
          original_language: 'en',
          original_name: 'Quiet Ravens',
        },
      ],
    }),
  });
  movie = await getRepository(Media).save(
    new Media({
      tmdbId: 137,
      mediaType: MediaType.MOVIE,
      status: MediaStatus.AVAILABLE,
      serviceId: 0,
      externalServiceId: 9,
    })
  );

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
      (req as unknown as { user: User }).user = actingAs;
      next();
    });
    app.use('/api/v1/issue', issueRoutes);
    app.use('/api/v1/ai', aiRoutes);
    app.use(
      (
        err: { status?: number; message: string },
        _req: express.Request,
        res: express.Response,
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        _next: express.NextFunction
      ) => res.status(err.status ?? 500).json({ message: err.message })
    );
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    port = (server.address() as { port: number }).port;
  }
});

afterEach(async () => {
  // Issue fixes outlive the route response.
  await autofix.idle();
  mock.restoreAll();
});
after(() => {
  server?.closeAllConnections();
  server?.close();
});

describe('Auto-fix: reported issues', () => {
  it('leaves the file when the only other release is from a blocked group', async () => {
    const settings = getSettings();
    settings.backfill = { ...settings.backfill, blockedGroups: ['Tengu'] };
    releases = [
      release({
        guid: 'tengu-2',
        title: '[Tengu] Show - S01E02 [BD 1080p]',
        releaseGroup: 'Tengu',
        rejected: true,
        rejections: [EXISTING],
        mappedEpisodeInfo: [{ id: 102 }],
        indexer: 'Nyaa',
      }),
    ];
    try {
      const res = await call('POST', '/api/v1/issue', {
        issueType: IssueType.VIDEO,
        message: 'It freezes halfway through',
        mediaId: series.id,
        problemSeason: 1,
        problemEpisode: 2,
      });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.match(await commentOn(res.body.id), /left in place/);
      assert.deepEqual(deleted, []);
      assert.deepEqual(grabbed, []);
    } finally {
      settings.backfill = { ...settings.backfill, blockedGroups: [] };
    }
  });

  it('replaces a broken episode only once another release is found, and says so on the issue', async () => {
    releases = [
      release({
        guid: 'tengu-2',
        title: '[Tengu] Show - S01E02 [BD 1080p]',
        releaseGroup: 'Tengu',
        rejected: true,
        rejections: [EXISTING],
        mappedEpisodeInfo: [{ id: 102 }],
        indexer: 'Nyaa',
      }),
    ];
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.VIDEO,
      message: 'It freezes halfway through',
      mediaId: series.id,
      problemSeason: 1,
      problemEpisode: 2,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const comment = await commentOn(res.body.id);
    assert.match(comment, /^Automatic fix: Replacing S01E02/);
    assert.match(
      comment,
      /grabbed \[Tengu\] Show - S01E02 \[BD 1080p\] from Nyaa/
    );
    assert.deepEqual(deleted, [502]);
    assert.deepEqual(grabbed, ['tengu-2']);
  });

  it('leaves the file alone when there is nothing else to get', async () => {
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.VIDEO,
      message: 'broken',
      mediaId: series.id,
      problemSeason: 1,
      problemEpisode: 2,
    });
    const comment = await commentOn(res.body.id);
    assert.match(
      comment,
      /No other release of S01E02 was found, so the file was left in place/
    );
    assert.deepEqual(deleted, []);
  });

  it('replaces what looks wrong, but leaves a file named for an episode that has its own', async () => {
    // Episode 3's file is episode 4's release, but episode 4 has its own
    // file; episode 1 runs double length.
    origins = { 103: 'Show S01E04 1080p WEB-DL' };
    episodes[0] = { ...episodes[0], runtime: 45 };
    fakeImports();
    releases = [
      release({
        guid: 'r1',
        title: 'Other S01E01',
        mappedEpisodeInfo: [{ id: 101 }],
      }),
      release({
        guid: 'r3',
        title: 'Other S01E03',
        mappedEpisodeInfo: [{ id: 103 }],
      }),
    ];
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.OTHER,
      message: 'This is the wrong episode',
      mediaId: series.id,
      problemSeason: 1,
      problemEpisode: 3,
    });
    const comment = await commentOn(res.body.id);
    assert.match(
      comment,
      /Left S01E03 as it is: S01E04 already has a file that is not being moved, and re-numbering never replaces a file\./
    );
    assert.match(comment, /Checked season 1; 1 file looked wrong:/);
    assert.match(comment, /S01E01 runs 23 minutes where the episode is 45/);
    assert.deepEqual(deleted, [501]);
    assert.deepEqual(grabbed, ['r1']);
    assert.deepEqual(imported, []);
  });

  it('re-numbers a season numbered off by one in place, from the empty end, and downloads nothing', async () => {
    origins = {
      101: 'Show S01E02',
      102: 'Show S01E03',
      103: 'Show S01E04',
      104: 'Show S01E05',
    };
    episodes = [1, 2, 3, 4, 5].map((n) =>
      n === 5 ? episode(n, { hasFile: false, episodeFileId: 0 }) : episode(n)
    );
    fakeImports();
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.OTHER,
      message: 'episodes are mixed up',
      mediaId: series.id,
      problemSeason: 1,
      problemEpisode: 1,
    });
    const comment = await commentOn(res.body.id);
    assert.equal(
      comment,
      'Automatic fix: Re-numbered 4 files of season 1 to match Sonarr: S01E04 is now S01E05, S01E03 is now S01E04, S01E02 is now S01E03 and S01E01 is now S01E02. S01E01 has no file now.'
    );
    // Each onto an episode with no file at that moment.
    assert.deepEqual(imported, ['4>5', '3>4', '2>3', '1>2']);
    assert.deepEqual(
      episodes.map((ep) => [ep.episodeNumber, ep.hasFile]),
      [
        [1, false],
        [2, true],
        [3, true],
        [4, true],
        [5, true],
      ]
    );
    assert.equal(renamed, 4);
    assert.deepEqual(deleted, []);
    assert.deepEqual(grabbed, []);
    assert.deepEqual(searched, []);
  });

  it('finds other subtitles for a subtitle issue, from somewhere else first', async () => {
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.SUBTITLES,
      message: 'the subs are out of sync',
      mediaId: movie.id,
    });
    const comment = await commentOn(res.body.id);
    assert.match(comment, /Downloaded en subtitles from subdl/);
    assert.deepEqual(downloads, ['subdl-1']);
  });

  it('leaves the subtitles of a title on a Radarr Bazarr does not follow', async () => {
    // A second Radarr has its own ids: its 9 is not Bazarr's 9.
    getSettings().radarr = [
      { ...RADARR, isDefault: true },
      { ...RADARR, id: 1, name: 'Radarr Anime', isDefault: false },
    ];
    const elsewhere = await getRepository(Media).save(
      new Media({
        tmdbId: 129,
        mediaType: MediaType.MOVIE,
        status: MediaStatus.AVAILABLE,
        serviceId: 1,
        externalServiceId: 9,
      })
    );
    for (const kind of ['subtitles', 'transcribe'] as const) {
      const result = await autofix.run({ kind, media: elsewhere, user: admin });
      assert.equal(result.ok, false, kind);
      assert.match(result.message, /Bazarr/, kind);
    }
    assert.deepEqual(downloads, []);
    assert.equal(transcriber.status('movie:129').queued, 0);
    assert.equal(transcriber.status('movie:129').running, false);
  });

  it('lets one person have only ten files replaced a day; admins are not limited', async () => {
    episodes = Array.from({ length: 12 }, (_, i) => episode(i + 1));
    releases = [
      release({
        guid: 'other',
        title: 'Other release',
        episodeRequested: true,
      }),
    ];
    const fix = (user: User, n: number) =>
      autofix.run({
        kind: 'broken',
        media: series,
        seasonNumber: 1,
        episodeNumber: n,
        user,
      });
    for (let n = 1; n <= 10; n++) {
      assert.equal((await fix(member, n)).ok, true, `episode ${n}`);
    }
    const refused = await fix(member, 11);
    assert.equal(refused.ok, false);
    assert.match(refused.message, /as many files replaced today as allowed/);
    assert.equal(deleted.length, 10);
    assert.equal((await fix(admin, 11)).ok, true);
    assert.equal(deleted.length, 11);
  });

  it('has Radarr search again for a missing movie, and Backfill look beyond it', async () => {
    const searches: number[] = [];
    mock.method(FixRadarr.prototype, 'searchMovie', async (id: number) => {
      searches.push(id);
    });
    mock.method(backfill, 'readiness', () => ({ ready: true }));
    mock.method(
      backfill,
      'track',
      async (kind: string, serverId: number, arrId: number) =>
        ({
          id: 12,
          kind,
          serverId,
          arrId,
          status: 'stuck',
        }) as unknown as BackfillSeries
    );
    const started: number[] = [];
    mock.method(backfill, 'startSearch', (id: number) => {
      started.push(id);
    });
    const result = await autofix.run({
      kind: 'missing',
      media: movie,
      user: admin,
    });
    assert.equal(result.ok, true);
    assert.deepEqual(searches, [9]);
    assert.deepEqual(started, [12]);
    assert.equal(result.link, '/backfill/series/12');
    assert.match(result.message, /Backfill is checking indexers/);
  });

  it('keeps its daily allowances and recent fixes across a restart', async () => {
    const fix = () =>
      autofix.run({
        kind: 'subtitles',
        media: movie,
        language: 'es',
        user: member,
      });
    assert.equal((await fix()).ok, true);
    assert.deepEqual(downloads, ['subdl-es']);
    // A restart forgets what was held in memory.
    autofix.reset();
    const again = await fix();
    assert.equal(again.ok, false);
    assert.match(again.message, /looked for in the last hour/);
    assert.deepEqual(downloads, ['subdl-es']);

    // A day's allowance used up before the restart stays used up.
    await autofix.idle();
    const day = new Date().toISOString().slice(0, 10);
    await getRepository(AutoFixMark).upsert(
      { key: `use:fix:${member.id}:${day}`, count: 30, at: new Date() },
      ['key']
    );
    autofix.reset();
    const refused = await autofix.run({
      kind: 'missing',
      media: movie,
      user: member,
    });
    assert.equal(refused.ok, false);
    assert.match(refused.message, /as many fixes today as allowed/);
  });

  it('says who approves what a missing-title search finds', async () => {
    mock.method(FixRadarr.prototype, 'searchMovie', async () => undefined);
    mock.method(backfill, 'readiness', () => ({ ready: true }));
    mock.method(
      backfill,
      'track',
      async (kind: string, serverId: number, arrId: number) =>
        ({
          id: 12,
          kind,
          serverId,
          arrId,
          status: 'stuck',
        }) as unknown as BackfillSeries
    );
    mock.method(backfill, 'startSearch', () => undefined);
    const settings = getSettings();
    const before = settings.backfill;
    settings.backfill = {
      ...before,
      autoApprove: { ...before.autoApprove, enabled: true },
    };
    try {
      const forAdmin = await autofix.run({
        kind: 'missing',
        media: movie,
        user: admin,
      });
      assert.match(forAdmin.message, /auto-approve rules allow at once/);
      assert.doesNotMatch(forAdmin.message, /An admin approves/);
      autofix.reset();
      await getRepository(AutoFixMark).clear();
      const forMember = await autofix.run({
        kind: 'missing',
        media: movie,
        user: member,
      });
      assert.match(forMember.message, /An admin approves anything it finds/);
    } finally {
      settings.backfill = before;
    }
  });

  it('asks the model again about the same words from someone else', async () => {
    modelAnswer = JSON.stringify({ kind: 'subtitles', language: 'en' });
    const post = axios.post as unknown as { mock: { callCount(): number } };
    const before = post.mock.callCount();
    const words = 'the words at the bottom say something else';
    await askAboutReport(words, { user: member, episode: false });
    await askAboutReport(words, { user: member, episode: false });
    assert.equal(post.mock.callCount() - before, 1, 'the same person, once');
    await askAboutReport(words, { user: admin, episode: false });
    assert.equal(post.mock.callCount() - before, 2);
  });

  it('hands a missing report on to the admin agent, should the searches find nothing', async () => {
    mock.method(FixRadarr.prototype, 'searchMovie', async () => undefined);
    mock.method(backfill, 'readiness', () => ({ ready: true }));
    mock.method(
      backfill,
      'track',
      async (kind: string, serverId: number, arrId: number) =>
        ({
          id: 12,
          kind,
          serverId,
          arrId,
          title: 'Film',
          status: 'stuck',
        }) as unknown as BackfillSeries
    );
    mock.method(backfill, 'startSearch', () => undefined);
    const handed: Record<string, unknown>[] = [];
    mock.method(
      agent,
      'afterReport',
      async (report: Record<string, unknown>) => {
        handed.push(report);
        return { id: 1 };
      }
    );
    const result = await autofix.run({
      kind: 'missing',
      media: movie,
      user: admin,
      issueId: 44,
    });
    assert.equal(result.ok, true);
    assert.match(
      result.message,
      /If nothing turns up, the admin agent looks further and answers here\.$/
    );
    assert.deepEqual(
      handed.map((h) => [h.kind, h.arrId, h.title, h.issueId]),
      [['movie', 9, 'Film', 44]]
    );
  });

  it('asks the model about a report the rules can’t read, and fixes its subtitles', async () => {
    modelAnswer = JSON.stringify({
      kind: 'subtitles',
      language: 'en',
      wrongSubtitles: true,
    });
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.OTHER,
      message: 'people talk but the words at the bottom say something else',
      mediaId: movie.id,
    });
    const comment = await commentOn(res.body.id);
    assert.match(comment, /Downloaded en subtitles from subdl/);
    assert.deepEqual(downloads, ['subdl-1']);
  });

  it('leaves a file the model reads as bad for an admin', async () => {
    modelAnswer = JSON.stringify({ kind: 'broken' });
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.OTHER,
      message: 'something about this one is not right',
      mediaId: series.id,
      problemSeason: 1,
      problemEpisode: 2,
    });
    const comment = await commentOn(res.body.id);
    assert.equal(
      comment,
      'Automatic fix: this reads as a bad or broken file. That replaces files, so it is left for an admin.'
    );
    assert.deepEqual(deleted, []);
    assert.deepEqual(grabbed, []);
  });

  it('checks a season the model reads as a wrong episode, and replaces what it finds wrong', async () => {
    modelAnswer = JSON.stringify({ kind: 'wrongEpisode' });
    episodes[1] = { ...episodes[1], runtime: 45 };
    fakeImports();
    releases = [
      release({
        guid: 'r2',
        title: 'Harbour Lights S01E02',
        mappedEpisodeInfo: [{ id: 102 }],
      }),
    ];
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.OTHER,
      message: 'something about this one is not right',
      mediaId: series.id,
      problemSeason: 1,
      problemEpisode: 2,
    });
    const comment = await commentOn(res.body.id);
    assert.match(comment, /S01E02 runs 23 minutes where the episode is 45/);
    assert.match(comment, /Replacing S01E02/);
    assert.deepEqual(deleted, [502]);
    assert.deepEqual(grabbed, ['r2']);
  });

  it('changes nothing for a wrong episode the model reads when the season checks out', async () => {
    modelAnswer = JSON.stringify({ kind: 'wrongEpisode' });
    releases = [
      release({
        guid: 'r2',
        title: 'Harbour Lights S01E02',
        mappedEpisodeInfo: [{ id: 102 }],
      }),
    ];
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.OTHER,
      message: 'something about this one is not right',
      mediaId: series.id,
      problemSeason: 1,
      problemEpisode: 2,
    });
    const comment = await commentOn(res.body.id);
    assert.equal(
      comment,
      'Automatic fix: Every file in season 1 matches its episode by name and length, so nothing was changed. An admin can look at it if it is still wrong.'
    );
    assert.deepEqual(deleted, []);
    assert.deepEqual(grabbed, []);
  });

  it('reads nothing into a report when Understand Reports is off', async () => {
    getSettings().main.disabledFeatures = ['aiReports'];
    modelAnswer = JSON.stringify({ kind: 'broken' });
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.OTHER,
      message: 'something about this one is not right',
      mediaId: series.id,
      problemSeason: 1,
      problemEpisode: 2,
    });
    await autofix.idle();
    const comments = await getRepository(IssueComment).find({
      where: { issue: { id: res.body.id } },
    });
    assert.equal(comments.length, 1, 'only the report itself');
  });

  it('does nothing when an admin turned it off', async () => {
    getSettings().main.disabledFeatures = ['autoFix'];
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.VIDEO,
      message: 'broken',
      mediaId: series.id,
      problemSeason: 1,
      problemEpisode: 2,
    });
    await new Promise((r) => setTimeout(r, 200));
    const comments = await getRepository(IssueComment).find({
      where: { issue: { id: res.body.id } },
    });
    assert.equal(comments.length, 1, 'only the report itself');
    assert.deepEqual(deleted, []);
  });
});

describe('Auto-fix: re-numbering a season', () => {
  const report = async (episodeNumber: number) => {
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.OTHER,
      message: 'This is the wrong episode',
      mediaId: series.id,
      problemSeason: 1,
      problemEpisode: episodeNumber,
    });
    return commentOn(res.body.id);
  };

  it('leaves two swapped files as they are, and says so', async () => {
    origins = { 102: 'Glasswing S01E03', 103: 'Glasswing S01E02' };
    fakeImports();
    const comment = await report(2);
    assert.equal(
      comment,
      'Automatic fix: Left S01E02 and S01E03 as they are: their files are swapped with each other, which cannot be undone without a file being replaced. An admin can swap them in Sonarr.'
    );
    assert.deepEqual(imported, []);
    assert.deepEqual(deleted, []);
    assert.deepEqual(grabbed, []);
  });

  it('re-numbers first, then replaces a file that is really wrong', async () => {
    // Episode 3's file is episode 4, which has none; episode 1 runs long.
    origins = { 103: 'Static Garden S01E04' };
    episodes[0] = { ...episodes[0], runtime: 45 };
    episodes[3] = { ...episodes[3], hasFile: false, episodeFileId: 0 };
    fakeImports();
    releases = [
      release({
        guid: 'r1',
        title: 'Static Garden S01E01',
        mappedEpisodeInfo: [{ id: 101 }],
      }),
    ];
    const comment = await report(1);
    assert.match(
      comment,
      /^Automatic fix: Re-numbered 1 file of season 1 to match Sonarr: S01E03 is now S01E04\. S01E03 has no file now\.\n/
    );
    assert.match(comment, /S01E01 runs 23 minutes where the episode is 45/);
    assert.match(comment, /Replacing S01E01/);
    assert.deepEqual(done, ['import:3>4', 'delete:501', 'grab:r1']);
    assert.deepEqual(deleted, [501]);
  });

  it('stops at the first move Sonarr does not make, and says what changed', async () => {
    origins = { 101: 'Lantern Song S01E02', 102: 'Lantern Song S01E03' };
    episodes[2] = { ...episodes[2], hasFile: false, episodeFileId: 0 };
    fakeImports({ ignore: '1>2' });
    const comment = await report(1);
    assert.equal(
      comment,
      'Automatic fix: Re-numbered 1 file of season 1 to match Sonarr: S01E02 is now S01E03. Moving S01E01 to S01E02 failed: Sonarr did not move the file of S01E01 to S01E02 as expected. Look at both episodes in Sonarr. Stopped there, so S01E01 keeps its old number, and nothing else was changed.'
    );
    assert.deepEqual(imported, ['2>3']);
    assert.deepEqual(deleted, []);
    assert.deepEqual(grabbed, []);
  });
});

describe('Auto-fix: re-numbering checks', () => {
  const report = async (episodeNumber: number) => {
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.OTHER,
      message: 'This is the wrong episode',
      mediaId: series.id,
      problemSeason: 1,
      problemEpisode: episodeNumber,
    });
    return commentOn(res.body.id);
  };

  it('moves nothing when the episode has another file than the one checked', async () => {
    origins = { 103: 'Static Garden S01E04' };
    episodes[3] = { ...episodes[3], hasFile: false, episodeFileId: 0 };
    fakeImports();
    // A new file arrived for S01E03 after the check.
    mock.method(BackfillSonarr.prototype, 'getSeriesEpisodes', async () =>
      episodes.map((ep) =>
        ep.id === 103 ? { ...ep, episodeFileId: 777 } : { ...ep }
      )
    );
    mock.method(BackfillSonarr.prototype, 'getEpisodeFiles', async () => [
      {
        id: 777,
        relativePath: 'Season 01/Glasswing - S01E03 - new.mkv',
        seasonNumber: 1,
        size: 1,
        quality: { quality: { id: 3, name: 'WEBDL-1080p' } },
      },
    ]);
    const comment = await report(3);
    assert.equal(
      comment,
      'Automatic fix: Nothing in season 1 was re-numbered. Moving S01E03 to S01E04 failed: S01E03 has another file now than the one checked, so it was not moved. Stopped there, so S01E03 keeps its old number, and nothing else was changed.'
    );
    assert.deepEqual(imported, []);
    assert.deepEqual(deleted, []);
  });

  it('leaves a file from another season for an admin, unless an admin reported it', async () => {
    // S01E04's file came from the release of S02E01, which has none.
    episodes.push(
      episode(1, {
        id: 201,
        seasonNumber: 2,
        absoluteEpisodeNumber: 15,
        hasFile: false,
        episodeFileId: 0,
      })
    );
    origins = { 104: 'Lantern Song S02E01 (15)' };
    fakeImports();
    const comment = await report(4);
    assert.equal(
      comment,
      'Automatic fix: Left S01E04 as it is: its file came from a release of another season, and only an admin can have files moved between seasons.'
    );
    assert.deepEqual(imported, []);
    assert.deepEqual(deleted, []);
    assert.deepEqual(grabbed, []);

    actingAs = admin;
    autofix.reset();
    const byAdmin = await report(4);
    assert.match(
      byAdmin,
      /^Automatic fix: Re-numbered 1 file of season 1 to match Sonarr: S01E04 is now S02E01\./
    );
    assert.deepEqual(imported, ['4>1']);
  });
});

describe('Auto-fix: from AI Search', () => {
  it('fetches subtitles at once when asked in plain words', async () => {
    modelAnswer = JSON.stringify({
      r: 'Getting Spanish subtitles for Hedgehog Morning.',
      titles: [{ t: 'Hedgehog Morning', y: 1993, k: 'movie' }],
      do: 'fix',
      fx: 'subtitles',
      lang: 'es',
    });
    const res = await call('POST', '/api/v1/ai/chat', {
      message: 'get spanish subtitles for hedgehog morning',
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(res.body.reply, /Downloaded es subtitles from subdl/);
    assert.equal(res.body.fix.ok, true);
    assert.deepEqual(downloads, ['subdl-es']);
  });

  it('only offers a fix the message itself did not ask for, and runs it once confirmed', async () => {
    modelAnswer = JSON.stringify({
      r: 'Getting Spanish subtitles for Hedgehog Morning.',
      titles: [{ t: 'Hedgehog Morning', y: 1993, k: 'movie' }],
      do: 'fix',
      fx: 'subtitles',
      lang: 'es',
    });
    const asked = await call('POST', '/api/v1/ai/chat', {
      message: 'what did I watch last?',
    });
    assert.equal(asked.status, 200, JSON.stringify(asked.body));
    assert.match(asked.body.reply, /Confirm to go ahead/);
    assert.equal(asked.body.fix, undefined);
    assert.deepEqual(downloads, []);
    assert.deepEqual(asked.body.confirm, {
      kind: 'subtitles',
      mediaId: movie.id,
      language: 'es',
      message: 'what did I watch last?',
    });

    const res = await call('POST', '/api/v1/ai/fix', asked.body.confirm);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(res.body.reply, /Downloaded es subtitles from subdl/);
    assert.deepEqual(downloads, ['subdl-es']);
    assert.equal(await getRepository(Issue).count(), 0);
  });

  it('needs permission to report problems for any fix from AI Search', async () => {
    actingAs = await getRepository(User).save(
      Object.assign(member, { permissions: Permission.REQUEST })
    );
    modelAnswer = JSON.stringify({
      r: 'Getting Spanish subtitles for Hedgehog Morning.',
      titles: [{ t: 'Hedgehog Morning', y: 1993, k: 'movie' }],
      do: 'fix',
      fx: 'subtitles',
      lang: 'es',
    });
    const res = await call('POST', '/api/v1/ai/chat', {
      message: 'get spanish subtitles for hedgehog morning',
    });
    assert.match(res.body.reply, /needs permission to report problems/);
    const direct = await call('POST', '/api/v1/ai/fix', {
      kind: 'subtitles',
      mediaId: movie.id,
      language: 'es',
      message: 'get spanish subtitles for hedgehog morning',
    });
    assert.match(direct.body.reply, /needs permission to report problems/);
    assert.deepEqual(downloads, []);
  });

  it('asks before replacing a file, then files it as an issue and fixes it in the background', async () => {
    releases = [
      release({
        guid: 'new',
        title: 'Hedgehog.Morning.1993.1080p.BluRay.x264-NEW',
        releaseGroup: 'NEW',
      }),
    ];
    modelAnswer = JSON.stringify({
      r: 'Replacing it.',
      titles: [{ t: 'Hedgehog Morning', y: 1993, k: 'movie' }],
      do: 'fix',
      fx: 'broken',
    });
    const asked = await call('POST', '/api/v1/ai/chat', {
      message: 'hedgehog morning has no sound',
    });
    assert.equal(asked.status, 200, JSON.stringify(asked.body));
    // Nothing happens until confirmed, with the title shown.
    assert.equal(await getRepository(Issue).count(), 0);
    assert.equal(asked.body.fix, undefined);
    assert.deepEqual(
      asked.body.results.map((r: { id: number }) => r.id),
      [137]
    );
    assert.deepEqual(asked.body.confirm, {
      kind: 'broken',
      mediaId: movie.id,
      message: 'hedgehog morning has no sound',
    });

    const res = await call('POST', '/api/v1/ai/fix', asked.body.confirm);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(res.body.reply, /^Reported it, and started fixing it/);
    const issueId = Number(res.body.fix.link.split('/').pop());
    const issue = await getRepository(Issue).findOneOrFail({
      where: { id: issueId },
      relations: { createdBy: true },
    });
    assert.equal(issue.createdBy.id, member.id);
    const comment = await commentOn(issueId);
    assert.match(
      comment,
      /Replacing it: removed Hedgehog\.Morning\.1993\.1080p\.BluRay\.x264-OLD/
    );
    assert.deepEqual(deleted, [900]);
    assert.deepEqual(grabbed, ['new']);
  });

  it('needs permission to report problems before replacing a file', async () => {
    actingAs = await getRepository(User).save(
      Object.assign(member, { permissions: Permission.REQUEST })
    );
    modelAnswer = JSON.stringify({
      r: '',
      titles: [{ t: 'Hedgehog Morning', y: 1993, k: 'movie' }],
      do: 'fix',
      fx: 'broken',
    });
    const res = await call('POST', '/api/v1/ai/chat', {
      message: 'hedgehog morning is broken',
    });
    assert.match(res.body.reply, /needs permission to report problems/);
    assert.equal(res.body.confirm, undefined);
    // Nor via a direct API call.
    const direct = await call('POST', '/api/v1/ai/fix', {
      kind: 'broken',
      mediaId: movie.id,
      message: 'hedgehog morning is broken',
    });
    assert.match(direct.body.reply, /needs permission to report problems/);
    assert.equal(await getRepository(Issue).count(), 0);
    assert.deepEqual(deleted, []);
  });

  it('acts on the title in the library, not the first TMDB has by that name', async () => {
    const found = (id: number, date: string) => ({
      id,
      title: 'Hedgehog Morning',
      release_date: date,
      media_type: 'movie',
      genre_ids: [],
      overview: '',
      popularity: 1,
      vote_average: 8,
      vote_count: 1,
      adult: false,
      original_language: 'en',
      original_title: 'Hedgehog Morning',
      video: false,
    });
    // A newer same-named film ranks first but isn't on the server.
    Object.defineProperty(TheMovieDb.prototype, 'searchMovies', {
      configurable: true,
      set() {},
      get: () => async () => ({
        page: 1,
        total_pages: 1,
        total_results: 2,
        results: [found(999001, '2031-01-01'), found(137, '1993-02-11')],
      }),
    });
    modelAnswer = JSON.stringify({
      r: '',
      titles: [{ t: 'Hedgehog Morning', k: 'movie' }],
      do: 'fix',
      fx: 'subtitles',
      lang: 'es',
    });
    const res = await call('POST', '/api/v1/ai/chat', {
      message: 'spanish subtitles for hedgehog morning',
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(res.body.reply, /Downloaded es subtitles/);
    assert.deepEqual(
      res.body.results.map((r: { id: number }) => r.id),
      [137]
    );
  });

  it('points at the open report when the same problem is asked about again', async () => {
    modelAnswer = JSON.stringify({
      r: '',
      titles: [{ t: 'Hedgehog Morning', y: 1993, k: 'movie' }],
      do: 'fix',
      fx: 'broken',
    });
    const asked = await call('POST', '/api/v1/ai/chat', {
      message: 'hedgehog morning has no sound',
    });
    const first = await call('POST', '/api/v1/ai/fix', asked.body.confirm);
    await commentOn(Number(first.body.fix.link.split('/').pop()));
    const again = await call('POST', '/api/v1/ai/chat', {
      message: 'hedgehog morning still has no sound',
    });
    assert.match(again.body.reply, /reported this already today/);
    assert.equal(again.body.fix.link, first.body.fix.link);
    assert.equal(await getRepository(Issue).count(), 1);
  });

  describe('a title newer than the model', () => {
    // An on-server sequel TMDB finds only by its own name.
    const film = (id: number, title: string, date: string) => ({
      id,
      title,
      release_date: date,
      media_type: 'movie',
      genre_ids: [],
      overview: '',
      popularity: 1,
      vote_average: 8,
      vote_count: 1,
      adult: false,
      original_language: 'en',
      original_title: title,
      video: false,
    });
    beforeEach(async () => {
      await getRepository(Media).save(
        new Media({
          tmdbId: 4242,
          mediaType: MediaType.MOVIE,
          status: MediaStatus.AVAILABLE,
          serviceId: 0,
          externalServiceId: 10,
        })
      );
      Object.defineProperty(TheMovieDb.prototype, 'searchMovies', {
        configurable: true,
        set() {},
        get:
          () =>
          async ({ query }: { query: string }) => {
            const results =
              /hedgehog/i.test(query) && !/:/.test(query)
                ? [
                    film(137, 'Hedgehog Morning', '1993-02-11'),
                    film(
                      4242,
                      'Hedgehog Morning: Beyond the Hedge',
                      '2031-05-02'
                    ),
                  ]
                : [];
            return {
              page: 1,
              total_pages: 1,
              total_results: results.length,
              results,
            };
          },
      });
    });

    it('finds it by their words when the model renames it', async () => {
      modelAnswer = JSON.stringify({
        r: '',
        titles: [{ t: 'Hedgehog Morning: The Hedge', k: 'movie' }],
        do: 'fix',
        fx: 'subtitles',
        lang: 'es',
      });
      const res = await call('POST', '/api/v1/ai/chat', {
        message: 'Fix spanish subtitles for hedgehog morning beyond the hedge',
      });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.match(res.body.reply, /Downloaded es subtitles/);
      assert.deepEqual(
        res.body.results.map((r: { id: number }) => r.id),
        [4242]
      );
    });

    it('finds it by their words when the model names no title', async () => {
      modelAnswer = JSON.stringify({
        r: '',
        titles: [],
        do: 'fix',
        fx: 'subtitles',
        lang: 'es',
      });
      const res = await call('POST', '/api/v1/ai/chat', {
        message: 'get spanish subtitles for Hedgehog Morning Beyond the Hedge',
      });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(
        res.body.results.map((r: { id: number }) => r.id),
        [4242]
      );
    });

    it('asks which one when their words could mean either', async () => {
      modelAnswer = JSON.stringify({
        r: '',
        titles: [],
        do: 'fix',
        fx: 'subtitles',
        lang: 'es',
      });
      const res = await call('POST', '/api/v1/ai/chat', {
        message: 'fix the subtitles on hedgehog',
      });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.match(res.body.reply, /^Which title is it/);
      assert.deepEqual(downloads, []);
    });
  });

  it('says so when the title is not on the server', async () => {
    await getRepository(Media).delete({ id: movie.id });
    modelAnswer = JSON.stringify({
      r: '',
      titles: [{ t: 'Hedgehog Morning', y: 1993, k: 'movie' }],
      do: 'fix',
      fx: 'subtitles',
    });
    const res = await call('POST', '/api/v1/ai/chat', {
      message: 'subtitles for hedgehog morning',
    });
    assert.match(res.body.reply, /not on the server yet/);
  });
});

// ---- a whole season --------------------------------------------------------------

/** Source release of Quiet Ravens season 6 on the fake Sonarr. */
const OLD_PACK = 'Quiet.Ravens.S06.1080p.ATVP.WEB-DL.DDP5.1.H.264-OLDGRP';

/**
 * Quiet Ravens season 6: five episodes, all from one pack per Sonarr history.
 */
const season6 = () => {
  episodes = [1, 2, 3, 4, 5].map((n) =>
    episode(n, {
      id: 600 + n,
      seasonNumber: 6,
      absoluteEpisodeNumber: 30 + n,
      episodeFileId: 1600 + n,
    })
  );
  seasonHistory = [
    ...episodes.map((ep) => ({
      id: 9100 + ep.episodeNumber,
      eventType: 'downloadFolderImported',
      sourceTitle: OLD_PACK,
      date: '2026-10-01T01:00:00Z',
      downloadId: 'old',
      episodeId: ep.id,
      data: {
        fileId: String(ep.episodeFileId),
        droppedPath: `/downloads/${OLD_PACK}/Quiet.Ravens.S06E0${ep.episodeNumber}.mkv`,
      },
    })),
    {
      id: 9001,
      eventType: 'grabbed',
      sourceTitle: OLD_PACK,
      date: '2026-10-01T00:00:00Z',
      downloadId: 'old',
      episodeId: 601,
      data: { guid: 'old-guid' },
    },
  ];
};

/** A season pack Sonarr only turns down for the files already there. */
const pack = (guid: string, title: string, over: Partial<ArrRelease> = {}) =>
  release({
    guid,
    title,
    fullSeason: true,
    rejected: true,
    rejections: [EXISTING],
    mappedEpisodeInfo: [601, 602, 603, 604, 605].map((id) => ({ id })),
    indexer: 'Torznab',
    ...over,
  });

/** One episode's release. */
const single = (n: number, over: Partial<ArrRelease> = {}) =>
  release({
    guid: `single-${n}`,
    title: `Quiet.Ravens.S06E0${n}.1080p.WEB.H.264-EPGRP`,
    rejected: true,
    rejections: [EXISTING],
    mappedEpisodeInfo: [{ id: 600 + n }],
    indexer: 'Torznab',
    ...over,
  });

const NEW_PACK = 'Quiet.Ravens.S06.1080p.WEB-DL-NEWGRP';

/** Messages the admin agent sends admins. */
const agentReady = () => {
  const sent: { subject?: string; message?: string }[] = [];
  mock.method(agent, 'problem', () => null);
  mock.method(
    notificationManager,
    'sendNotification',
    (_type: unknown, payload: { subject?: string; message?: string }) => {
      sent.push(payload);
    }
  );
  return sent;
};

/** A run, once the agent finishes it. */
const settled = async (id: number) => {
  for (let i = 0; i < 200; i++) {
    const run = await getRepository(AgentRun).findOneOrFail({ where: { id } });
    if (['done', 'failed'].includes(run.status) && !agent.isBusy()) return run;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('The run did not finish');
};

/** An issue's comments, oldest first, once there are `count`. */
const commentsOn = async (issueId: number, count: number) => {
  for (let i = 0; i < 100; i++) {
    const comments = await getRepository(IssueComment).find({
      where: { issue: { id: issueId } },
      order: { id: 'ASC' },
    });
    if (comments.length >= count) return comments.map((c) => c.message);
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Fewer than ${count} comments were written`);
};

/** Sonarr state after the new files import. */
const filesBack = () =>
  mock.method(BackfillSonarr.prototype, 'getSeriesEpisodes', async () =>
    episodes.map((ep) => ({ ...ep, hasFile: true }))
  );

describe('Auto-fix: the title in their words', () => {
  it('takes the words of the report out', () => {
    for (const [said, title] of [
      [
        'Fix hedgehog morning beyond the hedge',
        'hedgehog morning beyond the hedge',
      ],
      ['Quiet Ravens S02E04 has no sound', 'Quiet Ravens'],
      [
        'the subtitles on Quiet Ravens season 2 are out of sync',
        'Quiet Ravens',
      ],
      [
        'can you replace episode 3 of Quiet Ravens, it is broken',
        'Quiet Ravens',
      ],
      [
        "Once Upon a Morning in the Hedge won't play",
        'Once Upon a Morning in the Hedge',
      ],
    ]) {
      assert.equal(titleInTheirWords(said), title, said);
    }
    assert.equal(titleInTheirWords('fix it'), undefined);
  });
});

describe('Auto-fix: reading which season and episode', () => {
  it('reads the season and episode however they are said', () => {
    assert.deepEqual(seasonEpisodeIn('Fix season 6 of quiet ravens'), {
      season: 6,
    });
    assert.deepEqual(
      seasonEpisodeIn('Whole season 6 is messed up of quiet ravens'),
      { season: 6 }
    );
    assert.deepEqual(seasonEpisodeIn('s6 of quiet ravens is broken'), {
      season: 6,
    });
    assert.deepEqual(seasonEpisodeIn('S06E03 has no sound'), {
      season: 6,
      episode: 3,
    });
    assert.deepEqual(
      seasonEpisodeIn('episode 3 of season 6 is the wrong one'),
      { season: 6, episode: 3 }
    );
    assert.deepEqual(seasonEpisodeIn('season six episode two'), {
      season: 6,
      episode: 2,
    });
    assert.deepEqual(seasonEpisodeIn('6x03 skips'), { season: 6, episode: 3 });
    assert.deepEqual(seasonEpisodeIn('episode 4 is wrong'), { episode: 4 });
    assert.deepEqual(seasonEpisodeIn('Starwake has no sound'), {});
    assert.deepEqual(seasonEpisodeIn('Chrome Courier 2049 is broken'), {});
  });

  it('tells a whole season to replace from mixed-up episodes', () => {
    assert.equal(
      classify('Whole season 6 is messed up of quiet ravens')?.kind,
      'replaceSeason'
    );
    assert.equal(classify('replace all of season 2')?.kind, 'replaceSeason');
    assert.equal(
      classify('season 3 needs redownloading')?.kind,
      'replaceSeason'
    );
    assert.equal(
      classify('the entire season is broken', IssueType.VIDEO)?.kind,
      'replaceSeason'
    );
    assert.equal(
      classify('episodes are mixed up in season 2')?.kind,
      'wrongEpisode'
    );
    assert.equal(classify('season 2 episode 5 is broken')?.kind, 'broken');
    assert.equal(
      classify('replace the subtitles for season 2')?.kind,
      'subtitles'
    );
    assert.equal(classify('Fix season 6 of quiet ravens'), undefined);
    assert.equal(classify('season 6 all bad')?.kind, 'replaceSeason');
    assert.equal(classify('season all wrong')?.kind, 'replaceSeason');
  });

  it('reads a long report in good time, whatever is in it', () => {
    // Reports can be request-body sized; long space runs after "season"
    // must not cause quadratic regex time.
    const started = Date.now();
    for (const text of [
      `season${' '.repeat(90_000)}x`,
      `season 2${' '.repeat(90_000)}x`,
      `${'season '.repeat(12_000)}x`,
    ]) {
      classify(text, IssueType.VIDEO);
      seasonEpisodeIn(text);
    }
    assert.ok(Date.now() - started < 500, `${Date.now() - started} ms`);
  });
});

describe('Auto-fix: replacing a whole season', () => {
  it('takes a season pack that is not the old release, and removes the old files only once it is grabbed', async () => {
    season6();
    // Episode 2 is unmonitored and must be re-monitored.
    episodes[1] = { ...episodes[1], monitored: false };
    seasonReleases = [
      // The files' source, best quality: never retaken.
      pack('old-again', OLD_PACK, { qualityWeight: 900 }),
      // Dubbed into a language the series isn't in.
      pack('german', 'Quiet.Ravens.S06.GERMAN.1080p.WEB.x264-GERGRP', {
        qualityWeight: 800,
        languages: [{ id: 4, name: 'German' }],
      }),
      // A quality the profile rejects.
      pack('unwanted', 'Quiet.Ravens.S06.480p.WEB.x264-LOW', {
        rejections: ['WEBDL-480p is not wanted in profile'],
      }),
      // A single episode better than any pack; the pack still wins.
      single(1, { qualityWeight: 950 }),
      pack('good', 'Quiet.Ravens.S06.1080p.ATVP.WEB-DL.DDP5.1.H.264-NEWGRP', {
        qualityWeight: 700,
      }),
    ];
    const result = await autofix.run({
      kind: 'replaceSeason',
      media: quietRavens,
      seasonNumber: 6,
      user: admin,
    });
    assert.equal(result.ok, true, result.message);
    assert.deepEqual(grabbed, ['good']);
    // Order: grab, blocklist old release, delete files.
    assert.deepEqual(done, [
      'grab:good',
      'failed:9001',
      'delete:1601',
      'delete:1602',
      'delete:1603',
      'delete:1604',
      'delete:1605',
    ]);
    assert.deepEqual(markedFailed, [9001]);
    assert.deepEqual(monitored, [[602]]);
    assert.match(
      result.message,
      /grabbed the season pack Quiet\.Ravens\.S06\.1080p\.ATVP\.WEB-DL\.DDP5\.1\.H\.264-NEWGRP from Torznab/
    );
    assert.match(result.message, /the 5 old files were removed/);
    assert.match(result.message, /marked failed in Sonarr/);
  });

  it('takes a release per episode when there is no season pack, and keeps the files of episodes it found nothing for', async () => {
    season6();
    seasonReleases = [single(1), single(2), single(3)];
    // Episode 4 found by its own search; episode 5 not at all.
    mock.method(FixSonarr.prototype, 'releases', async (episodeId: number) =>
      episodeId === 604 ? [single(4)] : []
    );
    const result = await autofix.run({
      kind: 'replaceSeason',
      media: quietRavens,
      seasonNumber: 6,
      user: admin,
    });
    assert.equal(result.ok, true, result.message);
    assert.deepEqual(grabbed, ['single-1', 'single-2', 'single-3', 'single-4']);
    assert.deepEqual(deleted, [1601, 1602, 1603, 1604]);
    const firstDelete = done.findIndex((d) => d.startsWith('delete'));
    assert.equal(
      done.slice(0, firstDelete).filter((d) => d.startsWith('grab')).length,
      4,
      done.join(', ')
    );
    assert.match(
      result.message,
      /one per episode \(no season pack was found\)/
    );
    assert.match(
      result.message,
      /No other release was found for S06E05, so its file stays\./
    );
  });

  it('removes nothing when no other release is found, and hands it to the admin agent', async () => {
    season6();
    seasonReleases = [
      pack('old-again', OLD_PACK),
      pack('unwanted', 'Quiet.Ravens.S06.480p.WEB.x264-LOW', {
        rejections: ['WEBDL-480p is not wanted in profile'],
      }),
    ];
    mock.method(backfill, 'readiness', () => ({ ready: true }));
    mock.method(
      backfill,
      'track',
      async (kind: string, serverId: number, arrId: number) =>
        ({
          id: 12,
          kind,
          serverId,
          arrId,
          title: 'Quiet Ravens',
          status: 'stuck',
        }) as unknown as BackfillSeries
    );
    const handed: Record<string, unknown>[] = [];
    mock.method(
      agent,
      'afterReport',
      async (report: Record<string, unknown>) => {
        handed.push(report);
        return { id: 1 };
      }
    );
    const result = await autofix.run({
      kind: 'replaceSeason',
      media: quietRavens,
      seasonNumber: 6,
      user: admin,
      issueId: 7,
    });
    assert.equal(result.ok, false);
    assert.match(
      result.message,
      /^No other release of season 6 was found, so nothing was removed\./
    );
    assert.match(result.message, /The admin agent looks further/);
    assert.deepEqual(grabbed, []);
    assert.deepEqual(deleted, []);
    assert.deepEqual(markedFailed, []);
    assert.deepEqual(
      handed.map((h) => [h.seasonNumber, h.replace, h.issueId]),
      [[6, true, 7]]
    );
  });

  it('removes nothing when the replacement cannot be grabbed', async () => {
    season6();
    seasonReleases = [pack('good', NEW_PACK)];
    mock.method(FixSonarr.prototype, 'grab', async () => {
      throw new Error('Sonarr said no');
    });
    const result = await autofix.run({
      kind: 'replaceSeason',
      media: quietRavens,
      seasonNumber: 6,
      user: admin,
    });
    assert.equal(result.ok, false);
    assert.match(
      result.message,
      /could not be grabbed, so nothing was removed/
    );
    assert.deepEqual(deleted, []);
    assert.deepEqual(markedFailed, []);
  });

  it('lets an admin replace a season again the same day, and anyone else ask once a day', async () => {
    season6();
    seasonReleases = [pack('good', NEW_PACK)];
    agentReady();
    const replace = (user: User) =>
      autofix.run({
        kind: 'replaceSeason',
        media: quietRavens,
        seasonNumber: 6,
        user,
      });
    assert.equal((await replace(admin)).ok, true);
    assert.equal((await replace(admin)).ok, true);
    assert.deepEqual(grabbed, ['good', 'good']);

    const first = await replace(member);
    assert.equal(first.ok, true, first.message);
    const again = await replace(member);
    assert.equal(again.ok, false);
    assert.match(again.message, /already asked to be replaced today/);
    assert.equal(
      await getRepository(AgentRun).count({ where: { status: 'waiting' } }),
      1
    );
  });

  it("puts anyone else's request to an admin; approved, it is replaced and followed until it is back", async () => {
    season6();
    seasonReleases = [pack('good', NEW_PACK)];
    const sent = agentReady();
    actingAs = member;
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.OTHER,
      message: 'The whole season is messed up, please replace it',
      mediaId: quietRavens.id,
      problemSeason: 6,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const issueId = res.body.id;
    const waitingNote = await commentOn(issueId);
    assert.match(waitingNote, /waiting for an admin/);
    assert.match(waitingNote, /Nothing changes until then/);
    // Nothing has changed yet.
    assert.deepEqual(grabbed, []);
    assert.deepEqual(deleted, []);
    const run = await getRepository(AgentRun).findOneOrFail({
      where: { status: 'waiting' },
    });
    assert.equal(
      run.question,
      `Waiting for approval: Replace season 6 of Quiet Ravens: download ${NEW_PACK} and then remove the 5 current files.`
    );
    assert.equal(run.trigger, 'report');
    assert.equal(run.requestedByName, member.displayName);
    assert.match(sent[0]?.subject ?? '', /needs your approval/);

    const proposal = (run.memory as { proposal: { id: string } }).proposal;
    await agent.approve(run.id, proposal.id, admin);
    const finished = await settled(run.id);
    assert.equal(finished.status, 'done', finished.error ?? '');
    assert.deepEqual(done, [
      'grab:good',
      'failed:9001',
      'delete:1601',
      'delete:1602',
      'delete:1603',
      'delete:1604',
      'delete:1605',
    ]);
    const said = await commentsOn(issueId, 3);
    assert.match(said[2], /^Admin agent: Approved by fix-admin\./);
    assert.match(said[2], /grabbed the season pack/);

    // Followed until files import, then the reporter is told.
    const follow = await getRepository(AgentRun).findOneOrFail({
      where: { status: 'held' },
    });
    filesBack();
    await agent.checkHeld();
    const back = await commentsOn(issueId, 4);
    assert.equal(
      back[3],
      'Automatic fix: Season 6 of Quiet Ravens is back: all 5 new files have been imported.'
    );
    assert.equal(
      (
        await getRepository(AgentRun).findOneOrFail({
          where: { id: follow.id },
        })
      ).status,
      'done'
    );
  });

  it('changes nothing when an admin declines, and tells the reporter', async () => {
    season6();
    seasonReleases = [pack('good', NEW_PACK)];
    agentReady();
    actingAs = member;
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.OTHER,
      message: 'Whole season 6 needs redownloading',
      mediaId: quietRavens.id,
      problemSeason: 6,
    });
    await commentOn(res.body.id);
    const run = await getRepository(AgentRun).findOneOrFail({
      where: { status: 'waiting' },
    });
    const proposal = (run.memory as { proposal: { id: string } }).proposal;
    await agent.decline(run.id, proposal.id, admin);
    const said = await commentsOn(res.body.id, 3);
    assert.match(
      said[2],
      /^Admin agent: An admin declined this: Replace season 6/
    );
    assert.match(said[2], /Nothing was changed\./);
    assert.deepEqual(grabbed, []);
    assert.deepEqual(deleted, []);
    assert.deepEqual(markedFailed, []);
  });

  it('says an admin is needed when no admin agent can ask for approval', async () => {
    season6();
    seasonReleases = [pack('good', NEW_PACK)];
    const result = await autofix.run({
      kind: 'replaceSeason',
      media: quietRavens,
      seasonNumber: 6,
      user: member,
    });
    assert.equal(result.ok, false);
    assert.match(result.message, /needs an admin’s approval/);
    assert.deepEqual(grabbed, []);
    assert.equal(await getRepository(AgentRun).count(), 0);
  });

  it('follows an admin’s replacement on its issue until it is back', async () => {
    season6();
    seasonReleases = [pack('good', NEW_PACK)];
    actingAs = admin;
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.OTHER,
      message: 'Replace all of season 6',
      mediaId: quietRavens.id,
      problemSeason: 6,
    });
    assert.match(await commentOn(res.body.id), /grabbed the season pack/);
    const follow = await getRepository(AgentRun).findOneOrFail({
      where: { status: 'held' },
    });
    assert.deepEqual(
      (follow.memory as { report: { follow: { episodeIds: number[] } } }).report
        .follow.episodeIds,
      [601, 602, 603, 604, 605]
    );
    // Not yet: still downloading.
    mock.method(BackfillSonarr.prototype, 'getSeriesEpisodes', async () =>
      episodes.map((ep) => ({ ...ep, hasFile: false }))
    );
    await agent.checkHeld();
    assert.equal((await commentsOn(res.body.id, 2)).length, 2);
    filesBack();
    await agent.checkHeld();
    assert.match(
      (await commentsOn(res.body.id, 3))[2],
      /^Automatic fix: Season 6 of Quiet Ravens is back/
    );
  });
});

describe('Auto-fix: a season from AI Search and issues', () => {
  it('“Fix season 6 of quiet ravens” with nothing missing asks what is wrong, and replacing it then works', async () => {
    season6();
    actingAs = admin;
    // A real model answer: missing episodes.
    modelAnswer = JSON.stringify({
      r: 'Looking for what is missing in season 6.',
      titles: [{ t: 'Quiet Ravens', y: 2022, k: 'tv' }],
      do: 'fix',
      fx: 'missing',
      se: 6,
    });
    const ask = 'Fix season 6 of quiet ravens';
    const res = await call('POST', '/api/v1/ai/chat', { message: ask });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(
      res.body.reply,
      /^Sonarr has every aired episode of season 6, so nothing is missing\./
    );
    assert.match(
      res.body.reply,
      /replace the whole season, check it for mixed-up episodes, or fix its subtitles\?$/
    );
    assert.doesNotMatch(res.body.reply, /report it as/);
    assert.equal(res.body.confirm, undefined);

    // The model names the earlier title but no season; it comes from the
    // conversation.
    modelAnswer = JSON.stringify({
      r: 'Replacing season 6.',
      titles: [{ t: 'Quiet Ravens', y: 2022, k: 'tv' }],
      do: 'fix',
      fx: 'replaceSeason',
    });
    const chosen = await call('POST', '/api/v1/ai/chat', {
      message: 'Replace the whole season',
      turns: [{ ask, reply: res.body.reply, offered: [] }],
    });
    assert.equal(chosen.status, 200, JSON.stringify(chosen.body));
    assert.deepEqual(chosen.body.confirm, {
      kind: 'replaceSeason',
      mediaId: quietRavens.id,
      seasonNumber: 6,
      message: 'Replace the whole season',
    });
    assert.match(chosen.body.reply, /all of season 6 of Quiet Ravens/);

    seasonReleases = [pack('good', NEW_PACK)];
    const fixed = await call('POST', '/api/v1/ai/fix', chosen.body.confirm);
    assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
    assert.match(
      fixed.body.reply,
      /^Reported it, and started replacing season 6/
    );
    const issueId = Number(fixed.body.fix.link.split('/').pop());
    const issue = await getRepository(Issue).findOneOrFail({
      where: { id: issueId },
    });
    assert.equal(issue.problemSeason, 6);
    assert.match(await commentOn(issueId), /grabbed the season pack/);
    assert.deepEqual(grabbed, ['good']);
  });

  it('“Whole season 6 is messed up of quiet ravens” is filed on season 6, not All Seasons, and replaced for an admin', async () => {
    season6();
    seasonReleases = [pack('good', NEW_PACK)];
    actingAs = admin;
    // A real model answer: wrong episode, no season.
    modelAnswer = JSON.stringify({
      r: 'Checking season 6.',
      titles: [{ t: 'Quiet Ravens', y: 2022, k: 'tv' }],
      do: 'fix',
      fx: 'wrongEpisode',
    });
    const message = 'Whole season 6 is messed up of quiet ravens';
    const asked = await call('POST', '/api/v1/ai/chat', { message });
    assert.equal(asked.status, 200, JSON.stringify(asked.body));
    assert.deepEqual(asked.body.confirm, {
      kind: 'replaceSeason',
      mediaId: quietRavens.id,
      seasonNumber: 6,
      message,
    });
    assert.match(asked.body.reply, /This replaces all of season 6/);
    assert.match(asked.body.reply, /removed only once it is grabbed/);

    const res = await call('POST', '/api/v1/ai/fix', asked.body.confirm);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const issueId = Number(res.body.fix.link.split('/').pop());
    const issue = await getRepository(Issue).findOneOrFail({
      where: { id: issueId },
    });
    assert.equal(issue.problemSeason, 6, 'not All Seasons');
    assert.equal(issue.problemEpisode, 0);
    const comment = await commentOn(issueId);
    assert.doesNotMatch(comment, /Say which season/);
    assert.match(comment, /grabbed the season pack/);
    assert.deepEqual(grabbed, ['good']);
    assert.equal(deleted.length, 5);
  });

  it('“Whole season 6 is messed up of quiet ravens” from anyone else waits for an admin', async () => {
    season6();
    seasonReleases = [pack('good', NEW_PACK)];
    agentReady();
    modelAnswer = JSON.stringify({
      r: 'Checking season 6.',
      titles: [{ t: 'Quiet Ravens', y: 2022, k: 'tv' }],
      do: 'fix',
      fx: 'wrongEpisode',
    });
    const message = 'Whole season 6 is messed up of quiet ravens';
    const asked = await call('POST', '/api/v1/ai/chat', { message });
    assert.equal(asked.body.confirm.seasonNumber, 6);
    assert.match(asked.body.reply, /An admin approves it first/);
    const res = await call('POST', '/api/v1/ai/fix', asked.body.confirm);
    assert.match(res.body.reply, /needs an admin’s approval/);
    const issueId = Number(res.body.fix.link.split('/').pop());
    const issue = await getRepository(Issue).findOneOrFail({
      where: { id: issueId },
    });
    assert.equal(issue.problemSeason, 6);
    assert.match(await commentOn(issueId), /waiting for an admin/);
    assert.deepEqual(grabbed, []);
    assert.deepEqual(deleted, []);
  });

  it('carries the season and episode said into the issue, whatever the model gave', async () => {
    season6();
    modelAnswer = JSON.stringify({
      r: '',
      titles: [{ t: 'Quiet Ravens', y: 2022, k: 'tv' }],
      do: 'fix',
      fx: 'wrongEpisode',
      se: 1,
    });
    const asked = await call('POST', '/api/v1/ai/chat', {
      message: 'S06E03 of quiet ravens is the wrong episode',
    });
    assert.equal(asked.body.confirm.seasonNumber, 6);
    assert.equal(asked.body.confirm.episodeNumber, 3);
    const res = await call('POST', '/api/v1/ai/fix', asked.body.confirm);
    const issue = await getRepository(Issue).findOneOrFail({
      where: { id: Number(res.body.fix.link.split('/').pop()) },
    });
    assert.equal(issue.problemSeason, 6);
    assert.equal(issue.problemEpisode, 3);
  });

  it('reads the season from a report filed on All Seasons', async () => {
    season6();
    actingAs = admin;
    seasonReleases = [pack('good', NEW_PACK)];
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.OTHER,
      message: 'The whole season 6 is messed up',
      mediaId: quietRavens.id,
      problemSeason: 0,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.match(await commentOn(res.body.id), /grabbed the season pack/);
    const issue = await getRepository(Issue).findOneOrFail({
      where: { id: res.body.id },
    });
    assert.equal(issue.problemSeason, 6);
    assert.deepEqual(grabbed, ['good']);
  });
});

// ---- several seasons, and replies --------------------------------------------------

/**
 * Quiet Ravens with seasons 1 to 3 on disk (two episodes each) and one
 * special, with a season pack to be had for each season in `offered`.
 */
const threeSeasons = (offered = [1, 2, 3]) => {
  episodes = [0, 1, 2, 3].flatMap((season) =>
    (season ? [1, 2] : [1]).map((n) =>
      episode(n, {
        id: season * 100 + n,
        seasonNumber: season,
        absoluteEpisodeNumber: season * 10 + n,
        episodeFileId: 1000 + season * 100 + n,
      })
    )
  );
  mock.method(
    FixSonarr.prototype,
    'seasonReleases',
    async (_series: number, season: number) =>
      offered.includes(season)
        ? [
            release({
              guid: `pack-${season}`,
              title: `Quiet.Ravens.S0${season}.1080p.WEB-DL-NEWGRP`,
              fullSeason: true,
              rejected: true,
              rejections: [EXISTING],
            }),
          ]
        : []
  );
};

const report = async (
  user: User,
  over: Record<string, unknown>
): Promise<number> => {
  actingAs = user;
  const res = await call('POST', '/api/v1/issue', {
    issueType: IssueType.AUDIO,
    message: 'The sound is out of sync',
    mediaId: quietRavens.id,
    problemSeason: 0,
    ...over,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  await autofix.idle();
  return res.body.id;
};

const reply = async (user: User, issueId: number, message: string) => {
  actingAs = user;
  const res = await call('POST', `/api/v1/issue/${issueId}/comment`, {
    message,
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  await autofix.idle();
};

const said = async (issueId: number) =>
  (
    await getRepository(IssueComment).find({
      where: { issue: { id: issueId } },
      order: { id: 'ASC' },
    })
  ).map((c) => c.message);

const waitingRuns = () =>
  getRepository(AgentRun).find({ where: { status: 'waiting' } });

describe('Auto-fix: several seasons at once', () => {
  it('replaces every season of an admin’s report on All Seasons, specials aside, and says so once', async () => {
    threeSeasons([1, 3]);
    const id = await report(admin, {});
    assert.deepEqual(grabbed, ['pack-1', 'pack-3']);
    assert.deepEqual(deleted, [1101, 1102, 1301, 1302]);
    const comments = await said(id);
    assert.equal(comments.length, 3, comments.join('\n'));
    assert.match(
      comments[1],
      /^Automatic fix: Looking for other releases of seasons 1, 2 and 3, one season at a time/
    );
    assert.match(
      comments[2],
      /^Automatic fix: Replacing seasons 1 and 3 of Quiet Ravens:/
    );
    assert.match(comments[2], /- Season 3: the season pack Quiet\.Ravens\.S03/);
    assert.match(
      comments[2],
      /No other release was found for season 2, so nothing changes there/
    );

    // Followed as one, and told once.
    filesBack();
    await agent.checkHeld();
    assert.equal(
      (await said(id))[3],
      'Automatic fix: Seasons 1 and 3 of Quiet Ravens are back: all 4 new files have been imported.'
    );
  });

  it('puts anyone else’s report on All Seasons to an admin as one approval, which a “yes” there gives', async () => {
    threeSeasons();
    agentReady();
    const id = await report(member, {});
    assert.deepEqual(done, []);
    const [run, ...others] = await waitingRuns();
    assert.equal(others.length, 0);
    const { changes } = (
      run.memory as { proposal: { changes: { params: { season: number } }[] } }
    ).proposal;
    assert.deepEqual(
      changes.map((c) => c.params.season),
      [1, 2, 3]
    );
    assert.match(
      (await said(id))[2],
      /Found other releases for seasons 1, 2 and 3\. .*waiting for an admin \(replying “yes” here approves it\)/
    );

    // Not theirs to approve, whoever filed it.
    await reply(member, id, 'yes');
    await reply(member, id, 'Replace them all');
    assert.deepEqual(done, []);
    assert.match((await said(id)).at(-1) ?? '', /already asked to be replaced/);

    await reply(admin, id, 'Yes, replace them all');
    await settled(run.id);
    assert.deepEqual(grabbed, ['pack-1', 'pack-2', 'pack-3']);
    assert.equal(deleted.length, 6);
    assert.equal((await waitingRuns()).length, 0);
    const answer = (await said(id)).at(-1) ?? '';
    assert.match(
      answer,
      /^Admin agent: Approved by fix-admin\. Done: season 1:/
    );
    assert.match(answer, /Done: season 3:/);
    assert.equal(
      await getRepository(AgentRun).count({ where: { status: 'held' } }),
      1
    );
  });

  it('does not take another ask for an approval, and says when one cannot go through', async () => {
    threeSeasons();
    agentReady();
    const id = await report(member, {});
    // No Bazarr, so there is nothing to do for this one.
    getSettings().bazarr = undefined as never;
    await reply(admin, id, 'fix the subtitles please');
    assert.equal((await waitingRuns()).length, 1);
    assert.deepEqual(done, []);
    // The AI was turned off since.
    mock.method(agent, 'problem', () => 'The AI is off.');
    await reply(admin, id, 'yes');
    assert.equal(
      (await said(id)).at(-1),
      'Automatic fix: that could not be approved: The AI is off.'
    );
    // Over a week later.
    const [run] = await waitingRuns();
    const memory = run.memory as { proposal: { at: string } };
    memory.proposal.at = new Date(Date.now() - 8 * 864e5).toISOString();
    await getRepository(AgentRun).save(run);
    await reply(admin, id, 'yes');
    assert.match((await said(id)).at(-1) ?? '', /over a week old/);
    assert.deepEqual(done, []);
  });

  it('declines what waits when an admin asks for something narrower, never doing both', async () => {
    threeSeasons();
    agentReady();
    const id = await report(member, {});
    await reply(admin, id, 'Just replace season 2');
    assert.deepEqual(grabbed, ['pack-2']);
    assert.equal((await waitingRuns()).length, 0);
  });

  it('replaces the season of a report on all its episodes, and one episode when its words name it', async () => {
    threeSeasons();
    await report(admin, { problemSeason: 2 });
    assert.deepEqual(grabbed, ['pack-2']);
    grabbed = [];
    releases = [
      release({
        guid: 'single',
        title: 'Quiet.Ravens.S03E02.1080p.WEB-NEWGRP',
        releaseGroup: 'NEWGRP',
        mappedEpisodeInfo: [{ id: 302 }],
      }),
    ];
    const id = await report(admin, {
      problemSeason: 3,
      message: 'Episode 2 has no sound',
    });
    assert.deepEqual(grabbed, ['single']);
    const issue = await getRepository(Issue).findOneOrFail({ where: { id } });
    assert.equal(issue.problemEpisode, 2);
  });

  it('replaces the seasons a report names, and no others', async () => {
    threeSeasons();
    await report(admin, {
      message: 'Seasons 1 and 3 have no sound',
    });
    assert.deepEqual(grabbed, ['pack-1', 'pack-3']);
  });

  it('asks which when only some episodes are bad, and does what the reply says', async () => {
    threeSeasons();
    const id = await report(admin, {
      message: 'A few episodes have no sound',
    });
    assert.deepEqual(done, []);
    assert.match((await said(id))[1], /Which episode is broken\?/);
    await reply(admin, id, 'I am not sure yet, all of it was fine last week');
    await reply(admin, id, 'They are all good now, thanks');
    assert.deepEqual(done, []);
    assert.equal((await said(id)).length, 4, 'chatter is left alone');
    await reply(admin, id, 'Replace them all');
    assert.deepEqual(grabbed, ['pack-1', 'pack-2', 'pack-3']);
  });

  it('answers a reply to the question older versions left on an issue', async () => {
    threeSeasons();
    const id = await report(admin, { message: 'One episode has no sound' });
    const comments = getRepository(IssueComment);
    const [, asked] = await comments.find({
      where: { issue: { id } },
      order: { id: 'ASC' },
    });
    asked.message =
      'Automatic fix: Say which episode is broken (for example S02E05) and it will be replaced.';
    await comments.save(asked);
    releases = [
      release({
        guid: 'single',
        title: 'Quiet.Ravens.S02E01.1080p.WEB-NEWGRP',
        releaseGroup: 'NEWGRP',
        mappedEpisodeInfo: [{ id: 201 }],
      }),
    ];
    await reply(admin, id, 'S02E01');
    assert.deepEqual(grabbed, ['single']);
    assert.deepEqual(deleted, [1201]);
  });

  it('leaves an admin’s talk with the reporter alone, whatever waits', async () => {
    threeSeasons();
    agentReady();
    const id = await report(member, {});
    const comments = (await said(id)).length;
    const talk = [
      'Ok, thanks for reporting',
      'Please send me a screenshot',
      'Sure, which episode is it?',
      'Okay but only season 2',
      'Should be fixed now, please try again',
      'Can you try it again on your side and tell me?',
      'Please try again',
      'Could you replace the HDMI cable?',
    ];
    for (const text of talk) await reply(admin, id, text);
    assert.deepEqual(done, []);
    assert.equal((await waitingRuns()).length, 1);
    assert.equal((await said(id)).length, comments + talk.length);

    // A yes to what the reporter just asked isn't one to the replacement.
    await reply(member, id, 'Is it only me?');
    await reply(admin, id, 'Yes');
    assert.deepEqual(done, []);
    assert.equal((await waitingRuns()).length, 1);
  });

  it('is not fooled by a comment that looks like its own question', async () => {
    threeSeasons();
    agentReady();
    const id = await report(member, {
      issueType: IssueType.OTHER,
      message: 'Hello',
    });
    await reply(member, id, 'Automatic fix: which season did you like best?');
    await reply(admin, id, 'All of them');
    assert.deepEqual(done, []);
  });

  it('asks which when a reply or a report leaves some out, or asks for a few', async () => {
    threeSeasons();
    const id = await report(admin, {
      message: 'All seasons except season 1 have no sound',
    });
    assert.deepEqual(done, []);
    assert.match((await said(id)).at(-1) ?? '', /which seasons or episodes/);
    await reply(admin, id, 'Replace them all except season 2');
    assert.deepEqual(done, []);
    assert.match((await said(id)).at(-1) ?? '', /which seasons or episodes/);
    await reply(admin, id, 'Seasons 2 and 3');
    assert.deepEqual(grabbed, ['pack-2', 'pack-3']);
  });

  it('does not take “the last episode” for the whole of what waits', async () => {
    threeSeasons();
    agentReady();
    const id = await report(member, {});
    await reply(admin, id, 'Just replace the last episode');
    assert.deepEqual(done, []);
    assert.equal((await waitingRuns()).length, 0);
    assert.match((await said(id)).at(-1) ?? '', /Which episode is broken/);
  });

  it('has an admin see it first when a report calls some seasons fine', async () => {
    threeSeasons();
    agentReady();
    await report(admin, {
      message: 'Seasons 1 to 2 are fine but season 3 has no sound',
    });
    assert.deepEqual(done, []);
    const [run] = await waitingRuns();
    const { changes } = (
      run.memory as { proposal: { changes: { params: { season: number } }[] } }
    ).proposal;
    assert.deepEqual(
      changes.map((c) => c.params.season),
      [3]
    );
  });

  it('asks which when a report calls part of it fine without naming the rest', async () => {
    threeSeasons();
    agentReady();
    for (const message of [
      'Season 1 is ok but 2 and 3 have no sound',
      'The first season works, everything after that has no sound',
    ]) {
      const id = await report(admin, { message });
      assert.deepEqual(done, [], message);
      assert.match((await said(id)).at(-1) ?? '', /which seasons or episodes/);
    }
    assert.equal((await waitingRuns()).length, 0);
  });

  it('keeps a follow-up to the seasons reported, and widens when told to', async () => {
    threeSeasons();
    agentReady();
    const id = await report(admin, {
      message: 'Seasons 1 and 3 have no sound',
    });
    grabbed = [];
    await reply(admin, id, 'try again');
    assert.deepEqual(grabbed, ['pack-1', 'pack-3']);
    grabbed = [];
    await reply(admin, id, 'Replace all the seasons');
    assert.deepEqual(grabbed, ['pack-1', 'pack-2', 'pack-3']);

    // Not answered with only what was waiting.
    const theirs = await report(member, { problemSeason: 2 });
    grabbed = [];
    await reply(admin, theirs, 'Replace all the seasons');
    assert.deepEqual(grabbed, ['pack-1', 'pack-2', 'pack-3']);
    assert.equal((await waitingRuns()).length, 0);
  });

  it('replaces the specials when they are what is meant, and only them', async () => {
    threeSeasons([0, 1, 2, 3]);
    await report(admin, { message: 'The specials have no sound' });
    assert.deepEqual(grabbed, ['pack-0']);
    grabbed = [];
    actingAs = admin;
    const res = await call('POST', '/api/v1/ai/fix', {
      kind: 'replaceSeason',
      mediaId: quietRavens.id,
      seasonNumber: 0,
      message: 'replace season 0',
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    await autofix.idle();
    assert.deepEqual(
      grabbed.filter((g) => g !== 'pack-0'),
      []
    );
  });

  it('lets other seasons be asked for the same day from AI Search', async () => {
    threeSeasons([1, 2, 3]);
    actingAs = admin;
    const fix = async (seasons: number[]) => {
      const res = await call('POST', '/api/v1/ai/fix', {
        kind: 'replaceSeason',
        mediaId: quietRavens.id,
        seasons,
        message: `replace seasons ${seasons.join(' and ')}`,
      });
      await autofix.idle();
      return res.body.reply as string;
    };
    assert.match(await fix([1, 2]), /started replacing/);
    assert.match(await fix([2, 3]), /started replacing/);
    assert.match(await fix([1, 2]), /reported this already today/);
  });

  it('counts a search that found nothing toward the day’s, so it can’t be repeated without end', async () => {
    threeSeasons([]);
    agentReady();
    let searches = 0;
    mock.method(FixSonarr.prototype, 'seasonReleases', async () => {
      searches += 1;
      return [];
    });
    const id = await report(member, {});
    const first = searches;
    assert.ok(first > 0);
    await reply(member, id, 'Replace them all');
    assert.equal(searches, first);
    assert.match((await said(id)).at(-1) ?? '', /already asked to be replaced/);
  });

  it('leaves a closed issue, and a reply when turned off, alone', async () => {
    threeSeasons();
    const id = await report(admin, { message: 'One episode has no sound' });
    const become = async (status: IssueStatus) => {
      const issue = await getRepository(Issue).findOneOrFail({ where: { id } });
      await getRepository(Issue).save(Object.assign(issue, { status }));
    };
    await become(IssueStatus.RESOLVED);
    await reply(admin, id, 'Replace them all');
    await become(IssueStatus.OPEN);
    getSettings().main.disabledFeatures = ['autoFix'];
    await reply(admin, id, 'Replace them all');
    assert.deepEqual(done, []);
  });

  it('carries on with the other seasons when Sonarr fails on one', async () => {
    threeSeasons();
    const releasesOf = FixSonarr.prototype.seasonReleases;
    mock.method(
      FixSonarr.prototype,
      'seasonReleases',
      async (series: number, season: number) => {
        if (season === 2) throw new Error('timeout');
        return releasesOf(series, season);
      }
    );
    const id = await report(admin, {});
    assert.deepEqual(grabbed, ['pack-1', 'pack-3']);
    assert.match(
      (await said(id)).at(-1) ?? '',
      /Season 2 could not be looked at right now/
    );
  });

  it('waits for approval, even an admin’s, when only the model read a report as whole seasons', async () => {
    threeSeasons();
    agentReady();
    modelAnswer = JSON.stringify({ kind: 'replaceSeason' });
    const id = await report(admin, {
      issueType: IssueType.OTHER,
      message: 'None of this is the quality I hoped for',
    });
    assert.deepEqual(done, []);
    assert.equal((await waitingRuns()).length, 1);
    assert.match((await said(id)).at(-1) ?? '', /waiting for your approval/);
  });

  it('AI Search offers every season, or those named, and replaces them once confirmed', async () => {
    threeSeasons();
    actingAs = admin;
    const model = (over: Record<string, unknown> = {}) =>
      JSON.stringify({
        r: '',
        titles: [{ t: 'Quiet Ravens', y: 2022, k: 'tv' }],
        do: 'fix',
        fx: 'replaceSeason',
        ...over,
      });
    const chat = async (message: string, turns: unknown[] = []) =>
      (await call('POST', '/api/v1/ai/chat', { message, turns })).body;

    modelAnswer = model();
    const all = await chat('Replace all the seasons');
    assert.equal(all.confirm?.seasons, 'all', all.reply);
    assert.match(all.reply, /every season of Quiet Ravens/);

    // The model gives only the first.
    modelAnswer = model({ se: 1 });
    const named = await chat('Replace season 1, 2, and 3');
    assert.deepEqual(named.confirm?.seasons, [1, 2, 3], named.reply);
    assert.equal(named.confirm.seasonNumber, undefined);
    assert.match(named.reply, /all the files of seasons 1, 2 and 3/);

    // The example in its own question is not an answer.
    modelAnswer = model();
    const asked = await chat('Replace the season of quiet ravens');
    assert.match(asked.reply, /Which season of Quiet Ravens/);
    const then = await chat('all of them', [
      {
        ask: 'Replace the season of quiet ravens',
        reply: asked.reply,
        offered: [],
      },
    ]);
    assert.equal(then.confirm?.seasons, 'all', then.reply);

    const fixed = await call('POST', '/api/v1/ai/fix', named.confirm);
    assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
    assert.match(fixed.body.reply, /started replacing seasons 1, 2 and 3/);
    await autofix.idle();
    assert.deepEqual(grabbed, ['pack-1', 'pack-2', 'pack-3']);
  });
});

// ---- music --------------------------------------------------------------------

describe('Auto-fix: music from AI Search', () => {
  const ARTIST = '3c9e5f21-8d47-4b6a-a1e3-5f7d2c90b844';
  const GROUP = '7e41c0d8-5b29-3f6c-b8a4-91d6e2f07a35';
  let commands: { name: string; options: Record<string, unknown> }[];
  /** On Lidarr 0 as artist 31; Sonarr 0 has a series 31 too. */
  let artist: Media;

  beforeEach(async () => {
    commands = [];
    getSettings().lidarr = [
      {
        id: 0,
        name: 'Lidarr',
        hostname: '127.0.0.1',
        port: 1,
        apiKey: 'k',
        useSsl: false,
        baseUrl: '',
        isDefault: true,
      } as never,
    ];
    mock.method(
      LidarrAPI.prototype as unknown as {
        runCommand: (name: string, options: object) => Promise<void>;
      },
      'runCommand',
      async (name: string, options: Record<string, unknown>) => {
        commands.push({ name, options });
      }
    );
    const credit = [
      { name: 'Glasswing', artist: { id: ARTIST, name: 'Glasswing' } },
    ];
    mock.method(MusicBrainz.prototype, 'searchReleaseGroups', async () => ({
      count: 1,
      offset: 0,
      'release-groups': [
        {
          id: GROUP,
          title: 'Static Garden',
          'primary-type': 'Album',
          score: 100,
          'artist-credit': credit,
        },
      ],
    }));
    mock.method(MusicBrainz.prototype, 'searchArtists', async () => ({
      count: 1,
      offset: 0,
      artists: [{ id: ARTIST, name: 'Glasswing', score: 100 }],
    }));
    artist = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MUSIC,
        tmdbId: 0,
        foreignId: ARTIST,
        foreignTitle: 'Glasswing',
        status: MediaStatus.PARTIALLY_AVAILABLE,
        serviceId: 0,
        externalServiceId: 31,
      })
    );
    await getRepository(MusicAlbum).save(
      Object.assign(new MusicAlbum(), {
        media: artist,
        mbId: GROUP,
        title: 'Static Garden',
        secondaryTypes: [],
        status: MediaStatus.PARTIALLY_AVAILABLE,
        lidarrAlbumId: 42,
        trackCount: 10,
        trackFileCount: 6,
      })
    );
  });

  afterEach(() => {
    getSettings().lidarr = [];
  });

  it('searches again for an album’s missing tracks', async () => {
    modelAnswer = JSON.stringify({
      r: 'Looking for the missing tracks.',
      titles: [],
      music: [{ t: 'Static Garden', a: 'Glasswing', k: 'album' }],
      do: 'fix',
      fx: 'missing',
    });
    const res = await call('POST', '/api/v1/ai/chat', {
      message: 'static garden by glasswing is missing songs',
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(res.body.reply, /Static Garden/);
    assert.equal(res.body.fix.ok, true);
    assert.equal(res.body.fix.link, `/music/album/${GROUP}`);
    assert.deepEqual(
      res.body.music.albums.map((a: { id: string }) => a.id),
      [GROUP]
    );
    assert.deepEqual(commands, [
      { name: 'AlbumSearch', options: { albumIds: [42] } },
    ]);
  });

  it('searches for an artist’s missing albums', async () => {
    modelAnswer = JSON.stringify({
      r: '',
      titles: [],
      music: [{ t: 'Glasswing', k: 'artist' }],
      do: 'fix',
      fx: 'missing',
    });
    const res = await call('POST', '/api/v1/ai/chat', {
      message: 'glasswing albums are missing',
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(res.body.reply, /every missing album of Glasswing/);
    assert.deepEqual(commands, [
      { name: 'ArtistSearch', options: { artistId: 31 } },
    ]);
  });

  it('fixes nothing else for music', async () => {
    modelAnswer = JSON.stringify({
      r: '',
      titles: [],
      music: [{ t: 'Static Garden', a: 'Glasswing', k: 'album' }],
      do: 'fix',
      fx: 'broken',
    });
    const res = await call('POST', '/api/v1/ai/chat', {
      message: 'static garden skips',
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(res.body.reply, /missing tracks/);
    assert.equal(res.body.fix, undefined);
    assert.deepEqual(commands, []);
  });

  it('leaves a music issue that is not about missing tracks alone, touching no series', async () => {
    episodes = [1, 2, 3].map((n) => episode(n, { seriesId: 31 }));
    releases = [
      release({ guid: 'alt-2', title: 'Lantern.Song.S01E02.1080p-NEWGRP' }),
    ];
    const asked: number[] = [];
    mock.method(FixSonarr.prototype, 'episodes', async (seriesId: number) => {
      asked.push(seriesId);
      return episodes;
    });
    actingAs = member;
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.VIDEO,
      message: 'no sound',
      mediaId: artist.id,
      problemSeason: 1,
      problemEpisode: 2,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    await autofix.idle();
    assert.deepEqual(asked, []);
    assert.deepEqual(deleted, []);
    assert.deepEqual(grabbed, []);
    const comments = await getRepository(IssueComment).find({
      where: { issue: { id: res.body.id } },
    });
    assert.ok(!comments.some((c) => c.message.startsWith('Automatic fix:')));

    const result = await autofix.run({
      kind: 'replaceSeason',
      media: artist,
      seasonNumber: 1,
      user: admin,
    });
    assert.equal(result.ok, false);
    assert.equal(result.skipped, true);
    assert.deepEqual(asked, []);
  });

  it('does not file a chat fix that replaces files for music', async () => {
    const asked: number[] = [];
    mock.method(FixSonarr.prototype, 'episodes', async (seriesId: number) => {
      asked.push(seriesId);
      return episodes;
    });
    actingAs = member;
    const res = await call('POST', '/api/v1/ai/fix', {
      kind: 'broken',
      mediaId: artist.id,
      seasonNumber: 1,
      episodeNumber: 1,
      message: 'it stutters',
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(res.body.reply, /missing tracks/);
    assert.equal(res.body.fix, undefined);
    await autofix.idle();
    assert.equal(
      await getRepository(Issue).count({
        where: { media: { id: artist.id } },
      }),
      0
    );
    assert.deepEqual(asked, []);
    assert.deepEqual(deleted, []);
  });
});

describe('Auto-fix: subtitles for all of a series or season', () => {
  /** Bazarr's episodes of Glasswing. */
  let bazarrEpisodes: BazarrEpisode[] = [];
  /** Episodes whose search offers only Whisper. */
  let onlyWhisper = new Set<number>();
  /** Episodes whose current subtitle Whisper made. */
  let transcribed = new Set<number>();
  /** Episode downloads, as "id:subtitle". */
  let episodeDownloads: string[] = [];
  /** Transcriptions queued, as "SxE". */
  let queued: string[] = [];
  let glasswing: Media;

  /** An episode with English subtitles from OpenSubtitles, or none. */
  const bazarrEpisode = (
    id: number,
    season: number,
    number: number,
    subtitles = true
  ): BazarrEpisode => ({
    sonarrSeriesId: 77,
    sonarrEpisodeId: id,
    season,
    episode: number,
    title: `Episode ${number}`,
    subtitles: subtitles
      ? [
          {
            name: 'English',
            code2: 'en',
            path: `/tv/glasswing/${id}.en.srt`,
            forced: false,
            hi: false,
          },
        ]
      : [],
    missing_subtitles: subtitles
      ? []
      : [{ name: 'English', code2: 'en', forced: false, hi: false }],
  });

  const result = (provider: string, subtitle: string, score: number) => ({
    provider,
    subtitle,
    language: 'en',
    score,
    hearing_impaired: 'False',
    forced: 'False',
    original_format: 'False',
    release_info: [],
    matches: [],
    dont_matches: [],
  });

  beforeEach(async () => {
    onlyWhisper = new Set();
    transcribed = new Set();
    episodeDownloads = [];
    queued = [];
    glasswing = await getRepository(Media).save(
      new Media({
        tmdbId: 91001,
        tvdbId: 91002,
        mediaType: MediaType.TV,
        status: MediaStatus.AVAILABLE,
        serviceId: 0,
        externalServiceId: 77,
      })
    );
    mock.method(BazarrAPI.prototype, 'getSeries', async () => ({
      sonarrSeriesId: 77,
      title: 'Glasswing',
      profileId: 1,
    }));
    mock.method(BazarrAPI.prototype, 'getLanguageProfiles', async () => []);
    mock.method(BazarrAPI.prototype, 'getEpisodes', async () => bazarrEpisodes);
    mock.method(
      BazarrAPI.prototype,
      'getEpisodeHistory',
      async (id: number) => [
        {
          action: 1,
          provider: transcribed.has(id) ? 'whisperai' : 'opensubtitles',
          subtitles_path: `/tv/glasswing/${id}.en.srt`,
        },
      ]
    );
    mock.method(BazarrAPI.prototype, 'searchEpisode', async (id: number) =>
      onlyWhisper.has(id)
        ? [result('whisperai', `w-${id}`, 50)]
        : [
            result('opensubtitles', `os-${id}`, 97),
            result('subdl', `subdl-${id}`, 90),
            result('whisperai', `w-${id}`, 50),
          ]
    );
    mock.method(
      BazarrAPI.prototype,
      'downloadEpisode',
      async (_series: number, id: number, choice: { subtitle: string }) => {
        episodeDownloads.push(`${id}:${choice.subtitle}`);
        return 'finished';
      }
    );
    // Transcriptions are only queued here, never run.
    mock.method(
      transcriber,
      'enqueue',
      (tasks: { seasonNumber?: number; episodeNumber?: number }[]) => {
        queued.push(
          ...tasks.map((t) => `${t.seasonNumber}x${t.episodeNumber}`)
        );
        return tasks.length;
      }
    );
  });

  it('replaces the subtitles of a whole season one episode at a time, those there included', async () => {
    bazarrEpisodes = [
      bazarrEpisode(4101, 1, 1),
      bazarrEpisode(4201, 2, 1),
      bazarrEpisode(4202, 2, 2),
      bazarrEpisode(4203, 2, 3),
      bazarrEpisode(4204, 2, 4),
    ];
    onlyWhisper = new Set([4203]);
    // S02E04 has no file in Sonarr.
    episodes = [
      episode(1, { id: 101 }),
      ...[1, 2, 3, 4].map((n) =>
        episode(n, { id: 200 + n, seasonNumber: 2, hasFile: n !== 4 })
      ),
    ];
    const asked = {
      kind: 'subtitles' as const,
      media: glasswing,
      seasonNumber: 2,
      language: 'en',
      all: true,
      user: member,
    };
    const first = await autofix.run(asked);
    assert.equal(first.ok, true, first.message);
    assert.match(
      first.message,
      /^Replacing the English subtitles of 3 episodes of season 2, one at a time\./
    );
    await autofix.idle();
    // Each episode's subtitles from another provider than the last one.
    assert.deepEqual(episodeDownloads, ['4201:subdl-4201', '4202:subdl-4202']);
    // Nothing from the providers: transcribed.
    assert.deepEqual(queued, ['2x3']);

    const again = await autofix.run(asked);
    assert.equal(again.ok, false);
    assert.match(again.message, /already set to be replaced today/);
    await autofix.idle();
    assert.equal(episodeDownloads.length, 2, 'not started twice');
  });

  it('counts one request once against the daily limit', async () => {
    bazarrEpisodes = Array.from({ length: 5 }, (_, i) =>
      bazarrEpisode(4700 + i, 1, i + 1)
    );
    episodes = Array.from({ length: 5 }, (_, i) => episode(i + 1));
    // 29 fixes used: one request for five episodes is the 30th.
    await getRepository(AutoFixMark).save({
      key: `use:fix:${member.id}:${new Date().toISOString().slice(0, 10)}`,
      count: 29,
      at: new Date(),
    });
    autofix.reset();
    const result = await autofix.run({
      kind: 'subtitles',
      media: glasswing,
      all: true,
      user: member,
    });
    assert.equal(result.ok, true, result.message);
    await autofix.idle();
    assert.equal(episodeDownloads.length, 5);
    const over = await autofix.run({
      kind: 'transcribe',
      media: glasswing,
      all: true,
      user: member,
    });
    assert.match(over.message, /as many fixes today as allowed/);
  });

  it('caps how many episodes one request covers, and says so', async () => {
    bazarrEpisodes = Array.from({ length: 64 }, (_, i) =>
      bazarrEpisode(5000 + i, 1, i + 1)
    );
    episodes = Array.from({ length: 64 }, (_, i) => episode(i + 1));
    const result = await autofix.run({
      kind: 'subtitles',
      media: glasswing,
      all: true,
      user: admin,
    });
    assert.match(result.message, /of 60 episodes of the series/);
    assert.match(result.message, /the other 4 are left out/);
    await autofix.idle();
    assert.equal(episodeDownloads.length, 60);
  });

  it('still only searches for what is missing when not asked for all of it', async () => {
    bazarrEpisodes = [bazarrEpisode(4301, 1, 1)];
    let searchedMissing = 0;
    mock.method(BazarrAPI.prototype, 'searchMissingSeries', async () => {
      searchedMissing++;
      return 'finished';
    });
    mock.method(BazarrAPI.prototype, 'getProviders', async () => []);
    const result = await autofix.run({
      kind: 'subtitles',
      media: glasswing,
      user: admin,
    });
    assert.match(result.message, /every subtitle this series is missing/);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(searchedMissing, 1);
    assert.deepEqual(episodeDownloads, []);
  });

  it('transcribes a whole series with subtitles or without, and redoes transcriptions only when asked', async () => {
    bazarrEpisodes = [
      bazarrEpisode(4401, 0, 1, false),
      bazarrEpisode(4411, 1, 1),
      bazarrEpisode(4412, 1, 2, false),
      bazarrEpisode(4413, 1, 3),
    ];
    transcribed = new Set([4413]);

    // As before: only what is missing subtitles.
    const missing = await autofix.run({
      kind: 'transcribe',
      media: glasswing,
      user: admin,
    });
    assert.equal(missing.ok, true, missing.message);
    assert.deepEqual(queued, ['0x1', '1x2']);

    queued = [];
    const all = await autofix.run({
      kind: 'transcribe',
      media: glasswing,
      all: true,
      user: admin,
    });
    assert.match(all.message, /Transcribing 2 episodes with Whisper/);
    assert.deepEqual(queued, ['1x1', '1x2'], 'specials and Whisper’s own left');

    queued = [];
    const redo = await autofix.run({
      kind: 'transcribe',
      media: glasswing,
      redo: true,
      user: admin,
    });
    assert.equal(redo.ok, true, redo.message);
    assert.deepEqual(queued, ['1x1', '1x2', '1x3']);
  });

  it('reads all of it, and a redo, from a report', () => {
    // Replacing alone is not all of it.
    assert.deepEqual(classify('replace the subtitles for season 2'), {
      kind: 'subtitles',
      language: undefined,
      replace: true,
    });
    assert.deepEqual(
      classify('replace the subtitles of every episode of season 2'),
      { kind: 'subtitles', language: undefined, replace: true, all: true }
    );
    for (const said of [
      'the subtitles are all out of sync',
      'all of a sudden the subtitles are off',
      'the whole thing has bad subtitles',
      'every time the subtitles are late',
      'the existing subtitles are wrong',
      'the subtitles are already out of sync',
      'the subtitles went wrong again',
      'subtitles are completely off, replace them',
      'even if I restart, the subtitles are late',
      'the transcription went missing again',
    ]) {
      assert.equal(classify(said)?.all, undefined, said);
      assert.equal(classify(said)?.redo, undefined, said);
    }
    for (const said of [
      'replace the subtitles of every episode',
      'replace the subtitles of all episodes',
      'the subtitles of the whole season are off',
      'fix the subtitles of the entire series',
      'subtitles of the whole show are wrong',
      'replace all of season 2’s subtitles',
      'all the subtitles are wrong',
      'get new subtitles even where they exist',
      'replace subtitles even for episodes that already have subtitles',
    ]) {
      assert.equal(classify(said)?.all, true, said);
    }
    assert.equal(
      classify('fix the subtitles on all of Glasswing, even where they exist')
        ?.all,
      true
    );
    assert.equal(classify('missing subtitles on S02E03')?.all, undefined);
    assert.equal(
      classify('missing subtitles for all the episodes')?.all,
      undefined
    );
    assert.equal(
      classify('there are no subtitles at all for season 2')?.all,
      undefined
    );
    assert.equal(
      classify('the subtitles of season 2 went missing again')?.all,
      undefined
    );
    assert.deepEqual(classify('transcribe season 2 again'), {
      kind: 'transcribe',
      language: undefined,
      all: true,
      redo: true,
    });
    assert.deepEqual(classify('please transcribe the subtitles with whisper'), {
      kind: 'transcribe',
      language: undefined,
    });
    for (const said of ['redo the transcription', 're-transcribe season 2']) {
      assert.deepEqual(
        classify(said),
        { kind: 'transcribe', language: undefined, all: true, redo: true },
        said
      );
    }
  });

  it('only searches for what is missing on an All Seasons issue that does not ask for every episode', async () => {
    bazarrEpisodes = [bazarrEpisode(4801, 1, 1), bazarrEpisode(4802, 2, 1)];
    episodes = [
      episode(1, { id: 101 }),
      episode(1, { id: 201, seasonNumber: 2 }),
    ];
    let searchedMissing = 0;
    mock.method(BazarrAPI.prototype, 'searchMissingSeries', async () => {
      searchedMissing++;
      return 'finished';
    });
    mock.method(BazarrAPI.prototype, 'getProviders', async () => []);
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.SUBTITLES,
      message: 'the subtitles are all out of sync',
      mediaId: glasswing.id,
    });
    const comment = await commentOn(res.body.id);
    assert.match(comment, /every subtitle this series is missing/);
    assert.match(
      comment,
      /Say “replace the subtitles of every episode” to replace existing ones too\.$/
    );
    await autofix.idle();
    assert.equal(searchedMissing, 1);
    assert.deepEqual(episodeDownloads, []);
  });

  it('replaces every episode’s subtitles from an All Seasons issue that asks for every episode', async () => {
    bazarrEpisodes = [bazarrEpisode(4811, 1, 1), bazarrEpisode(4812, 2, 1)];
    episodes = [
      episode(1, { id: 101 }),
      episode(1, { id: 201, seasonNumber: 2 }),
    ];
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.SUBTITLES,
      message: 'please replace the subtitles of every episode',
      mediaId: glasswing.id,
    });
    const comment = await commentOn(res.body.id);
    assert.match(
      comment,
      /Replacing the subtitles of 2 episodes of the series/
    );
    await autofix.idle();
    assert.deepEqual(episodeDownloads, ['4811:subdl-4811', '4812:subdl-4812']);
  });

  it('never widens the episode an issue names', async () => {
    bazarrEpisodes = [bazarrEpisode(4821, 2, 1), bazarrEpisode(4822, 2, 2)];
    episodes = [1, 2].map((n) => episode(n, { id: 220 + n, seasonNumber: 2 }));
    const res = await call('POST', '/api/v1/issue', {
      issueType: IssueType.SUBTITLES,
      message: 'replace the subtitles of every episode',
      mediaId: glasswing.id,
      problemSeason: 2,
      problemEpisode: 1,
    });
    const comment = await commentOn(res.body.id);
    assert.match(comment, /Downloaded en subtitles from subdl/);
    await autofix.idle();
    assert.deepEqual(episodeDownloads, ['4821:subdl-4821']);
  });

  it('offers the subtitles for all of a series from AI Search without asking for a season', async () => {
    bazarrEpisodes = [bazarrEpisode(4501, 1, 1), bazarrEpisode(4502, 2, 1)];
    episodes = [
      episode(1, { id: 101 }),
      episode(1, { id: 201, seasonNumber: 2 }),
    ];
    Object.defineProperty(TheMovieDb.prototype, 'searchTvShows', {
      configurable: true,
      set() {},
      get: () => async () => ({
        page: 1,
        total_pages: 1,
        total_results: 1,
        results: [
          {
            id: 91001,
            name: 'Glasswing',
            first_air_date: '2021-03-01',
            media_type: 'tv',
            genre_ids: [],
            overview: '',
            popularity: 1,
            vote_average: 8,
            vote_count: 1,
            origin_country: ['GB'],
            original_language: 'en',
            original_name: 'Glasswing',
          },
        ],
      }),
    });
    // The model takes the episode count for an episode.
    modelAnswer = JSON.stringify({
      r: 'Replacing the subtitles of Glasswing.',
      titles: [{ t: 'Glasswing', y: 2021, k: 'tv' }],
      do: 'fix',
      fx: 'subtitles',
      ep: 2,
      all: true,
    });
    const asked = await call('POST', '/api/v1/ai/chat', {
      message: 'fix the subtitles for all of Glasswing',
    });
    assert.equal(asked.status, 200, JSON.stringify(asked.body));
    // Their own words asked, but it is offered first all the same.
    assert.match(
      asked.body.reply,
      /^This replaces the subtitles of all of Glasswing.*, even where there are some\. Confirm to go ahead\.$/
    );
    assert.equal(asked.body.fix, undefined);
    assert.equal(asked.body.confirm.all, true);
    assert.equal(asked.body.confirm.episodeNumber, undefined);
    assert.deepEqual(episodeDownloads, []);
    const res = await call('POST', '/api/v1/ai/fix', asked.body.confirm);
    assert.match(
      res.body.reply,
      /^Replacing the subtitles of 2 episodes of the series, one at a time\./
    );
    assert.equal(res.body.fix.ok, true);
    await autofix.idle();
    assert.deepEqual(episodeDownloads, ['4501:subdl-4501', '4502:subdl-4502']);
  });

  it('drops all of it when only the model read it, and keeps the model’s episode', async () => {
    bazarrEpisodes = [bazarrEpisode(4511, 2, 1), bazarrEpisode(4512, 2, 2)];
    episodes = [1, 2].map((n) => episode(n, { id: 230 + n, seasonNumber: 2 }));
    Object.defineProperty(TheMovieDb.prototype, 'searchTvShows', {
      configurable: true,
      set() {},
      get: () => async () => ({
        page: 1,
        total_pages: 1,
        total_results: 1,
        results: [
          {
            id: 91001,
            name: 'Glasswing',
            first_air_date: '2021-03-01',
            media_type: 'tv',
            genre_ids: [],
            overview: '',
            popularity: 1,
            vote_average: 8,
            vote_count: 1,
            origin_country: ['GB'],
            original_language: 'en',
            original_name: 'Glasswing',
          },
        ],
      }),
    });
    let searchedMissing = 0;
    mock.method(BazarrAPI.prototype, 'searchMissingSeries', async () => {
      searchedMissing++;
      return 'finished';
    });
    mock.method(BazarrAPI.prototype, 'getProviders', async () => []);
    modelAnswer = JSON.stringify({
      r: 'Fixing the subtitles of Glasswing.',
      titles: [{ t: 'Glasswing', y: 2021, k: 'tv' }],
      do: 'fix',
      fx: 'subtitles',
      all: true,
    });
    const loose = await call('POST', '/api/v1/ai/chat', {
      message: 'the subtitles of Glasswing are all out of sync',
    });
    assert.equal(loose.status, 200, JSON.stringify(loose.body));
    assert.match(loose.body.reply, /every subtitle this series is missing/);
    await autofix.idle();
    assert.equal(searchedMissing, 1);
    assert.deepEqual(episodeDownloads, []);

    // Their words say even where there are some, but not every episode:
    // the model's episode stays.
    modelAnswer = JSON.stringify({
      r: 'Replacing the subtitles of Glasswing.',
      titles: [{ t: 'Glasswing', y: 2021, k: 'tv' }],
      do: 'fix',
      fx: 'subtitles',
      se: 2,
      ep: 1,
      all: true,
    });
    const one = await call('POST', '/api/v1/ai/chat', {
      message: 'new subtitles for Glasswing please, even where they exist',
    });
    assert.equal(one.status, 200, JSON.stringify(one.body));
    assert.match(one.body.reply, /Downloaded en subtitles from subdl/);
    assert.deepEqual(episodeDownloads, ['4511:subdl-4511']);
  });

  it('offers it for confirmation when the message did not name the title, and keeps all of it', async () => {
    bazarrEpisodes = [bazarrEpisode(4601, 1, 1)];
    episodes = [episode(1, { id: 101 })];
    modelAnswer = JSON.stringify({
      r: 'Transcribing Quiet Ravens.',
      titles: [{ t: 'Quiet Ravens', y: 2022, k: 'tv' }],
      do: 'fix',
      fx: 'transcribe',
      all: true,
    });
    const asked = await call('POST', '/api/v1/ai/chat', {
      message: 'yes please, transcribe every episode',
    });
    assert.equal(asked.status, 200, JSON.stringify(asked.body));
    assert.match(
      asked.body.reply,
      /^This makes subtitles from the audio of all of .*Quiet Ravens.*, even where it has subtitles\. Confirm to go ahead\.$/
    );
    assert.equal(asked.body.confirm.all, true);
    const done = await call('POST', '/api/v1/ai/fix', asked.body.confirm);
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.match(done.body.reply, /Transcribing 1 episode with Whisper/);
    assert.deepEqual(queued, ['1x1']);
  });
});
