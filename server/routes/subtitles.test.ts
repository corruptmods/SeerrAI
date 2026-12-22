import { bazarrJobPoll, jobLive } from '@server/api/bazarr';
import PlexTvAPI from '@server/api/plextv';
import { MediaStatus, MediaType } from '@server/constants/media';
import { MediaServerType } from '@server/constants/server';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { User } from '@server/entity/User';
import type {
  EpisodeSubtitles,
  MovieSubtitles,
  SeriesSubtitles,
  SubtitleSearchResponse,
  TranscriptionStatus,
} from '@server/interfaces/api/subtitlesInterfaces';
import { Permission } from '@server/lib/permissions';
import { pickStream } from '@server/lib/plexSubtitles';
import type { RadarrSettings, SonarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import {
  bazarrIdOf,
  forgetOffered,
  forgetWhisper,
  gapsOf,
  originsOf,
  queueMovieTranscription,
  transcribedPaths,
} from '@server/lib/subtitles';
import transcriber, { Transcriber } from '@server/lib/transcriber';
import subtitleRoutes, { episodesToTranscribe } from '@server/routes/subtitles';
import { setupTestDb } from '@server/test/db';
import express from 'express';
import * as OpenApiValidator from 'express-openapi-validator';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';

/*
 * Subtitles through the real OpenAPI validator, against a stand-in Bazarr
 * returning what a real one (1.6.3) sends, and a stand-in Plex server. Like
 * real Bazarr, it runs downloads and searches as queued jobs and responds once
 * queued; a finished transcription job writes Whisper's subtitle into the
 * history.
 */

setupTestDb();

const KEY = 'bazarr-key';
const RADARR_ID = 3745;
const SONARR_ID = 844;

const movie = {
  radarrId: RADARR_ID,
  title: '10 Juniper Lane',
  profileId: 2,
  sceneName: '10.Juniper.Lane.2016.1080p.BDRip.DDP7.1.Atmos.x265-Brindle',
  subtitles: [
    {
      name: 'English',
      code2: 'en',
      code3: 'eng',
      path: null,
      forced: false,
      hi: false,
      file_size: null,
      embedded_track_id: 2,
      id: 102498,
    },
    {
      name: 'English',
      code2: 'en',
      code3: 'eng',
      path: '/movies/10 Juniper Lane (2016)/10 Juniper Lane (2016) Bluray-1080p.eng.srt',
      forced: false,
      hi: false,
      file_size: 54358,
      embedded_track_id: null,
      id: 103755,
    },
  ],
  missing_subtitles: [],
};

const SEASON_4 = '/tv/Lantern Song - Harbour Lights/Season 4/';
const episode = (n: number, subtitles: unknown[], missing = false) => ({
  sonarrSeriesId: SONARR_ID,
  sonarrEpisodeId: 139840 + n,
  season: 4,
  episode: n,
  title: `Episode ${n}`,
  subtitles,
  missing_subtitles: missing
    ? [{ name: 'English', code2: 'en', code3: 'eng', forced: false, hi: false }]
    : [],
});
const fileSub = (n: number) => ({
  name: 'English',
  code2: 'en',
  code3: 'eng',
  path: `${SEASON_4}E${n}.en.srt`,
  forced: false,
  hi: false,
  file_size: 20000,
  id: 900 + n,
});
const episodes = [
  episode(10, [
    {
      name: 'English',
      code2: 'en',
      path: null,
      forced: false,
      hi: false,
      embedded_track_id: 2,
      id: 810,
    },
  ]),
  episode(11, [], true),
  episode(18, [fileSub(18)]),
  episode(19, [fileSub(19)]),
];

/** Newest first, as Bazarr sends history. */
const historyFor: Record<number, unknown[]> = {
  [139840 + 18]: [
    { action: 5, provider: null, subtitles_path: `${SEASON_4}E18.en.srt` },
    {
      action: 1,
      provider: 'whisperai',
      subtitles_path: `${SEASON_4}E18.en.srt`,
    },
  ],
  [139840 + 19]: [
    {
      action: 1,
      provider: 'opensubtitlescom',
      subtitles_path: `${SEASON_4}E19.en.srt`,
    },
    {
      action: 1,
      provider: 'whisperai',
      subtitles_path: `${SEASON_4}E19.en.srt`,
    },
  ],
};

const searchResults = [
  {
    provider: 'opensubtitlescom',
    subtitle: 'f5039fa8',
    language: 'en',
    score: 90,
    hearing_impaired: 'False',
    forced: 'False',
    original_format: 'False',
    release_info: ['10 Juniper Lane (2016) Bluray-1080p tt1288044'],
    matches: ['hearing_impaired', 'resolution', 'year', 'source', 'title'],
    dont_matches: ['audio_codec', 'hash', 'video_codec', 'release_group'],
    uploader: 'someone',
    url: 'https://example.invalid',
  },
  {
    provider: 'whisperai',
    subtitle: '869461e4',
    language: 'en',
    score: 33,
    hearing_impaired: 'False',
    forced: 'False',
    original_format: 'False',
    release_info: ['transcribe English audio -> English SRT'],
    matches: ['hearing_impaired', 'title'],
    dont_matches: ['year', 'source'],
    uploader: null,
    url: null,
  },
];

/** The stand-in Bazarr's current state; each test starts from the above. */
let movieNow: Omit<typeof movie, 'missing_subtitles'> & {
  missing_subtitles: unknown[];
} = movie;
let resultsNow: typeof searchResults = searchResults;
let providersOn = ['opensubtitlescom', 'whisperai'];
/** Providers Bazarr has paused: error and retry time. */
let pausedNow: Record<string, { status: string; retry: string }> = {};
/** Holds Bazarr's own search open until released. */
let searchGate: Promise<void> | undefined;
/** Holds Plex's single-episode answers until released. */
let plexGate: Promise<void> | undefined;

/** False: an older Bazarr without a job list, which responds when done. */
let jobsApi = true;
let jobs: {
  job_id: number;
  job_name: string;
  status: string;
  last_run_time?: string;
}[] = [];
let nextJob = 1;
/** Holds every queued job until released. */
let jobGate: Promise<void> | undefined;
/**
 * How the next jobs end: done, done with nothing saved, failed, or lost to a
 * Bazarr restart. Done when none are left.
 */
let jobEnds: ('completed' | 'empty' | 'failed' | 'lost')[] = [];
/**
 * Whisper subtitles written by finished jobs, newest first, by episode id or
 * "movie".
 */
let whisperWritten: Record<string, unknown[]> = {};

const movieHistory = [
  { action: 5, provider: null, subtitles_path: movie.subtitles[1].path },
  {
    action: 2,
    provider: 'subsource',
    subtitles_path: movie.subtitles[1].path,
  },
];

/** Changes the stand-ins were asked to make. */
let writes: { method: string; path: string; fields: Record<string, string> }[] =
  [];
let plexWrites: {
  path: string;
  query: Record<string, string>;
  token: string;
}[] = [];

let bazarrPort = 0;
let plexPort = 0;
let port = 0;
const servers: Server[] = [];
let actingAs: User;
let admin: User;
let manager: User;
let member: User;

const listen = (handler: http.RequestListener) =>
  new Promise<number>((resolve) => {
    const server = http.createServer(handler).listen(0, () => {
      resolve((server.address() as AddressInfo).port);
    });
    servers.push(server);
  });

const readBody = (req: http.IncomingMessage) =>
  new Promise<string>((resolve) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => resolve(body));
  });

const plexEpisode = (ratingKey: string, partId: number, selected?: number) => ({
  ratingKey,
  Media: [
    {
      Part: [
        {
          id: partId,
          Stream: [
            { id: 1, streamType: 1 },
            { id: 2, streamType: 2, languageCode: 'eng' },
            {
              id: partId + 1,
              streamType: 3,
              languageCode: 'eng',
              language: 'English',
              forced: true,
              displayTitle: 'English (Forced)',
              ...(selected === partId + 1 ? { selected: true } : {}),
            },
            {
              id: partId + 2,
              streamType: 3,
              languageCode: 'eng',
              language: 'English',
              displayTitle: 'English (SRT External)',
              key: `/library/streams/${partId + 2}`,
              ...(selected === partId + 2 ? { selected: true } : {}),
            },
            {
              id: partId + 3,
              streamType: 3,
              languageCode: 'spa',
              language: 'Spanish',
              displayTitle: 'Spanish (SRT External)',
              ...(selected === partId + 3 ? { selected: true } : {}),
            },
          ],
        },
      ],
    },
  ],
});

before(async () => {
  bazarrJobPoll.ms = 10;
  bazarrPort = await listen(async (req, res) => {
    const url = new URL(req.url ?? '', 'http://x');
    const send = (body: unknown, status = 200) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(body));
    };
    if (req.headers['x-api-key'] !== KEY) {
      return send('Unauthorized', 401);
    }
    const p = url.pathname.replace(/^\/api/, '');
    if (req.method === 'GET') {
      if (p === '/system/status') {
        return send({ data: { bazarr_version: '1.6.3-beta.5' } });
      }
      if (p === '/system/languages/profiles') {
        return send([
          {
            profileId: 2,
            name: 'English',
            items: [{ id: 1, language: 'en', hi: 'False', forced: 'False' }],
          },
        ]);
      }
      if (p === '/movies') {
        const id = Number(url.searchParams.get('radarrid[]'));
        return send({ data: id === RADARR_ID ? [movieNow] : [], total: 1 });
      }
      if (p === '/series') {
        const id = Number(url.searchParams.get('seriesid[]'));
        return send({
          data:
            id === SONARR_ID
              ? [
                  {
                    sonarrSeriesId: SONARR_ID,
                    title: 'Lantern Song: Harbour Lights',
                    profileId: 2,
                  },
                ]
              : [],
        });
      }
      if (p === '/episodes') {
        return send({ data: episodes });
      }
      if (p === '/movies/history') {
        return send({
          data: [...(whisperWritten.movie ?? []), ...movieHistory],
          total: 7535,
        });
      }
      if (p === '/system/jobs' && jobsApi) {
        return send({ data: jobs });
      }
      if (p === '/providers') {
        return send({
          data: providersOn.map((name) => ({
            name,
            status: pausedNow[name]?.status ?? 'Good',
            retry: pausedNow[name]?.retry ?? '-',
          })),
        });
      }
      if (p === '/episodes/history') {
        const id = Number(url.searchParams.get('episodeid'));
        return send({
          data: [...(whisperWritten[id] ?? []), ...(historyFor[id] ?? [])],
          total: 122492,
        });
      }
      if (p === '/providers/movies' || p === '/providers/episodes') {
        return send({ data: resultsNow });
      }
    }
    if (req.method === 'POST' || req.method === 'PATCH') {
      const fields = Object.fromEntries(
        new URLSearchParams(await readBody(req))
      );
      writes.push({ method: req.method, path: p, fields });
      // A finished transcription leaves Whisper's subtitle.
      const done = () => {
        if (fields.provider !== 'whisperai') return;
        const key = fields.episodeid ?? 'movie';
        whisperWritten[key] = [
          {
            action: 2,
            provider: 'whisperai',
            subtitles_path: `${key}.en.srt`,
            parsed_timestamp: `10/25/26 16:${String(nextJob).padStart(2, '0')}:00`,
            description: 'English subtitles manually downloaded from whisperai',
          },
          ...(whisperWritten[key] ?? []),
        ];
      };
      if (!jobsApi) {
        if (req.method === 'PATCH' && searchGate) {
          await searchGate;
        }
        done();
        res.statusCode = 204;
        return res.end();
      }
      const job = {
        job_id: nextJob++,
        // Named as Bazarr names them, for the title (and episode).
        job_name:
          p === '/providers/movies'
            ? `Manually downloading Subtitles for ${movie.title}`
            : p === '/providers/episodes'
              ? `Manually downloading Subtitles for Lantern Song: Harbour Lights - S04E${String(
                  Number(fields.episodeid) - 139840
                ).padStart(
                  2,
                  '0'
                )} - Episode ${Number(fields.episodeid) - 139840}`
              : p === '/movies'
                ? `Downloading missing subtitles for ${movie.title}`
                : 'Downloading missing subtitles for Lantern Song: Harbour Lights',
        status: 'pending',
      };
      jobs.push(job);
      res.statusCode = 204;
      res.end();
      void (async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (jobGate) await jobGate;
        job.status = 'running';
        if (req.method === 'PATCH' && searchGate) await searchGate;
        await new Promise((resolve) => setTimeout(resolve, 20));
        const end = jobEnds.shift() ?? 'completed';
        if (end === 'lost') {
          jobs = jobs.filter((j) => j !== job);
          return;
        }
        job.status = end === 'empty' ? 'completed' : end;
        if (end === 'completed') done();
      })();
      return;
    }
    if (req.method === 'DELETE') {
      writes.push({
        method: 'DELETE',
        path: p,
        fields: Object.fromEntries(url.searchParams),
      });
      res.statusCode = 204;
      return res.end();
    }
    // Bazarr serves its web page for anything else.
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><title>Bazarr</title>');
  });

  plexPort = await listen(async (req, res) => {
    const url = new URL(req.url ?? '', 'http://x');
    const token = String(req.headers['x-plex-token'] ?? '');
    res.setHeader('Content-Type', 'application/json');
    if (token !== 'server-token') {
      res.statusCode = 401;
      return res.end('{}');
    }
    if (req.method === 'PUT') {
      plexWrites.push({
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        token,
      });
      return res.end('');
    }
    if (url.pathname === '/library/metadata/121141') {
      return res.end(
        JSON.stringify({
          MediaContainer: { Metadata: [plexEpisode('121141', 500, 502)] },
        })
      );
    }
    if (url.pathname === '/library/metadata/900/allLeaves') {
      return res.end(
        JSON.stringify({
          MediaContainer: {
            Metadata: [
              { ratingKey: '902', parentIndex: 1, index: 2 },
              { ratingKey: '901', parentIndex: 1, index: 1 },
            ],
          },
        })
      );
    }
    const episodeKey = url.pathname.match(/^\/library\/metadata\/(90\d)$/);
    if (episodeKey) {
      if (plexGate) {
        await plexGate;
      }
      const n = Number(episodeKey[1]) - 900;
      return res.end(
        JSON.stringify({
          MediaContainer: {
            Metadata: [
              plexEpisode(episodeKey[1], 600 + n * 10, 600 + n * 10 + 3),
            ],
          },
        })
      );
    }
    res.statusCode = 404;
    res.end('{}');
  });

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
  app.use('/api/v1/subtitles', subtitleRoutes);
  app.use(
    (
      err: { status?: number; message: string },
      _req: express.Request,
      res: express.Response,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _next: express.NextFunction
    ) => res.status(err.status ?? 500).json({ message: err.message })
  );
  port = await listen(app);

  // plex.tv lists the servers someone can use, each with its own token.
  Object.defineProperty(PlexTvAPI.prototype, 'getDevices', {
    configurable: true,
    value: async () => [
      { clientIdentifier: 'other', accessToken: 'wrong' },
      { clientIdentifier: 'machine-1', accessToken: 'server-token' },
    ],
  });
});

after(() => servers.forEach((server) => server.close()));

beforeEach(async () => {
  writes = [];
  plexWrites = [];
  movieNow = movie;
  resultsNow = searchResults;
  providersOn = ['opensubtitlescom', 'whisperai'];
  pausedNow = {};
  searchGate = undefined;
  plexGate = undefined;
  jobsApi = true;
  jobs = [];
  jobGate = undefined;
  jobEnds = [];
  whisperWritten = {};
  forgetWhisper();
  forgetOffered();
  const settings = getSettings();
  settings.bazarr = {
    hostname: '127.0.0.1',
    port: bazarrPort,
    useSsl: false,
    urlBase: '',
    apiKey: KEY,
  };
  settings.main.disabledFeatures = [];
  settings.main.mediaServerType = MediaServerType.PLEX;
  // Bazarr tracks the main servers; the second ones number titles
  // independently, so the same ids are other titles there.
  settings.radarr = [
    { id: 0, name: 'Radarr', is4k: false, isDefault: true },
    { id: 1, name: 'Radarr Anime', is4k: false, isDefault: false },
  ] as RadarrSettings[];
  settings.sonarr = [
    { id: 0, name: 'Sonarr', is4k: false, isDefault: true },
    { id: 1, name: 'Sonarr Anime', is4k: false, isDefault: false },
  ] as SonarrSettings[];
  settings.plex = {
    ...settings.plex,
    machineId: 'machine-1',
    ip: '127.0.0.1',
    port: plexPort,
    useSsl: false,
  };

  const users = getRepository(User);
  admin = await users.save(
    new User({
      email: 'subs-admin@test.local',
      permissions: Permission.ADMIN,
      avatar: '',
    })
  );
  manager = await users.save(
    new User({
      email: 'subs-manager@test.local',
      permissions: Permission.MANAGE_REQUESTS,
      avatar: '',
    })
  );
  member = await users.save(
    new User({
      email: 'subs-member@test.local',
      permissions: Permission.REQUEST,
      avatar: '',
      plexToken: 'member-plex-tv-token',
    })
  );
  actingAs = member;

  await getRepository(Media).save([
    new Media({
      tmdbId: 471906,
      mediaType: MediaType.MOVIE,
      status: MediaStatus.AVAILABLE,
      serviceId: 0,
      externalServiceId: RADARR_ID,
      ratingKey: '121141',
    }),
    new Media({
      tmdbId: 318472,
      mediaType: MediaType.TV,
      status: MediaStatus.AVAILABLE,
      serviceId: 0,
      externalServiceId: SONARR_ID,
      ratingKey: '900',
    }),
    // On the second servers, under ids the main ones use for other titles.
    new Media({
      tmdbId: 990001,
      mediaType: MediaType.MOVIE,
      status: MediaStatus.AVAILABLE,
      serviceId: 1,
      externalServiceId: RADARR_ID,
    }),
    new Media({
      tmdbId: 990002,
      mediaType: MediaType.TV,
      status: MediaStatus.AVAILABLE,
      serviceId: 1,
      externalServiceId: SONARR_ID,
    }),
  ]);
});

const call = <T = Record<string, unknown>>(
  method: string,
  route: string,
  body?: unknown
) =>
  new Promise<{ status: number; body: T }>((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : undefined;
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: `/api/v1/subtitles${route}`,
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            body: data ? JSON.parse(data) : ({} as T),
          })
        );
      }
    );
    req.on('error', reject);
    if (payload) {
      req.write(payload);
    }
    req.end();
  });

const waitFor = async (check: () => boolean) => {
  // Up to 10 s: a busy CI runner can take longer than a laptop.
  const until = Date.now() + 10_000;
  while (!check() && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(check(), 'it happened');
};

describe('reading a title’s subtitles', () => {
  it('lists a movie’s subtitles, without the folders on the server', async () => {
    const { status, body } = await call<MovieSubtitles>('GET', '/movie/471906');
    assert.equal(status, 200);
    assert.deepEqual([body.profile, body.wanted], ['English', ['en']]);
    assert.deepEqual(
      body.tracks.map((t) => [t.id, t.kind, t.fileName, t.ai]),
      [
        [102498, 'embedded', undefined, false],
        [103755, 'file', '10 Juniper Lane (2016) Bluray-1080p.eng.srt', false],
      ]
    );
    assert.ok(!JSON.stringify(body).includes('/movies/'));
    assert.deepEqual(
      [body.tracks[1].origin, body.tracks[1].provider],
      ['downloaded', 'subsource'],
      'downloaded by hand, then synced'
    );
    assert.equal(body.tracks[0].origin, undefined, 'inside the video');
  });

  it('marks the episodes whose subtitle Whisper made, by its latest download', async () => {
    const { status, body } = await call<SeriesSubtitles>('GET', '/tv/318472');
    assert.equal(status, 200);
    const byNumber = new Map(body.episodes.map((e) => [e.episodeNumber, e]));
    assert.equal(byNumber.get(18)?.tracks[0].ai, true, 'synced afterwards');
    assert.equal(byNumber.get(18)?.tracks[0].origin, 'transcribed');
    assert.equal(byNumber.get(19)?.tracks[0].ai, false, 'replaced since');
    assert.deepEqual(
      [
        byNumber.get(19)?.tracks[0].origin,
        byNumber.get(19)?.tracks[0].provider,
      ],
      ['downloaded', 'opensubtitlescom']
    );
    assert.equal(byNumber.get(10)?.tracks[0].kind, 'embedded');
    assert.equal(byNumber.get(11)?.missing[0].language, 'en');
  });

  it('is not found when Bazarr is not set up, or the switch is off', async () => {
    getSettings().bazarr = { ...getSettings().bazarr, apiKey: '' };
    assert.equal((await call('GET', '/movie/471906')).status, 404);
    getSettings().bazarr = { ...getSettings().bazarr, apiKey: KEY };
    getSettings().main.disabledFeatures = ['subtitles'];
    assert.equal((await call('GET', '/movie/471906')).status, 404);
  });

  it('leaves alone a title on a Radarr or Sonarr Bazarr does not follow', async () => {
    actingAs = admin;
    for (const route of [
      'GET /movie/990001',
      'GET /tv/990002',
      'GET /movie/990001/search',
      'DELETE /movie/990001/subtitle/103755',
      'POST /movie/990001/transcription',
      'POST /tv/990002/search-missing',
    ]) {
      const [method, url] = route.split(' ');
      const { status, body } = await call<{ code?: string }>(method, url);
      assert.deepEqual([status, body.code], [404, 'notInBazarr'], route);
    }
    assert.deepEqual(writes, [], 'nothing was asked of Bazarr');
    assert.equal(transcriber.status('movie:990001').queued, 0);
    assert.equal(transcriber.status('movie:990001').running, false);
  });

  it('gives a music artist no Bazarr id, even under a Sonarr id', () => {
    const on = { serviceId: 0, externalServiceId: SONARR_ID };
    assert.equal(bazarrIdOf({ ...on, mediaType: MediaType.TV }), SONARR_ID);
    assert.equal(bazarrIdOf({ ...on, mediaType: MediaType.MUSIC }), undefined);
  });

  it('says so for a title Radarr does not have', async () => {
    const { status, body } = await call('GET', '/movie/1');
    assert.deepEqual(
      [status, body.message, body.code],
      [404, 'This movie is not in Radarr.', 'notInArr']
    );
  });
});

describe('searching, downloading and deleting', () => {
  it('leaves searching to people who manage requests', async () => {
    assert.equal((await call('GET', '/movie/471906/search')).status, 403);
    actingAs = manager;
    const { status, body: answer } = await call<SubtitleSearchResponse>(
      'GET',
      '/movie/471906/search'
    );
    const body = answer.results;
    assert.equal(status, 200);
    assert.equal(answer.noneFound, undefined);
    assert.deepEqual(body[0].matched, [
      'title',
      'year',
      'source',
      'resolution',
    ]);
    assert.deepEqual(body[0].missed, [
      'release_group',
      'video_codec',
      'audio_codec',
    ]);
    assert.deepEqual([body[1].ai, body[1].score], [true, 33]);
  });

  it('downloads the chosen result for an episode, by Sonarr’s ids', async () => {
    actingAs = manager;
    await call('GET', '/tv/318472/season/4/episode/11/search');
    const { status } = await call(
      'POST',
      '/tv/318472/season/4/episode/11/download',
      {
        provider: 'opensubtitlescom',
        subtitle: 'f5039fa8',
        hi: false,
        forced: false,
        originalFormat: false,
      }
    );
    assert.equal(status, 204);
    assert.deepEqual(writes, [
      {
        method: 'POST',
        path: '/providers/episodes',
        fields: {
          seriesid: String(SONARR_ID),
          episodeid: '139851',
          hi: 'False',
          forced: 'False',
          original_format: 'False',
          provider: 'opensubtitlescom',
          subtitle: 'f5039fa8',
        },
      },
    ]);
  });

  it('says so when Bazarr does not answer about an episode', async () => {
    getSettings().bazarr = { ...getSettings().bazarr, port: 1 };
    const episodePath = '/tv/318472/season/4/episode/18';
    for (const [who, method, url, sent] of [
      [manager, 'GET', `${episodePath}/search`],
      [
        manager,
        'POST',
        `${episodePath}/download`,
        { provider: 'opensubtitlescom', subtitle: 'f5039fa8' },
      ],
      [admin, 'DELETE', `${episodePath}/subtitle/918`],
    ] as const) {
      actingAs = who;
      const { status, body } = await call(method, url, sent);
      assert.deepEqual([status, body.code], [502, 'bazarrFailed'], method);
    }
  });

  it('downloads only a result Bazarr offered for that title', async () => {
    // Bazarr unpickles what it's sent back: a forged one runs as code.
    actingAs = manager;
    const choice = {
      provider: 'opensubtitlescom',
      subtitle: 'f5039fa8',
    };
    const before = await call('POST', '/movie/471906/download', choice);
    assert.equal(before.status, 400, 'not searched for yet');
    await call('GET', '/tv/318472/season/4/episode/11/search');
    assert.equal(
      (await call('POST', '/movie/471906/download', choice)).status,
      400,
      'offered for another title'
    );
    assert.equal(
      (await call('POST', '/tv/318472/season/4/episode/10/download', choice))
        .status,
      400,
      'offered for another episode'
    );
    await call('GET', '/movie/471906/search');
    for (const forged of [
      { ...choice, subtitle: 'Y29zCnN5c3RlbQ==' },
      { ...choice, provider: 'subsource' },
    ]) {
      assert.equal(
        (await call('POST', '/movie/471906/download', forged)).status,
        400
      );
    }
    assert.deepEqual(writes, [], 'nothing was sent to Bazarr');
    assert.equal(
      (await call('POST', '/movie/471906/download', choice)).status,
      204
    );
    assert.equal(writes.length, 1);
  });

  it('says so when Bazarr’s download job fails', async () => {
    actingAs = manager;
    jobEnds = ['failed'];
    await call('GET', '/movie/471906/search');
    const res = await call('POST', '/movie/471906/download', {
      provider: 'opensubtitlescom',
      subtitle: 'f5039fa8',
    });
    assert.equal(res.status, 502);
    assert.equal(res.body.code, 'bazarrFailed');
  });

  it('sends a Whisper result to transcription, not to a plain download', async () => {
    actingAs = manager;
    const res = await call('POST', '/movie/471906/download', {
      provider: 'whisperai',
      subtitle: 'f5039fa8',
    });
    assert.equal(res.status, 400);
    assert.equal(
      writes.filter((w) => w.path === '/providers/movies').length,
      0,
      'nothing asked of Bazarr'
    );
  });

  it('deletes only files, and only for admins', async () => {
    actingAs = manager;
    assert.equal(
      (await call('DELETE', '/movie/471906/subtitle/103755')).status,
      403
    );
    actingAs = admin;
    assert.equal(
      (await call('DELETE', '/movie/471906/subtitle/102498')).status,
      404,
      'a track inside the video'
    );
    assert.equal(
      (await call('DELETE', '/movie/471906/subtitle/103755')).status,
      204
    );
    assert.deepEqual(writes[0], {
      method: 'DELETE',
      path: '/movies/subtitles',
      fields: {
        radarrid: String(RADARR_ID),
        language: 'en',
        forced: 'False',
        hi: 'False',
        path: movie.subtitles[1].path ?? '',
      },
    });
  });

  it('starts Bazarr’s own search, then transcribes what it could not find', async () => {
    actingAs = manager;
    let release: () => void = () => undefined;
    searchGate = new Promise<void>((resolve) => (release = resolve));
    const started = await call<
      TranscriptionStatus & { transcribeAfter: boolean }
    >('POST', '/tv/318472/search-missing');
    assert.equal(started.status, 202);
    assert.deepEqual(
      [started.body.searching, started.body.transcribeAfter],
      [true, true]
    );
    await waitFor(() => writes.length === 1);
    assert.deepEqual(writes[0], {
      method: 'PATCH',
      path: '/series',
      fields: { seriesid: String(SONARR_ID), action: 'search-missing' },
    });
    const during = await call<TranscriptionStatus>(
      'GET',
      '/tv/318472/transcription'
    );
    assert.equal(during.body.searching, true, 'followed while it searches');

    release();
    // Episode 11 still lacks English: Whisper's, from a fresh search.
    await waitFor(() => writes.length === 2);
    assert.deepEqual(
      [writes[1].path, writes[1].fields.episodeid, writes[1].fields.provider],
      ['/providers/episodes', '139851', 'whisperai']
    );
    await waitFor(() => !transcriber.status('tv:318472').running);
    const after = transcriber.status('tv:318472');
    assert.deepEqual(
      [after.searching, after.queued, after.auto],
      [false, 0, 0]
    );
  });

  it('says where the search is in Bazarr’s queue while it waits and runs', async () => {
    actingAs = manager;
    const longAgo = new Date(Date.now() - 3 * 60 * 60_000).toISOString();
    // Two jobs for other titles have kept Bazarr busy for hours.
    jobs = [901, 902].map((job_id) => ({
      job_id,
      job_name: `Manually downloading Subtitles for Other Show - S01E0${job_id - 900} - One`,
      status: 'running',
      last_run_time: longAgo,
    }));
    let start: () => void = () => undefined;
    jobGate = new Promise<void>((resolve) => (start = resolve));
    let finish: () => void = () => undefined;
    searchGate = new Promise<void>((resolve) => (finish = resolve));
    await call('POST', '/tv/318472/search-missing');

    await waitFor(() => !!transcriber.status('tv:318472').searchJob);
    const waiting = await call<TranscriptionStatus>(
      'GET',
      '/tv/318472/transcription'
    );
    assert.equal(waiting.status, 200, JSON.stringify(waiting.body));
    const { since, ...queued } = waiting.body.searchJob ?? {};
    assert.deepEqual(queued, {
      state: 'waiting',
      ahead: 2,
      running: 2,
      busySince: longAgo,
    });
    assert.ok(
      Date.now() - Date.parse(since ?? '') < 60_000,
      'waiting since now'
    );

    start();
    await waitFor(
      () => transcriber.status('tv:318472').searchJob?.state === 'running'
    );
    finish();
    await waitFor(() => !transcriber.status('tv:318472').searching);
    assert.equal(transcriber.status('tv:318472').searchJob, undefined);
    // What it transcribes after the search must not reach the next test.
    await waitFor(() => !transcriber.status('tv:318472').running);
  });

  it('transcribes nothing after a search Bazarr did not finish', async () => {
    actingAs = manager;
    jobEnds = ['failed'];
    await call('POST', '/tv/318472/search-missing');
    await waitFor(() => writes.length === 1);
    await waitFor(() => !transcriber.status('tv:318472').searching);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(
      writes.map((w) => w.path),
      ['/series'],
      'what it would have found is not known'
    );
  });

  it('transcribes nothing after a search when Bazarr has no Whisper', async () => {
    actingAs = manager;
    providersOn = ['opensubtitlescom'];
    const started = await call<{ transcribeAfter: boolean }>(
      'POST',
      '/tv/318472/search-missing'
    );
    assert.equal(started.body.transcribeAfter, false);
    await waitFor(() => !transcriber.status('tv:318472').searching);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(
      writes.map((w) => w.path),
      ['/series']
    );
  });
});

describe('a search that finds nothing', () => {
  const noEnglish = {
    ...movie,
    subtitles: [movie.subtitles[0]],
    missing_subtitles: [
      { name: 'English', code2: 'en', code3: 'eng', forced: false, hi: false },
    ],
  };

  it('transcribes the missing subtitle with the Whisper result it offered', async () => {
    actingAs = manager;
    movieNow = noEnglish;
    resultsNow = [searchResults[1]];
    const { status, body } = await call<SubtitleSearchResponse>(
      'GET',
      '/movie/471906/search?transcribeIfNone=true'
    );
    assert.equal(status, 200);
    assert.equal(body.noneFound, 'started');
    assert.deepEqual(
      body.results.map((r) => r.provider),
      ['whisperai']
    );
    await waitFor(() => writes.length === 1);
    assert.deepEqual(writes[0], {
      method: 'POST',
      path: '/providers/movies',
      fields: {
        radarrid: String(RADARR_ID),
        hi: 'False',
        forced: 'False',
        original_format: 'False',
        provider: 'whisperai',
        subtitle: '869461e4',
      },
    });
    await waitFor(() => !transcriber.status('movie:471906').running);
  });

  it('only when asked to', async () => {
    actingAs = manager;
    movieNow = noEnglish;
    resultsNow = [searchResults[1]];
    const { body } = await call<SubtitleSearchResponse>(
      'GET',
      '/movie/471906/search'
    );
    assert.equal(body.noneFound, undefined);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(writes, []);
  });

  it('never replaces a subtitle already there', async () => {
    actingAs = manager;
    resultsNow = [searchResults[1]];
    const { body } = await call<SubtitleSearchResponse>(
      'GET',
      '/movie/471906/search?transcribeIfNone=true'
    );
    assert.equal(body.noneFound, 'notMissing');
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(writes, []);
  });

  it('leaves it to the person when a provider has the missing language', async () => {
    actingAs = manager;
    movieNow = noEnglish;
    const { body } = await call<SubtitleSearchResponse>(
      'GET',
      '/movie/471906/search?transcribeIfNone=true'
    );
    assert.equal(body.noneFound, undefined);
    assert.deepEqual(writes, []);
  });

  it('says so when there is no Whisper to transcribe with', async () => {
    actingAs = manager;
    movieNow = noEnglish;
    resultsNow = [];
    const { body } = await call<SubtitleSearchResponse>(
      'GET',
      '/movie/471906/search?transcribeIfNone=true'
    );
    assert.deepEqual([body.noneFound, body.results], ['unavailable', []]);
  });

  it('does the same for an episode', async () => {
    actingAs = manager;
    resultsNow = [searchResults[1]];
    const missing = await call<SubtitleSearchResponse>(
      'GET',
      '/tv/318472/season/4/episode/11/search?transcribeIfNone=true'
    );
    assert.equal(missing.body.noneFound, 'started');
    await waitFor(() => writes.length === 1);
    assert.deepEqual(
      [writes[0].path, writes[0].fields.episodeid, writes[0].fields.subtitle],
      ['/providers/episodes', '139851', '869461e4']
    );
    await waitFor(() => !transcriber.status('tv:318472').running);
    const covered = await call<SubtitleSearchResponse>(
      'GET',
      '/tv/318472/season/4/episode/19/search?transcribeIfNone=true'
    );
    assert.equal(covered.body.noneFound, 'notMissing');
  });

  it('skips a transcription whose gap was filled while it waited', async () => {
    // Queued while English was missing; by its turn Bazarr has found one.
    queueMovieTranscription('movie:471906', RADARR_ID, {
      auto: true,
      known: searchResults[1],
    });
    await waitFor(() => !transcriber.isQueued(`movie:${RADARR_ID}`));
    assert.deepEqual(writes, []);
    const { done, failed } = transcriber.status('movie:471906');
    assert.deepEqual([done, failed], [1, 0], 'skipped, not failed');
  });
});

describe('transcribing', () => {
  it('transcribes the episodes asked for, leaving out ones already done', async () => {
    actingAs = manager;
    const { status, body } = await call<
      TranscriptionStatus & { added: number }
    >('POST', '/tv/318472/transcription', { scope: 'notTranscribed' });
    assert.equal(status, 202);
    // 10, 11 and 19; 18 already has Whisper's.
    assert.equal(body.added, 3);
    await waitFor(
      () => writes.filter((w) => w.path === '/providers/episodes').length === 3
    );
    assert.deepEqual(
      writes.map((w) => [w.fields.episodeid, w.fields.provider]),
      [
        ['139850', 'whisperai'],
        ['139851', 'whisperai'],
        ['139859', 'whisperai'],
      ]
    );
    // Done once Bazarr's job for the last one is.
    await waitFor(() => !transcriber.status('tv:318472').running);
    const after = await call<TranscriptionStatus>(
      'GET',
      '/tv/318472/transcription'
    );
    assert.deepEqual(
      [
        after.body.queued,
        after.body.running,
        after.body.done,
        after.body.failed,
      ],
      [0, false, 3, 0]
    );
  });

  it('asks for one only once Bazarr has finished the one before', async () => {
    actingAs = manager;
    let release: () => void = () => undefined;
    jobGate = new Promise<void>((resolve) => (release = resolve));
    await call('POST', '/tv/318472/transcription', {
      scope: 'season',
      seasonNumber: 4,
    });
    await waitFor(() => writes.length === 1);
    // Queued in Bazarr behind other jobs: the status says so.
    await waitFor(() => !!transcriber.status('tv:318472').waitingInBazarr);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(writes.length, 1, 'the next waits its turn');
    assert.deepEqual(transcriber.status('tv:318472').current, {
      seasonNumber: 4,
      episodeNumber: 10,
    });

    release();
    await waitFor(() => !transcriber.status('tv:318472').running);
    assert.equal(writes.length, 3);
    const { done, failed, waitingInBazarr } = transcriber.status('tv:318472');
    assert.deepEqual([done, failed, waitingInBazarr], [3, 0, undefined]);
  });

  it('asks again for one Bazarr lost by restarting', async () => {
    actingAs = manager;
    jobEnds = ['lost'];
    await call('POST', '/movie/471906/transcription');
    await waitFor(() => !transcriber.status('movie:471906').running);
    // Searched again: the previous result was from before Bazarr restarted.
    assert.deepEqual(
      writes.map((w) => [w.path, w.fields.provider]),
      [
        ['/providers/movies', 'whisperai'],
        ['/providers/movies', 'whisperai'],
      ]
    );
    const { done, failed } = transcriber.status('movie:471906');
    assert.deepEqual([done, failed], [1, 0]);
  });

  it('fails, saying so, when Bazarr finishes without a subtitle', async () => {
    actingAs = manager;
    jobEnds = ['empty'];
    await call('POST', '/movie/471906/transcription');
    await waitFor(() => !transcriber.status('movie:471906').running);
    const status = transcriber.status('movie:471906');
    assert.deepEqual(
      [status.done, status.failed, status.error],
      [0, 1, { code: 'noSubtitleSaved' }]
    );
  });

  it('says Whisper was paused when that is why Bazarr saved nothing', async () => {
    actingAs = manager;
    jobEnds = ['failed'];
    await call('POST', '/movie/471906/transcription');
    await waitFor(() => writes.length === 1);
    pausedNow = { whisperai: { status: 'ReadTimeout', retry: 'in an hour' } };
    await waitFor(() => !transcriber.status('movie:471906').running);
    assert.deepEqual(transcriber.status('movie:471906').error, {
      code: 'whisperPaused',
      error: 'ReadTimeout',
      retry: 'in an hour',
    });
  });

  it('still works with a Bazarr that answers only once it is done', async () => {
    actingAs = manager;
    jobsApi = false;
    await call('POST', '/movie/471906/transcription');
    await waitFor(() => !transcriber.status('movie:471906').running);
    const { done, failed } = transcriber.status('movie:471906');
    assert.deepEqual([done, failed], [1, 0]);
  });

  it('wants a season for a season', async () => {
    actingAs = manager;
    assert.equal(
      (await call('POST', '/tv/318472/transcription', { scope: 'season' }))
        .status,
      400
    );
  });

  it('is for people who manage requests', async () => {
    assert.equal(
      (await call('POST', '/movie/471906/transcription')).status,
      403
    );
  });

  it('says why it cannot start while Bazarr has Whisper paused', async () => {
    actingAs = manager;
    pausedNow = {
      whisperai: { status: 'ReadTimeout', retry: 'in 41 minutes' },
    };
    const movie = await call<{
      message: string;
      code?: string;
      error?: string;
      retry?: string;
    }>('POST', '/movie/471906/transcription');
    assert.equal(movie.status, 409);
    assert.equal(
      movie.body.message,
      'Bazarr paused WhisperAI after an error (ReadTimeout); it tries again in 41 minutes. Whisper may be busy with another job.'
    );
    assert.deepEqual(
      [movie.body.code, movie.body.error, movie.body.retry],
      ['whisperPaused', 'ReadTimeout', 'in 41 minutes'],
      'for the page to say in the viewer’s language'
    );
    const series = await call('POST', '/tv/318472/transcription', {
      scope: 'notTranscribed',
    });
    assert.equal(series.status, 409);
    assert.deepEqual(writes, [], 'nothing was asked of Bazarr');
  });

  it('keeps why one did not finish, for the title page', async () => {
    actingAs = manager;
    resultsNow = [];
    const started = await call('POST', '/movie/471906/transcription');
    assert.equal(started.status, 202);
    // Paused between the click and the search: the search offers nothing.
    pausedNow = {
      whisperai: { status: 'ReadTimeout', retry: 'in 41 minutes' },
    };
    await waitFor(() => !transcriber.status('movie:471906').running);
    const status = transcriber.status('movie:471906');
    assert.equal(status.failed, 1);
    assert.deepEqual(status.error, {
      code: 'whisperPaused',
      error: 'ReadTimeout',
      retry: 'in 41 minutes',
    });
  });

  it('tells anyone who looks only that Bazarr failed, not how', async () => {
    const queue = new Transcriber();
    queue.enqueue([
      {
        key: 'movie:1',
        owner: 'movie:1',
        run: async () => {
          throw new Error('connect ECONNREFUSED 10.0.0.5:6767');
        },
      },
    ]);
    await waitFor(() => queue.status('movie:1').failed === 1);
    assert.deepEqual(queue.status('movie:1').error, { code: 'bazarrFailed' });
  });
});

describe('the subtitle your own Plex player starts with', () => {
  it('reads and sets it for a movie with your own server token', async () => {
    const read = await call<{
      available: boolean;
      selected: number;
      options: { id: number }[];
    }>('GET', '/movie/471906/plex-default');
    assert.equal(read.status, 200);
    assert.deepEqual(
      [
        read.body.available,
        read.body.selected,
        read.body.options.map((o) => o.id),
      ],
      [true, 502, [501, 502, 503]]
    );
    assert.equal(
      (await call('PUT', '/movie/471906/plex-default', { streamId: 503 }))
        .status,
      204
    );
    assert.deepEqual(plexWrites, [
      {
        path: '/library/parts/500',
        query: { subtitleStreamID: '503', allParts: '1' },
        token: 'server-token',
      },
    ]);
    assert.equal(
      (await call('PUT', '/movie/471906/plex-default', { streamId: 999 }))
        .status,
      409,
      'not one of its subtitles'
    );
  });

  it('sets a series by language on every episode, plain over forced', async () => {
    const read = await call<{
      selected: string;
      languages: { code: string }[];
    }>('GET', '/tv/318472/plex-default');
    assert.deepEqual(
      [read.body.selected, read.body.languages.map((l) => l.code)],
      ['spa', ['eng', 'spa']]
    );
    assert.equal(
      (await call('PUT', '/tv/318472/plex-default', { language: 'eng' }))
        .status,
      202
    );
    await waitFor(() => plexWrites.length === 2);
    assert.deepEqual(
      plexWrites.map((w) => [w.path, w.query.subtitleStreamID]).sort(),
      [
        ['/library/parts/610', '612'],
        ['/library/parts/620', '622'],
      ]
    );
  });

  it('lets a newer choice for a series win over one still being set', async () => {
    let release: () => void = () => undefined;
    plexGate = new Promise<void>((resolve) => (release = resolve));
    for (const language of ['eng', 'spa']) {
      assert.equal(
        (await call('PUT', '/tv/318472/plex-default', { language })).status,
        202
      );
    }
    release();
    await waitFor(() => plexWrites.length >= 2);
    // Long enough for a running pass to have written too.
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.deepEqual(
      plexWrites.map((w) => [w.path, w.query.subtitleStreamID]).sort(),
      [
        ['/library/parts/610', '613'],
        ['/library/parts/620', '623'],
      ],
      'only Spanish, the later choice'
    );
  });

  it('is unavailable to someone without a Plex sign-in', async () => {
    actingAs = admin;
    const { body } = await call<{ available: boolean }>(
      'GET',
      '/movie/471906/plex-default'
    );
    assert.equal(body.available, false);
  });

  it('limits how often one person sets a series, as each goes through every episode', async () => {
    // A series not in Plex: refused after the limit counts it, with no episodes
    // processed. Past the limit the response is plain text.
    const choose = () =>
      new Promise<number>((resolve, reject) => {
        const payload = JSON.stringify({ language: 'eng' });
        http
          .request(
            {
              host: '127.0.0.1',
              port,
              path: '/api/v1/subtitles/tv/990002/plex-default',
              method: 'PUT',
              headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
              },
            },
            (res) => {
              res.resume();
              res.on('end', () => resolve(res.statusCode ?? 0));
            }
          )
          .on('error', reject)
          .end(payload);
      });
    const statuses: number[] = [];
    for (let i = 0; i < 25; i++) statuses.push(await choose());
    assert.equal(statuses[0], 404);
    assert.equal(statuses[24], 429);
    actingAs = manager;
    assert.equal(await choose(), 404, 'counted for each person on their own');
  });

  it('never sends the token it kept for one Plex server to another', async () => {
    const read = () => call('GET', '/movie/471906/plex-default');
    assert.equal((await read()).status, 200);
    // Seerr moved to the other server plex.tv lists: its own token, which the
    // stand-in (the old server's address) rejects.
    getSettings().plex.machineId = 'other';
    assert.equal((await read()).status, 502);
  });

  it('stops using the token it kept once their Plex sign-in is gone', async () => {
    const read = async () =>
      (await call<{ available: boolean }>('GET', '/movie/471906/plex-default'))
        .body.available;
    assert.equal(await read(), true);
    await getRepository(User).update(member.id, { plexToken: null });
    assert.equal(await read(), false);
  });
});

describe('a job’s place in Bazarr’s queue', () => {
  it('gives Bazarr’s own count for a job that keeps one', () => {
    const job = {
      job_id: 7,
      job_name: 'Downloading missing subtitles for Show',
      status: 'running',
      is_progress: true,
      progress_value: 12,
      progress_max: 40,
    };
    assert.deepEqual(jobLive(job, [job], 0), {
      state: 'running',
      since: new Date(0).toISOString(),
      progress: { value: 12, max: 40 },
    });
    assert.equal(
      jobLive({ ...job, progress_max: 0 }, [job], 0).progress,
      undefined,
      'no count kept'
    );
  });
});

describe('the pieces', () => {
  it('lets the newest download decide where a subtitle came from', () => {
    const paths = transcribedPaths([
      { action: 5, provider: null, subtitles_path: '/a.srt' },
      { action: 1, provider: 'whisperai', subtitles_path: '/a.srt' },
      { action: 0, provider: null, subtitles_path: '/b.srt' },
      { action: 1, provider: 'whisperai', subtitles_path: '/b.srt' },
      { action: 3, provider: 'whisperai', subtitles_path: '/c.srt' },
    ]);
    assert.deepEqual([...paths].sort(), ['/a.srt', '/c.srt']);
  });

  it('tells where each file came from', () => {
    const origins = originsOf([
      { action: 4, provider: null, subtitles_path: '/up.srt' },
      { action: 6, provider: null, subtitles_path: '/tr.srt' },
      { action: 5, provider: null, subtitles_path: '/dl.srt' },
      { action: 3, provider: 'subsource', subtitles_path: '/dl.srt' },
      { action: 0, provider: null, subtitles_path: '/gone.srt' },
      { action: 1, provider: 'subsource', subtitles_path: '/gone.srt' },
    ]);
    assert.deepEqual(Object.fromEntries(origins), {
      '/up.srt': { origin: 'uploaded' },
      '/tr.srt': { origin: 'translated' },
      '/dl.srt': { origin: 'downloaded', provider: 'subsource' },
    });
  });

  it('only counts a gap a transcription can fill without replacing anything', () => {
    const sub = (code2: string, extra: object = {}) => ({
      name: code2,
      code2,
      path: `/${code2}.srt`,
      forced: false,
      hi: false,
      ...extra,
    });
    const miss = (code2: string, extra: object = {}) => ({
      name: code2,
      code2,
      forced: false,
      hi: false,
      ...extra,
    });
    assert.deepEqual(
      gapsOf({
        subtitles: [
          sub('en'),
          sub('fr', { forced: true }),
          sub('de', { path: null }),
        ],
        missing_subtitles: [
          miss('en', { hi: true }),
          miss('es', { forced: true }),
          miss('fr'),
          miss('de'),
        ],
      }),
      ['fr', 'de']
    );
    assert.deepEqual(gapsOf(undefined), []);
  });

  it('picks the episodes each choice covers', () => {
    const ep = (s: number, e: number, ai = false, missing = false) =>
      ({
        seasonNumber: s,
        episodeNumber: e,
        title: '',
        tracks: ai ? [{ ai: true }] : [],
        missing: missing ? [{}] : [],
      }) as unknown as EpisodeSubtitles;
    const all = [
      ep(1, 1),
      ep(1, 2, true),
      ep(2, 1, false, true),
      ep(2, 2, true, true),
    ];
    const numbers = (list: EpisodeSubtitles[]) =>
      list.map((e) => `${e.seasonNumber}x${e.episodeNumber}`);
    assert.deepEqual(numbers(episodesToTranscribe(all, 'missing')), ['2x1']);
    assert.deepEqual(numbers(episodesToTranscribe(all, 'season', 1)), ['1x1']);
    assert.deepEqual(numbers(episodesToTranscribe(all, 'notTranscribed')), [
      '1x1',
      '2x1',
    ]);
    assert.deepEqual(numbers(episodesToTranscribe(all, 'episode', 1, 2)), []);
  });

  it('runs transcriptions one at a time, each once', async () => {
    const queue = new Transcriber();
    const order: string[] = [];
    let release: () => void = () => undefined;
    const first = new Promise<void>((resolve) => (release = resolve));
    const task = (key: string, wait?: Promise<void>) => ({
      key,
      owner: 'tv:1',
      run: async () => {
        order.push(`start ${key}`);
        await wait;
        order.push(`end ${key}`);
      },
    });
    assert.equal(queue.enqueue([task('a', first), task('b')]), 2);
    assert.equal(queue.enqueue([task('a'), task('b')]), 0, 'already asked');
    assert.deepEqual(queue.status('tv:1'), {
      queued: 1,
      running: true,
      done: 0,
      failed: 0,
      searching: false,
      auto: 0,
    });
    release();
    await waitFor(() => order.length === 4);
    assert.deepEqual(order, ['start a', 'end a', 'start b', 'end b']);
  });

  it('starts a series in the plainest subtitle of the language', () => {
    const streams = [
      { id: 1, streamType: 3, languageCode: 'eng', forced: '1' },
      { id: 2, streamType: 3, languageCode: 'eng', hearingImpaired: true },
      { id: 3, streamType: 3, languageCode: 'eng' },
    ];
    assert.equal(pickStream(streams, 'eng')?.id, 3);
    assert.equal(pickStream(streams.slice(0, 2), 'eng')?.id, 2);
    assert.equal(pickStream(streams, 'spa'), undefined);
  });
});
