import assert from 'node:assert/strict';
import { afterEach, before, beforeEach, describe, it, mock } from 'node:test';

import type { RadarrMovieOptions } from '@server/api/servarr/radarr';
import RadarrAPI from '@server/api/servarr/radarr';
import TheMovieDb from '@server/api/themoviedb';
import type {
  TmdbMovieDetails,
  TmdbTvDetails,
} from '@server/api/themoviedb/interfaces';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { MediaServerType } from '@server/constants/server';
import dataSource, { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import MediaLibraryItem from '@server/entity/MediaLibraryItem';
import { MediaRequest } from '@server/entity/MediaRequest';
import OverrideRule from '@server/entity/OverrideRule';
import Season from '@server/entity/Season';
import SeasonRequest from '@server/entity/SeasonRequest';
import { User } from '@server/entity/User';
import { UserSettings } from '@server/entity/UserSettings';
import cacheManager from '@server/lib/cache';
import libraryAccess from '@server/lib/libraryAccess';
import { claimDelivery, hasDelivery } from '@server/lib/notificationDelivery';
import { Notification } from '@server/lib/notifications';
import { Permission } from '@server/lib/permissions';
import type { RadarrSettings, SonarrSettings } from '@server/lib/settings';
import { getSettings, jellyfinDefaults } from '@server/lib/settings';
import { checkUser } from '@server/middleware/auth';
import { MediaRequestSubscriber } from '@server/subscriber/MediaRequestSubscriber';
import { setupTestDb } from '@server/test/db';
import type { Express } from 'express';
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import authRoutes from './auth';
import requestRoutes from './request';

const sendNotificationMock = mock.method(
  MediaRequest,
  'sendNotification',
  async () => undefined
).mock;

const getMovieImpl: (args: {
  movieId: number;
  language?: string;
}) => Promise<TmdbMovieDetails> = async ({ movieId }) => fakeTmdbMovie(movieId);

Object.defineProperty(TheMovieDb.prototype, 'getMovie', {
  get() {
    return async (args: { movieId: number; language?: string }) =>
      getMovieImpl(args);
  },
  set() {},
  configurable: true,
});

const getTvShowImpl: (args: {
  tvId: number;
  language?: string;
}) => Promise<TmdbTvDetails> = async ({ tvId }) => fakeTmdbShow(tvId);

Object.defineProperty(TheMovieDb.prototype, 'getTvShow', {
  get() {
    return async (args: { tvId: number; language?: string }) =>
      getTvShowImpl(args);
  },
  set() {},
  configurable: true,
});

/** Genres and language for specific movies; others are English, no genre. */
const movieDetails = new Map<
  number,
  {
    genres: { id: number; name: string }[];
    original_language: string;
    release_date?: string;
  }
>();

function fakeTmdbMovie(tmdbId: number): TmdbMovieDetails {
  return {
    id: tmdbId,
    genres: [],
    original_language: 'en',
    keywords: { keywords: [] },
    external_ids: {},
    ...movieDetails.get(tmdbId),
  } as unknown as TmdbMovieDetails;
}

/** Genres and language for specific shows; others are English, no genre. */
const showDetails = new Map<
  number,
  { genres: { id: number; name: string }[]; original_language: string }
>();

function fakeTmdbShow(tmdbId: number): TmdbTvDetails {
  return {
    id: tmdbId,
    genres: [],
    original_language: 'en',
    keywords: { results: [] },
    external_ids: {},
    ...showDetails.get(tmdbId),
  } as unknown as TmdbTvDetails;
}

function configureRadarr(overrides: Partial<RadarrSettings>[]): void {
  const settings = getSettings();
  settings.radarr = overrides.map((o, i) => ({
    id: i,
    name: `Radarr ${i}`,
    hostname: 'localhost',
    port: 7878,
    apiKey: 'test-key',
    baseUrl: '',
    useSsl: false,
    activeProfileId: 1,
    activeDirectory: '/movies',
    is4k: false,
    minimumAvailability: 'released',
    tags: [],
    isDefault: i === 0,
    syncEnabled: true,
    preventSearch: false,
    externalUrl: '',
    ...o,
  })) as RadarrSettings[];
}

function configureSonarr(overrides: Partial<SonarrSettings>[]): void {
  const settings = getSettings();
  settings.sonarr = overrides.map((o, i) => ({
    id: i,
    name: `Sonarr ${i}`,
    hostname: 'localhost',
    port: 8989,
    apiKey: 'test-key',
    baseUrl: '',
    useSsl: false,
    activeProfileId: 1,
    activeDirectory: '/tv',
    activeLanguageProfileId: 1,
    animeTags: [],
    is4k: false,
    enableSeasonFolders: true,
    tags: [],
    isDefault: i === 0,
    syncEnabled: true,
    preventSearch: false,
    externalUrl: '',
    ...o,
  })) as SonarrSettings[];
}

let app: Express;

function createApp() {
  const app = express();
  app.use(express.json());
  app.use(
    session({
      secret: 'test-secret',
      resave: false,
      saveUninitialized: false,
    })
  );
  app.use(checkUser);
  app.use('/auth', authRoutes);
  app.use('/request', requestRoutes);
  app.use(
    (
      err: { status?: number; message?: string },
      _req: express.Request,
      res: express.Response,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _next: express.NextFunction
    ) => {
      res
        .status(err.status ?? 500)
        .json({ status: err.status ?? 500, message: err.message });
    }
  );
  return app;
}

before(async () => {
  app = createApp();
});

beforeEach(() => {
  sendNotificationMock.resetCalls();
});

setupTestDb();

/** A seeded user's id by email. */
const userIdOf = async (email: string) =>
  (await getRepository(User).findOneByOrFail({ email })).id;

async function loginAs(email: string, password: string) {
  const settings = getSettings();
  const priorLocalLogin = settings.main.localLogin;
  settings.main.localLogin = true;

  try {
    const agent = request.agent(app);
    const res = await agent.post('/auth/local').send({ email, password });
    assert.strictEqual(res.status, 200);
    return agent;
  } finally {
    settings.main.localLogin = priorLocalLogin;
  }
}

async function seedRequest(status = MediaRequestStatus.PENDING) {
  const userRepo = getRepository(User);
  const mediaRepo = getRepository(Media);
  const requestRepo = getRepository(MediaRequest);

  const requestedBy = await userRepo.findOneOrFail({
    where: { email: 'friend@seerr.dev' },
  });

  const media = await mediaRepo.save(
    new Media({
      mediaType: MediaType.MOVIE,
      tmdbId: 12345,
      status: MediaStatus.UNKNOWN,
      status4k: MediaStatus.UNKNOWN,
    })
  );

  const created = await requestRepo.save(
    new MediaRequest({
      type: MediaType.MOVIE,
      status,
      media,
      requestedBy,
      is4k: false,
      updatedAt: new Date('2025-03-01T00:00:00.000Z'),
    })
  );

  return requestRepo.findOneOrFail({
    where: { id: created.id },
    relations: { requestedBy: true, modifiedBy: true },
  });
}

describe('DELETE /request/:requestId', () => {
  it('allows the owner to delete their own pending request', async () => {
    const mediaRequest = await seedRequest();

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.delete(`/request/${mediaRequest.id}`);

    assert.strictEqual(res.status, 204);
  });

  it('allows an admin to delete any pending request', async () => {
    const mediaRequest = await seedRequest();

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.delete(`/request/${mediaRequest.id}`);

    assert.strictEqual(res.status, 204);
  });

  it('prevents a non-owner non-admin from deleting a pending request', async () => {
    const userRepo = getRepository(User);
    const mediaRepo = getRepository(Media);
    const requestRepo = getRepository(MediaRequest);

    // A request owned by admin; friend tries to delete it.
    const owner = await userRepo.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });

    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 54321,
        status: MediaStatus.UNKNOWN,
        status4k: MediaStatus.UNKNOWN,
      })
    );

    const mediaRequest = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.PENDING,
        media,
        requestedBy: owner,
        is4k: false,
      })
    );

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.delete(`/request/${mediaRequest.id}`);

    assert.strictEqual(res.status, 401);
  });

  it('prevents the owner from deleting an approved request', async () => {
    const mediaRequest = await seedRequest(MediaRequestStatus.APPROVED);

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.delete(`/request/${mediaRequest.id}`);

    assert.strictEqual(res.status, 401);
  });

  it('returns 404 for a non-existent request', async () => {
    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.delete('/request/99999999');

    assert.strictEqual(res.status, 404);
  });

  it('deletes a request once when two deletes race', async () => {
    const repo = getRepository(MediaRequest);
    const mediaRequest = await seedRequest();
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const results = await Promise.all([
      admin.delete(`/request/${mediaRequest.id}`),
      admin.delete(`/request/${mediaRequest.id}`),
    ]);

    assert.deepStrictEqual(results.map((r) => r.status).sort(), [204, 404]);
    assert.strictEqual(await repo.count({ where: { id: mediaRequest.id } }), 0);
  });
});

describe('PUT /request/:requestId (movie)', () => {
  it('persists server and root folder changes to the database', async () => {
    const requestRepo = getRepository(MediaRequest);
    const mediaRequest = await seedRequest();

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.MOVIE,
      serverId: 3,
      profileId: 7,
      rootFolder: '/updated/movies',
      tags: [1, 2],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.serverId, 3);
    assert.strictEqual(saved.profileId, 7);
    assert.strictEqual(saved.rootFolder, '/updated/movies');
  });

  it('refuses to move a request to a 4K server', async () => {
    configureRadarr([
      { id: 1, isDefault: true, is4k: false },
      { id: 2, isDefault: true, is4k: true },
    ]);
    const mediaRequest = await seedRequest();

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.MOVIE,
      serverId: 2,
    });

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /only 4K requests/);
    const saved = await getRepository(MediaRequest).findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.serverId, null);
    getSettings().radarr = [];
  });

  it('refuses to modify a request that is no longer pending', async () => {
    const requestRepo = getRepository(MediaRequest);
    const mediaRequest = await seedRequest(MediaRequestStatus.APPROVED);

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.MOVIE,
      serverId: 3,
      rootFolder: '/updated/movies',
    });

    assert.strictEqual(res.status, 409);
    assert.match(res.body.message, /pending/i);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.serverId, null);
    assert.strictEqual(saved.rootFolder, null);
  });
});

async function seedUser(
  email: string,
  quotas: {
    movieQuotaLimit?: number;
    tvQuotaLimit?: number;
    tvQuotaDays?: number;
  } = {}
) {
  const userRepo = getRepository(User);
  const user = await userRepo.findOneOrFail({ where: { email } });
  Object.assign(user, quotas);

  return userRepo.save(user);
}

async function seedTvMedia(tmdbId: number) {
  const mediaRepo = getRepository(Media);

  return (
    (await mediaRepo.findOne({
      where: { tmdbId, mediaType: MediaType.TV },
    })) ??
    (await mediaRepo.save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    ))
  );
}

async function seedMediaSeasons(
  tmdbId: number,
  seasons: { seasonNumber: number; status: MediaStatus }[]
) {
  const media = await seedTvMedia(tmdbId);
  media.seasons = seasons.map(
    ({ seasonNumber, status }) =>
      new Season({ seasonNumber, status, status4k: MediaStatus.UNKNOWN })
  );

  return getRepository(Media).save(media);
}

async function seedTvRequest(
  requestedBy: User,
  seasons: number[],
  { tmdbId = 67890, ignoreQuota = false, createdAt = new Date() } = {}
) {
  return getRepository(MediaRequest).save(
    new MediaRequest({
      type: MediaType.TV,
      status: MediaRequestStatus.PENDING,
      media: await seedTvMedia(tmdbId),
      requestedBy,
      is4k: false,
      ignoreQuota,
      createdAt,
      seasons: seasons.map(
        (seasonNumber) =>
          new SeasonRequest({
            seasonNumber,
            status: MediaRequestStatus.PENDING,
          })
      ),
    })
  );
}

describe('PUT /request/:requestId (tv)', () => {
  it('answers 400, changing nothing, when no seasons are left', async () => {
    const owner = await seedUser('admin@seerr.dev');
    const mediaRequest = await seedTvRequest(owner, [1, 2]);

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [],
    });

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /Missing seasons/);
    const saved = await getRepository(MediaRequest).findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.seasons.length, 2);
  });

  it('does not add a season held by another request', async () => {
    const requestRepo = getRepository(MediaRequest);

    const owner = await seedUser('admin@seerr.dev');
    const otherUser = await seedUser('friend@seerr.dev');

    const mediaRequest = await seedTvRequest(owner, [1, 2]);
    const otherRequest = await seedTvRequest(otherUser, [3]);

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2, 3],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, 2]
    );

    const otherSaved = await requestRepo.findOneOrFail({
      where: { id: otherRequest.id },
    });
    assert.deepStrictEqual(
      otherSaved.seasons.map((s) => s.seasonNumber),
      [3]
    );
  });

  it('gives a season to only one of two concurrent edits', async () => {
    const requestRepo = getRepository(MediaRequest);

    const owner = await seedUser('admin@seerr.dev');
    const otherUser = await seedUser('friend@seerr.dev');

    const mediaRequest = await seedTvRequest(owner, [1]);
    const otherRequest = await seedTvRequest(otherUser, [3]);

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const friend = await loginAs('friend@seerr.dev', 'test1234');

    const [adminRes, friendRes] = await Promise.all([
      admin
        .put(`/request/${mediaRequest.id}`)
        .send({ mediaType: MediaType.TV, seasons: [1, 2] }),
      friend
        .put(`/request/${otherRequest.id}`)
        .send({ mediaType: MediaType.TV, seasons: [3, 2] }),
    ]);

    assert.strictEqual(adminRes.status, 200);
    assert.strictEqual(friendRes.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    const otherSaved = await requestRepo.findOneOrFail({
      where: { id: otherRequest.id },
    });

    const holders = [saved, otherSaved].filter((r) =>
      r.seasons.some((s) => s.seasonNumber === 2)
    );
    assert.strictEqual(holders.length, 1);

    assert.deepStrictEqual(
      [...saved.seasons, ...otherSaved.seasons]
        .map((s) => s.seasonNumber)
        .sort((a, b) => a - b),
      [1, 2, 3]
    );
  });
});

describe('PUT /request/:requestId (season availability)', () => {
  it('does not add a season the media already has', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('friend@seerr.dev');
    const mediaRequest = await seedTvRequest(owner, [1]);
    await seedMediaSeasons(67890, [
      { seasonNumber: 2, status: MediaStatus.AVAILABLE },
    ]);

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2, 3],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, 3]
    );
  });

  it('returns 202 when every requested season is already covered', async () => {
    const owner = await seedUser('friend@seerr.dev');
    const mediaRequest = await seedTvRequest(owner, [1]);
    await seedMediaSeasons(67890, [
      { seasonNumber: 2, status: MediaStatus.AVAILABLE },
    ]);

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [2],
    });

    assert.strictEqual(res.status, 202);
  });

  it('keeps the seasons it already holds once they are available', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('friend@seerr.dev');
    const mediaRequest = await seedTvRequest(owner, [1, 2]);
    await seedMediaSeasons(67890, [
      { seasonNumber: 1, status: MediaStatus.AVAILABLE },
      { seasonNumber: 2, status: MediaStatus.PROCESSING },
    ]);

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2],
      serverId: 3,
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, 2]
    );
    // Without advanced options the server stays unchanged.
    assert.strictEqual(saved.serverId, mediaRequest.serverId ?? null);
  });

  it('does not charge quota for a season the media already has', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('friend@seerr.dev', { tvQuotaLimit: 1 });
    const mediaRequest = await seedTvRequest(owner, [1]);
    await seedMediaSeasons(67890, [
      { seasonNumber: 2, status: MediaStatus.AVAILABLE },
    ]);

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber),
      [1]
    );
  });
});

describe('PUT /request/:requestId (over the quota, left for an admin)', () => {
  beforeEach(() => {
    getSettings().main.overQuotaRequests = true;
  });

  afterEach(() => {
    getSettings().main.overQuotaRequests = false;
  });

  it('adds seasons beyond the limit and marks the request', async () => {
    const owner = await seedUser('friend@seerr.dev', { tvQuotaLimit: 2 });
    const mediaRequest = await seedTvRequest(owner, [1, 2]);

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2, 3],
    });

    assert.strictEqual(res.status, 200);
    const saved = await getRepository(MediaRequest).findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.overQuota, true);
    assert.strictEqual(saved.status, MediaRequestStatus.PENDING);
    assert.strictEqual(saved.seasons.length, 3);
  });

  it('leaves a request within the limit unmarked', async () => {
    const owner = await seedUser('friend@seerr.dev', { tvQuotaLimit: 3 });
    const mediaRequest = await seedTvRequest(owner, [1, 2]);

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2, 3],
    });

    assert.strictEqual(res.status, 200);
    const saved = await getRepository(MediaRequest).findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.overQuota, false);
  });

  it('reassigns a movie request to someone at their limit and marks it', async () => {
    const owner = await seedUser('admin@seerr.dev');
    const target = await seedUser('friend@seerr.dev', { movieQuotaLimit: 1 });
    await seedRequest();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 55556,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    const mediaRequest = await getRepository(MediaRequest).save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.PENDING,
        media,
        requestedBy: owner,
        is4k: false,
      })
    );

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.MOVIE,
      userId: target.id,
    });

    assert.strictEqual(res.status, 200);
    const saved = await getRepository(MediaRequest).findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.requestedBy.id, target.id);
    assert.strictEqual(saved.overQuota, true);
  });
});

describe('PUT /request/:requestId (quota)', () => {
  it('rejects adding seasons beyond the season limit', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('friend@seerr.dev', { tvQuotaLimit: 2 });
    const mediaRequest = await seedTvRequest(owner, [1, 2]);

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2, 3],
    });

    assert.strictEqual(res.status, 403);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, 2]
    );
  });

  it('rejects adding seasons to a request older than the quota window', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('friend@seerr.dev', {
      tvQuotaLimit: 2,
      tvQuotaDays: 7,
    });
    const mediaRequest = await seedTvRequest(owner, [1, 2], {
      createdAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
    });

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2, 3],
    });

    assert.strictEqual(res.status, 403);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, 2]
    );
  });

  it('allows swapping seasons at the season limit', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('friend@seerr.dev', { tvQuotaLimit: 2 });
    const mediaRequest = await seedTvRequest(owner, [1, 2]);

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [3, 4],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [3, 4]
    );
  });

  it('rejects reassignment to a user without room for the existing seasons', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('admin@seerr.dev');
    const target = await seedUser('friend@seerr.dev', { tvQuotaLimit: 1 });
    const mediaRequest = await seedTvRequest(owner, [1, 2]);

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2],
      userId: target.id,
    });

    assert.strictEqual(res.status, 403);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.requestedBy.id, owner.id);
  });

  it('rejects reassignment of a movie request to a user at their limit', async () => {
    const requestRepo = getRepository(MediaRequest);
    const mediaRepo = getRepository(Media);

    const owner = await seedUser('admin@seerr.dev');
    const target = await seedUser('friend@seerr.dev', { movieQuotaLimit: 1 });

    // Uses up the target's single movie request.
    await seedRequest();

    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 55555,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    const mediaRequest = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.PENDING,
        media,
        requestedBy: owner,
        is4k: false,
      })
    );

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.MOVIE,
      userId: target.id,
    });

    assert.strictEqual(res.status, 403);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.requestedBy.id, owner.id);
  });

  it('allows reassignment to a user who bypasses quotas', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('friend@seerr.dev', { tvQuotaLimit: 1 });
    const target = await seedUser('admin@seerr.dev');
    const mediaRequest = await seedTvRequest(owner, [1, 2]);

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2],
      userId: target.id,
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.strictEqual(saved.requestedBy.id, target.id);
  });

  it('allows an edit that exceeds the limit when the request ignores quota', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('friend@seerr.dev', { tvQuotaLimit: 2 });

    await seedTvRequest(owner, [1, 2], { tmdbId: 77777 });
    const mediaRequest = await seedTvRequest(owner, [1, 2], {
      ignoreQuota: true,
    });

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2, 3],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, 2, 3]
    );
  });

  it('charges only the net increase when an edit both adds and removes', async () => {
    const requestRepo = getRepository(MediaRequest);
    const owner = await seedUser('friend@seerr.dev', { tvQuotaLimit: 4 });
    const mediaRequest = await seedTvRequest(owner, [1, 2, 3]);

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2, 4, 5],
    });

    assert.strictEqual(res.status, 200);

    const saved = await requestRepo.findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, 2, 4, 5]
    );
  });
});

describe('POST /request/:requestId/:status', () => {
  const cases = [
    { action: 'approve', expected: MediaRequestStatus.APPROVED },
    { action: 'decline', expected: MediaRequestStatus.DECLINED },
  ] as const;

  for (const { action, expected } of cases) {
    it(`transitions to ${action}d and records the acting user`, async () => {
      const repo = getRepository(MediaRequest);
      const pending = await seedRequest();
      const admin = await loginAs('admin@seerr.dev', 'test1234');

      const res = await admin.post(`/request/${pending.id}/${action}`);

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.status, expected);
      assert.strictEqual(
        res.body.modifiedBy.id,
        await userIdOf('admin@seerr.dev')
      );

      const persisted = await repo.findOneOrFail({
        where: { id: pending.id },
        relations: { modifiedBy: true },
      });

      assert.strictEqual(persisted.status, expected);
      assert.strictEqual(persisted.modifiedBy?.email, 'admin@seerr.dev');
      assert.ok(persisted.updatedAt > pending.updatedAt);
    });
  }

  it('rejects a status the route does not define', async () => {
    const repo = getRepository(MediaRequest);
    const pending = await seedRequest();
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${pending.id}/frobnicate`);

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /approve/i);

    const persisted = await repo.findOneOrFail({
      where: { id: pending.id },
      relations: { modifiedBy: true },
    });
    assert.strictEqual(persisted.status, MediaRequestStatus.PENDING);
    assert.ok(!persisted.modifiedBy);
  });

  it('refuses to act on a request that is no longer pending', async () => {
    const repo = getRepository(MediaRequest);
    const approved = await seedRequest(MediaRequestStatus.APPROVED);
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${approved.id}/decline`);

    assert.strictEqual(res.status, 409);
    assert.match(res.body.message, /pending/i);

    const persisted = await repo.findOneOrFail({ where: { id: approved.id } });
    assert.strictEqual(persisted.status, MediaRequestStatus.APPROVED);
  });

  it('applies only one of a concurrent approve and decline', async () => {
    const repo = getRepository(MediaRequest);
    const pending = await seedRequest();
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const [approve, decline] = await Promise.all([
      admin.post(`/request/${pending.id}/approve`),
      admin.post(`/request/${pending.id}/decline`),
    ]);

    assert.deepStrictEqual([approve.status, decline.status].sort(), [200, 409]);

    const persisted = await repo.findOneOrFail({ where: { id: pending.id } });
    assert.strictEqual(
      persisted.status,
      approve.status === 200
        ? MediaRequestStatus.APPROVED
        : MediaRequestStatus.DECLINED
    );
  });

  it('rejects the removed pending verb even on a non-pending request', async () => {
    const repo = getRepository(MediaRequest);
    const declined = await seedRequest(MediaRequestStatus.DECLINED);
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${declined.id}/pending`);

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /approve/i);

    const persisted = await repo.findOneOrFail({ where: { id: declined.id } });
    assert.strictEqual(persisted.status, MediaRequestStatus.DECLINED);
  });
});

describe('POST /request/:requestId/retry', () => {
  it('re-approves a failed request and records the acting user', async () => {
    const repo = getRepository(MediaRequest);
    const failed = await seedRequest(MediaRequestStatus.FAILED);
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${failed.id}/retry`);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.status, MediaRequestStatus.APPROVED);
    assert.strictEqual(
      res.body.modifiedBy.id,
      await userIdOf('admin@seerr.dev')
    );

    const persisted = await repo.findOneOrFail({
      where: { id: failed.id },
      relations: { modifiedBy: true },
    });

    assert.strictEqual(persisted.status, MediaRequestStatus.APPROVED);
    assert.strictEqual(persisted.modifiedBy?.email, 'admin@seerr.dev');
    assert.ok(persisted.updatedAt > failed.updatedAt);
  });

  it('refuses to retry a request that has not failed', async () => {
    const repo = getRepository(MediaRequest);
    const pending = await seedRequest();
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${pending.id}/retry`);

    assert.strictEqual(res.status, 409);
    assert.match(res.body.message, /failed/i);

    const persisted = await repo.findOneOrFail({ where: { id: pending.id } });
    assert.strictEqual(persisted.status, MediaRequestStatus.PENDING);
  });

  it('sends a concurrently retried request to *arr once', async (t) => {
    const repo = getRepository(MediaRequest);
    const failed = await seedRequest(MediaRequestStatus.FAILED);
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const sendToRadarr = t.mock.method(
      MediaRequestSubscriber.prototype,
      'sendToRadarr',
      async () => undefined
    );

    const results = await Promise.all([
      admin.post(`/request/${failed.id}/retry`),
      admin.post(`/request/${failed.id}/retry`),
    ]);

    assert.deepStrictEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.strictEqual(sendToRadarr.mock.callCount(), 1);

    const persisted = await repo.findOneOrFail({ where: { id: failed.id } });
    assert.strictEqual(persisted.status, MediaRequestStatus.APPROVED);
  });
});

describe('DELETE /request/:requestId, deleted media status restoration', () => {
  async function seedDeletedMediaScenario() {
    const userRepo = getRepository(User);
    const mediaRepo = getRepository(Media);
    const requestRepo = getRepository(MediaRequest);

    const admin = await userRepo.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });

    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 99001,
        status: MediaStatus.DELETED,
        status4k: MediaStatus.UNKNOWN,
      })
    );

    const staleRequest = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.COMPLETED,
        media,
        requestedBy: admin,
        is4k: false,
        isAutoRequest: true,
      })
    );

    media.status = MediaStatus.PENDING;
    await mediaRepo.save(media);

    const newRequest = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy: admin,
        is4k: false,
      })
    );

    return { media, staleRequest, newRequest, admin };
  }

  it('restores media status to DELETED when the re-request is deleted and a stale completed request remains', async () => {
    const mediaRepo = getRepository(Media);
    const { media, newRequest } = await seedDeletedMediaScenario();

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.delete(`/request/${newRequest.id}`);

    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({ where: { id: media.id } });
    assert.strictEqual(updated.status, MediaStatus.DELETED);
  });

  it('restores media status4k to DELETED when the re-request is deleted and a stale completed request remains', async () => {
    const userRepo = getRepository(User);
    const mediaRepo = getRepository(Media);
    const requestRepo = getRepository(MediaRequest);

    const admin = await userRepo.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });

    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 99003,
        status: MediaStatus.UNKNOWN,
        status4k: MediaStatus.DELETED,
      })
    );

    await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.COMPLETED,
        media,
        requestedBy: admin,
        is4k: true,
        isAutoRequest: true,
      })
    );

    media.status4k = MediaStatus.PENDING;
    await mediaRepo.save(media);

    const newRequest = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy: admin,
        is4k: true,
      })
    );

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.delete(`/request/${newRequest.id}`);

    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({ where: { id: media.id } });
    assert.strictEqual(updated.status4k, MediaStatus.DELETED);
  });

  it('resets media status to UNKNOWN when the stale completed request is also deleted', async () => {
    const mediaRepo = getRepository(Media);
    const requestRepo = getRepository(MediaRequest);
    const { media, newRequest, staleRequest } =
      await seedDeletedMediaScenario();

    const agent = await loginAs('admin@seerr.dev', 'test1234');

    await agent.delete(`/request/${newRequest.id}`);

    const res = await agent.delete(`/request/${staleRequest.id}`);
    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({ where: { id: media.id } });
    assert.strictEqual(updated.status, MediaStatus.UNKNOWN);

    const remaining = await requestRepo.find({
      where: { media: { id: media.id } },
    });
    assert.strictEqual(remaining.length, 0);
  });

  it('resets media status4k to UNKNOWN when the stale completed 4K request is also deleted', async () => {
    const userRepo = getRepository(User);
    const mediaRepo = getRepository(Media);
    const requestRepo = getRepository(MediaRequest);

    const admin = await userRepo.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });

    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 99004,
        status: MediaStatus.UNKNOWN,
        status4k: MediaStatus.DELETED,
      })
    );

    const staleRequest = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.COMPLETED,
        media,
        requestedBy: admin,
        is4k: true,
        isAutoRequest: true,
      })
    );

    media.status4k = MediaStatus.PENDING;
    await mediaRepo.save(media);

    const newRequest = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy: admin,
        is4k: true,
      })
    );

    const agent = await loginAs('admin@seerr.dev', 'test1234');

    await agent.delete(`/request/${newRequest.id}`);

    const res = await agent.delete(`/request/${staleRequest.id}`);
    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({ where: { id: media.id } });
    assert.strictEqual(updated.status4k, MediaStatus.UNKNOWN);
  });

  it('does not reset media status when other active requests still exist', async () => {
    const userRepo = getRepository(User);
    const mediaRepo = getRepository(Media);
    const requestRepo = getRepository(MediaRequest);

    const admin = await userRepo.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });

    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 99002,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );

    const req1 = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.PENDING,
        media,
        requestedBy: admin,
        is4k: false,
      })
    );

    await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.PENDING,
        media,
        requestedBy: admin,
        is4k: false,
      })
    );

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.delete(`/request/${req1.id}`);

    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({ where: { id: media.id } });
    assert.strictEqual(updated.status, MediaStatus.PENDING);
  });

  it('does not reset media status when status is PARTIALLY_AVAILABLE and only completed requests remain', async () => {
    const userRepo = getRepository(User);
    const mediaRepo = getRepository(Media);
    const requestRepo = getRepository(MediaRequest);

    const admin = await userRepo.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });

    const media = await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 99005,
        status: MediaStatus.PARTIALLY_AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
      })
    );

    const completedRequest = await requestRepo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.COMPLETED,
        media,
        requestedBy: admin,
        is4k: false,
      })
    );

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.delete(`/request/${completedRequest.id}`);

    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({ where: { id: media.id } });
    assert.strictEqual(updated.status, MediaStatus.PARTIALLY_AVAILABLE);
  });
});

describe('POST /request answers with the request as saved', () => {
  it('says approved, and the film requested, when it is approved at once', async () => {
    getSettings().radarr = [];
    getSettings().sonarr = [];

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const approved = await admin.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88101,
    });
    assert.strictEqual(approved.status, 201);
    assert.strictEqual(approved.body.status, MediaRequestStatus.APPROVED);
    assert.strictEqual(approved.body.media.status, MediaStatus.PROCESSING);

    const friend = await loginAs('friend@seerr.dev', 'test1234');
    const pending = await friend.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88102,
    });
    assert.strictEqual(pending.status, 201);
    assert.strictEqual(pending.body.status, MediaRequestStatus.PENDING);
    assert.strictEqual(pending.body.media.status, MediaStatus.PENDING);
  });
});

describe('POST /request (movie), override rules', () => {
  it('applies an override rule when the default Radarr server id differs from its array index', async () => {
    configureRadarr([{ id: 5, isDefault: true, is4k: false }]);
    getSettings().sonarr = [];

    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'friend@seerr.dev' },
    });

    const overrideRuleRepo = getRepository(OverrideRule);
    await overrideRuleRepo.save(
      new OverrideRule({
        radarrServiceId: 5,
        users: String(friend.id),
        rootFolder: '/overridden/movies',
      })
    );

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88001,
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/overridden/movies');
  });

  it('applies an override rule when the default Radarr server id matches its array index (sanity check)', async () => {
    configureRadarr([{ id: 0, isDefault: true, is4k: false }]);
    getSettings().sonarr = [];

    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'friend@seerr.dev' },
    });

    const overrideRuleRepo = getRepository(OverrideRule);
    await overrideRuleRepo.save(
      new OverrideRule({
        radarrServiceId: 0,
        users: String(friend.id),
        rootFolder: '/overridden/movies',
      })
    );

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88002,
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/overridden/movies');
  });

  it('does not apply an unrelated override rule when there is no default Radarr server configured', async () => {
    getSettings().radarr = [];
    getSettings().sonarr = [];

    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'friend@seerr.dev' },
    });

    const overrideRuleRepo = getRepository(OverrideRule);
    await overrideRuleRepo.save(
      new OverrideRule({
        radarrServiceId: 999,
        users: String(friend.id),
        rootFolder: '/overridden/movies',
      })
    );

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88005,
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, null);
  });
});

/**
 * Let the seeded friend choose the server (as advanced request options do) and
 * add a rule of theirs for one server.
 */
async function friendWithRuleFor(rule: Partial<OverrideRule>): Promise<void> {
  const userRepo = getRepository(User);
  const friend = await userRepo.findOneOrFail({
    where: { email: 'friend@seerr.dev' },
  });
  friend.permissions = Permission.REQUEST | Permission.REQUEST_ADVANCED;
  await userRepo.save(friend);

  await getRepository(OverrideRule).save(
    new OverrideRule({ users: String(friend.id), ...rule })
  );
}

describe('POST /request, override rules for the chosen server', () => {
  it('applies the rule for the Radarr server a movie is sent to', async () => {
    configureRadarr([
      { id: 1, isDefault: true, is4k: false },
      { id: 2, isDefault: false, is4k: false },
    ]);
    getSettings().sonarr = [];
    await friendWithRuleFor({
      radarrServiceId: 2,
      rootFolder: '/chosen/movies',
    });

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88021,
      serverId: 2,
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/chosen/movies');
  });

  it("leaves out the default Radarr server's rule when another is chosen", async () => {
    configureRadarr([
      { id: 1, isDefault: true, is4k: false },
      { id: 2, isDefault: false, is4k: false },
    ]);
    getSettings().sonarr = [];
    await friendWithRuleFor({
      radarrServiceId: 1,
      rootFolder: '/default/movies',
    });

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88022,
      serverId: 2,
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, null);
  });

  it('refuses a Radarr server that is gone, rather than a request that would fail', async () => {
    configureRadarr([{ id: 1, isDefault: true, is4k: false }]);
    getSettings().sonarr = [];
    await friendWithRuleFor({
      radarrServiceId: 1,
      rootFolder: '/default/movies',
    });

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88023,
      serverId: 7,
    });

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /no longer exists/);
    assert.strictEqual(
      await getRepository(MediaRequest).count({
        where: { media: { tmdbId: 88023 } },
      }),
      0
    );
  });

  it('refuses a 4K Radarr server for a request that is not 4K', async () => {
    configureRadarr([
      { id: 1, isDefault: true, is4k: false },
      { id: 2, isDefault: true, is4k: true },
    ]);
    getSettings().sonarr = [];
    await friendWithRuleFor({ radarrServiceId: 2, rootFolder: '/4k/movies' });

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88024,
      serverId: 2,
    });

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /only 4K requests/);
  });

  it('refuses a Sonarr server that is not 4K for a 4K request', async () => {
    configureSonarr([
      { id: 1, isDefault: true, is4k: false },
      { id: 2, isDefault: true, is4k: true },
    ]);
    getSettings().radarr = [];
    await friendWithRuleFor({ sonarrServiceId: 1, rootFolder: '/tv' });
    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'friend@seerr.dev' },
    });
    friend.permissions |= Permission.REQUEST_4K;
    await userRepo.save(friend);

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: 88025,
      seasons: [1],
      is4k: true,
      serverId: 1,
    });

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /Choose a 4K server/);
  });

  it('never lets someone without the advanced options choose a server', async () => {
    configureRadarr([
      { id: 1, isDefault: true, is4k: false },
      { id: 2, isDefault: true, is4k: true },
    ]);
    getSettings().sonarr = [];
    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'friend@seerr.dev' },
    });
    friend.permissions = Permission.REQUEST;
    await userRepo.save(friend);

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88026,
      serverId: 2,
      profileId: 99,
      rootFolder: '/elsewhere',
      tags: [5],
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.serverId, null);
    assert.strictEqual(res.body.profileId, null);
    assert.strictEqual(res.body.rootFolder, null);
    assert.strictEqual(res.body.is4k, false);
  });

  it('applies the rule for the Sonarr server a series is sent to', async () => {
    configureSonarr([
      { id: 1, isDefault: true, is4k: false },
      { id: 2, isDefault: false, is4k: false },
    ]);
    getSettings().radarr = [];
    await friendWithRuleFor({
      sonarrServiceId: 2,
      rootFolder: '/chosen/tv',
    });

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: 88024,
      seasons: [1],
      serverId: 2,
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/chosen/tv');
  });

  it("leaves out the default Sonarr server's rule when another is chosen", async () => {
    configureSonarr([
      { id: 1, isDefault: true, is4k: false },
      { id: 2, isDefault: false, is4k: false },
    ]);
    getSettings().radarr = [];
    await friendWithRuleFor({
      sonarrServiceId: 1,
      rootFolder: '/default/tv',
    });

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: 88025,
      seasons: [1],
      serverId: 2,
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, null);
  });
});

describe('POST /request (tv), override rules', () => {
  it('applies an override rule when the default Sonarr server id differs from its array index', async () => {
    configureSonarr([{ id: 5, isDefault: true, is4k: false }]);
    getSettings().radarr = [];

    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'friend@seerr.dev' },
    });

    const overrideRuleRepo = getRepository(OverrideRule);
    await overrideRuleRepo.save(
      new OverrideRule({
        sonarrServiceId: 5,
        users: String(friend.id),
        rootFolder: '/overridden/tv',
      })
    );

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: 88003,
      seasons: [1],
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/overridden/tv');
  });

  it('applies an override rule when the default Sonarr server id matches its array index (sanity check)', async () => {
    configureSonarr([{ id: 0, isDefault: true, is4k: false }]);
    getSettings().radarr = [];

    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'friend@seerr.dev' },
    });

    const overrideRuleRepo = getRepository(OverrideRule);
    await overrideRuleRepo.save(
      new OverrideRule({
        sonarrServiceId: 0,
        users: String(friend.id),
        rootFolder: '/overridden/tv',
      })
    );

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: 88004,
      seasons: [1],
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/overridden/tv');
  });

  it('does not apply an unrelated override rule when there is no default Sonarr server configured', async () => {
    getSettings().radarr = [];
    getSettings().sonarr = [];

    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'friend@seerr.dev' },
    });

    const overrideRuleRepo = getRepository(OverrideRule);
    await overrideRuleRepo.save(
      new OverrideRule({
        sonarrServiceId: 999,
        users: String(friend.id),
        rootFolder: '/overridden/tv',
      })
    );

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: 88006,
      seasons: [1],
    });

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, null);
  });
});

describe('POST /request (tv), single episodes', () => {
  const requestEpisodes = async () => {
    configureSonarr([{ id: 0, isDefault: true, is4k: false }]);
    getSettings().radarr = [];

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: 88010,
      seasons: [1],
      episodes: { 1: [2] },
    });
    assert.strictEqual(res.status, 201);

    const [season] = await getRepository(SeasonRequest).find({
      relations: { episodes: true },
    });
    return season.episodes.length;
  };

  it('keeps the episodes chosen while partial requests are on', async () => {
    assert.strictEqual(await requestEpisodes(), 1);
  });

  it('requests whole seasons while partial requests are off', async (t) => {
    const settings = getSettings();
    const prior = settings.main.partialRequestsEnabled;
    settings.main.partialRequestsEnabled = false;
    t.after(() => {
      settings.main.partialRequestsEnabled = prior;
    });

    assert.strictEqual(await requestEpisodes(), 0);
  });
});

describe('POST /request, override rules and requester choices', () => {
  async function requestWithRule(permissions: number) {
    configureRadarr([{ id: 1, isDefault: true, is4k: false }]);
    getSettings().sonarr = [];

    const userRepo = getRepository(User);
    const requester = await userRepo.findOneOrFail({
      where: { email: 'friend@seerr.dev' },
    });
    requester.permissions = permissions;
    await userRepo.save(requester);

    await getRepository(OverrideRule).save(
      new OverrideRule({
        radarrServiceId: 1,
        rootFolder: '/rule',
        profileId: 7,
        tags: '2',
      })
    );

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    return agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 88010,
      serverId: 1,
      rootFolder: '/chosen',
      tags: [],
    });
  }

  it('keeps what an advanced requester sets and fills the rest from the rule', async () => {
    const res = await requestWithRule(
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/chosen');
    assert.strictEqual(res.body.profileId, 7);
    assert.deepStrictEqual(res.body.tags, []);
  });

  it('keeps what a request manager sets and fills the rest from the rule', async (t) => {
    // Manage Requests auto-approves; keep it from calling Radarr.
    t.mock.method(
      MediaRequestSubscriber.prototype,
      'sendToRadarr',
      async () => undefined
    );
    const res = await requestWithRule(
      Permission.REQUEST | Permission.MANAGE_REQUESTS
    );

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/chosen');
    assert.strictEqual(res.body.profileId, 7);
    assert.deepStrictEqual(res.body.tags, []);
  });

  it('applies the rule over what a regular requester sets', async () => {
    const res = await requestWithRule(Permission.REQUEST);

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/rule');
  });
});

describe('DELETE /request/:requestId, orphaned season status reset', () => {
  async function seedTvShow(
    tmdbId: number,
    seasons: Partial<Season>[]
  ): Promise<Media> {
    const mediaRepo = getRepository(Media);

    return mediaRepo.save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId,
        status: MediaStatus.PROCESSING,
        status4k: MediaStatus.UNKNOWN,
        seasons: seasons.map((season) => new Season(season)),
      })
    );
  }

  async function seedTvRequest(
    media: Media,
    seasonNumbers: number[]
  ): Promise<MediaRequest> {
    const userRepo = getRepository(User);
    const requestRepo = getRepository(MediaRequest);

    const admin = await userRepo.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });

    return requestRepo.save(
      new MediaRequest({
        type: MediaType.TV,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy: admin,
        is4k: false,
        seasons: seasonNumbers.map(
          (seasonNumber) =>
            new SeasonRequest({
              seasonNumber,
              status: MediaRequestStatus.APPROVED,
            })
        ),
      })
    );
  }

  it('resets a request-covered PROCESSING season to UNKNOWN so it can be re-requested', async () => {
    const mediaRepo = getRepository(Media);
    const media = await seedTvShow(99101, [
      { seasonNumber: 1, status: MediaStatus.PROCESSING },
    ]);
    const tvRequest = await seedTvRequest(media, [1]);

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const res = await admin.delete(`/request/${tvRequest.id}`);
    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({
      where: { id: media.id },
    });
    assert.strictEqual(updated.seasons[0].status, MediaStatus.UNKNOWN);

    const friend = await loginAs('friend@seerr.dev', 'test1234');
    const reRequest = await friend.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: 99101,
      seasons: [1],
    });
    assert.strictEqual(reRequest.status, 201);
  });

  it('does not touch PROCESSING seasons the deleted request did not cover', async () => {
    const mediaRepo = getRepository(Media);
    const media = await seedTvShow(99102, [
      { seasonNumber: 1, status: MediaStatus.PROCESSING },
      { seasonNumber: 2, status: MediaStatus.PROCESSING },
    ]);
    const tvRequest = await seedTvRequest(media, [1]);

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const res = await admin.delete(`/request/${tvRequest.id}`);
    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({ where: { id: media.id } });
    const seasonOne = updated.seasons.find((s) => s.seasonNumber === 1);
    const seasonTwo = updated.seasons.find((s) => s.seasonNumber === 2);
    assert.strictEqual(seasonOne?.status, MediaStatus.UNKNOWN);
    assert.strictEqual(seasonTwo?.status, MediaStatus.PROCESSING);
  });

  it('keeps a season PROCESSING while another active request still covers it', async () => {
    const mediaRepo = getRepository(Media);
    const media = await seedTvShow(99103, [
      { seasonNumber: 1, status: MediaStatus.PROCESSING },
    ]);
    const firstRequest = await seedTvRequest(media, [1]);
    await seedTvRequest(media, [1]);

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const res = await admin.delete(`/request/${firstRequest.id}`);
    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({ where: { id: media.id } });
    assert.strictEqual(updated.seasons[0].status, MediaStatus.PROCESSING);
  });

  it('leaves season status4k untouched when deleting a non-4K request', async () => {
    const mediaRepo = getRepository(Media);
    const media = await seedTvShow(99104, [
      {
        seasonNumber: 1,
        status: MediaStatus.PROCESSING,
        status4k: MediaStatus.PROCESSING,
      },
    ]);
    const tvRequest = await seedTvRequest(media, [1]);

    const admin = await loginAs('admin@seerr.dev', 'test1234');
    const res = await admin.delete(`/request/${tvRequest.id}`);
    assert.strictEqual(res.status, 204);

    const updated = await mediaRepo.findOneOrFail({ where: { id: media.id } });
    assert.strictEqual(updated.seasons[0].status, MediaStatus.UNKNOWN);
    assert.strictEqual(updated.seasons[0].status4k, MediaStatus.PROCESSING);
  });
});

describe('advanced request options', () => {
  it('ignores server, profile, folder and tags from someone not allowed them', async () => {
    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: 777,
      serverId: 7,
      profileId: 999,
      rootFolder: '/somewhere/else',
      tags: [42],
    });
    assert.strictEqual(res.status, 201);

    const saved = await getRepository(MediaRequest).findOneOrFail({
      where: { id: res.body.id },
    });
    assert.notStrictEqual(saved.serverId, 7);
    assert.notStrictEqual(saved.profileId, 999);
    assert.notStrictEqual(saved.rootFolder, '/somewhere/else');
    assert.ok(!saved.tags?.includes(42));
  });

  it('does not let a film request be edited by calling it a series', async () => {
    const mediaRequest = await seedRequest();
    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1],
      serverId: 7,
      rootFolder: '/somewhere/else',
    });
    assert.strictEqual(res.status, 403);
  });
});

describe("GET /request/:requestId, the requester's own settings", () => {
  it('never carries their notification credentials', async () => {
    const seeded = await seedRequest();
    const friend = await getRepository(User).findOneOrFail({
      where: { id: seeded.requestedBy.id },
      relations: { settings: true },
    });
    friend.settings ??= new UserSettings();
    friend.settings.pushbulletAccessToken = 'SECRET-PUSHBULLET';
    friend.settings.pgpKey = 'SECRET-PGP';
    await getRepository(User).save(friend);

    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const res = await agent.get(`/request/${seeded.id}`);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.requestedBy.id, friend.id);
    assert.ok(!('settings' in res.body.requestedBy));
    assert.doesNotMatch(JSON.stringify(res.body), /SECRET-/);
  });

  it("never carries anyone's email, Plex id or Plex sign-in state", async () => {
    const seeded = await seedRequest();
    // Sign in first: once the owner's Plex id changes, the friend's no longer
    // matches, and plex.tv isn't available to vouch.
    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const userRepo = getRepository(User);
    const admin = await userRepo.findOneByOrFail({
      email: 'admin@seerr.dev',
    });
    admin.plexId = 424242;
    admin.plexTokenExpiredAt = new Date();
    await userRepo.save(admin);
    await getRepository(MediaRequest).update(seeded.id, { modifiedBy: admin });

    for (const path of [`/request/${seeded.id}`, '/request?take=10']) {
      const res = await agent.get(path);
      assert.strictEqual(res.status, 200, path);
      const body = JSON.stringify(res.body);
      assert.doesNotMatch(body, /@seerr\.dev/, path);
      assert.doesNotMatch(body, /424242|plexTokenExpiredAt/, path);
    }
  });
});

describe('requests for a title the viewer’s libraries don’t hold', () => {
  const settings = getSettings();
  let saved: Pick<typeof settings, 'jellyfin' | 'emby'> & {
    type: MediaServerType;
  };

  beforeEach(() => {
    saved = {
      type: settings.main.mediaServerType,
      jellyfin: settings.jellyfin,
      emby: settings.emby,
    };
  });

  afterEach(() => {
    mock.restoreAll();
    settings.main.limitToLibraries = false;
    settings.main.mediaServerType = saved.type;
    settings.jellyfin = saved.jellyfin;
    settings.emby = saved.emby;
  });

  it('show it to them as not available, in the list and on its own', async () => {
    const seeded = await seedRequest(MediaRequestStatus.COMPLETED);
    await getRepository(Media).update(seeded.media.id, {
      status: MediaStatus.AVAILABLE,
      ratingKey: 'k-glasswing',
    });
    await getRepository(MediaLibraryItem).save(
      new MediaLibraryItem({
        mediaId: seeded.media.id,
        server: 'plex',
        libraryId: '2',
        is4k: false,
        itemId: 'k-glasswing',
      })
    );
    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const friend = await getRepository(User).findOneByOrFail({
      email: 'friend@seerr.dev',
    });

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
            { id: '9001', title: 'Family Films', type: 'movie' as const },
            { id: '9002', title: 'Films', type: 'movie' as const },
          ],
          people: [
            {
              id: String(friend.plexId),
              name: 'friend',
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

    const one = await agent.get(`/request/${seeded.id}`);
    assert.strictEqual(one.status, 200);
    assert.strictEqual(one.body.media.status, MediaStatus.UNKNOWN);
    assert.strictEqual(one.body.media.outsideLibraries, true);

    const list = await agent.get('/request?take=10');
    assert.strictEqual(list.status, 200);
    const listed = list.body.results.find(
      (r: { id: number }) => r.id === seeded.id
    );
    assert.strictEqual(listed.media.status, MediaStatus.UNKNOWN);
    assert.strictEqual(listed.media.outsideLibraries, true);
  });
});

describe('POST /request/missing', () => {
  it('requests only what nothing has yet, and says what happened to each', async () => {
    getSettings().radarr = [];
    getSettings().sonarr = [];
    const mediaRepo = getRepository(Media);
    await mediaRepo.save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 91001,
        status: MediaStatus.AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    const pending = await seedRequest();

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request/missing').send({
      items: [
        { tmdbId: 91002, mediaType: 'movie' },
        { tmdbId: 91001, mediaType: 'movie' },
        { tmdbId: pending.media.tmdbId, mediaType: 'movie' },
        { tmdbId: 91002, mediaType: 'movie' },
        { tmdbId: 91003, mediaType: 'tv' },
      ],
    });

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map(
        (r: { tmdbId: number; outcome: string; message?: string }) => [
          r.tmdbId,
          r.outcome,
          r.message,
        ]
      ),
      [
        [91002, 'requested', undefined],
        [91001, 'here', undefined],
        [pending.media.tmdbId, 'asked', undefined],
        // A series with no TMDB seasons has nothing to request.
        [91003, 'failed', 'There are no seasons to request.'],
      ]
    );
    const made = await getRepository(MediaRequest).find({
      where: { media: { tmdbId: 91002 } },
    });
    assert.strictEqual(made.length, 1);
  });

  it('keeps to the request limit, and says so', async () => {
    getSettings().radarr = [];
    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'friend@seerr.dev' },
    });
    friend.movieQuotaLimit = 1;
    friend.movieQuotaDays = 7;
    await userRepo.save(friend);

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request/missing').send({
      items: [
        { tmdbId: 92001, mediaType: 'movie' },
        { tmdbId: 92002, mediaType: 'movie' },
      ],
    });

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map((r: { outcome: string; message?: string }) => [
        r.outcome,
        r.message,
      ]),
      [
        ['requested', undefined],
        ['failed', 'Your request limit has been reached.'],
      ]
    );
  });

  it('takes at most 20 titles', async () => {
    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request/missing').send({
      items: Array.from({ length: 21 }, (_, i) => ({
        tmdbId: 93000 + i,
        mediaType: 'movie',
      })),
    });
    assert.strictEqual(res.status, 400);
  });
});

describe('series type and anime', () => {
  const ANIMATION = { id: 16, name: 'Animation' };
  // Japanese animation without TMDB's anime keyword.
  const JAPANESE_ANIMATION = 88100;
  const KOREAN_ANIMATION = 88101;
  showDetails.set(JAPANESE_ANIMATION, {
    genres: [ANIMATION],
    original_language: 'ja',
  });
  showDetails.set(KOREAN_ANIMATION, {
    genres: [ANIMATION],
    original_language: 'ko',
  });

  async function friendWith(permissions: number) {
    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'friend@seerr.dev' },
    });
    friend.permissions = permissions;
    await userRepo.save(friend);
    return loginAs('friend@seerr.dev', 'test1234');
  }

  // Anime on: this Sonarr has no anime library for auto to see.
  beforeEach(() => {
    configureSonarr([{ id: 0, isDefault: true, is4k: false }]);
    getSettings().radarr = [];
    getSettings().main.anime = 'on';
  });

  afterEach(() => {
    getSettings().main.anime = 'auto';
  });

  it('ignores anime choices and rules while anime is off, keeping a daily type', async (t) => {
    t.mock.method(
      MediaRequestSubscriber.prototype,
      'sendToSonarr',
      async () => undefined
    );
    getSettings().main.anime = 'off';
    await getRepository(OverrideRule).save(
      new OverrideRule({
        sonarrServiceId: 0,
        genre: '16',
        language: 'ko',
        seriesType: 'anime',
      })
    );
    const agent = await friendWith(Permission.REQUEST);
    let res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: KOREAN_ANIMATION,
      seasons: [1],
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.seriesType, null);

    res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: JAPANESE_ANIMATION,
      seasons: [1],
      seriesType: 'anime',
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.seriesType, null);

    // An edit can't tick it either; a daily type still goes through.
    let edited = await agent
      .put(`/request/${res.body.id}`)
      .send({ seasons: [1], seriesType: 'anime' });
    assert.strictEqual(edited.status, 200);
    assert.strictEqual(edited.body.seriesType, null);
    edited = await agent
      .put(`/request/${res.body.id}`)
      .send({ seasons: [1], seriesType: 'daily' });
    assert.strictEqual(edited.body.seriesType, 'daily');
    // Null hands it back, as with anime on.
    edited = await agent
      .put(`/request/${res.body.id}`)
      .send({ seasons: [1], seriesType: null });
    assert.strictEqual(edited.status, 200);
    assert.strictEqual(edited.body.seriesType, null);
  });

  it('leaves anime without the keyword to the anime settings, not an ordinary rule', async () => {
    await getRepository(OverrideRule).save(
      new OverrideRule({
        sonarrServiceId: 0,
        genre: '16',
        rootFolder: '/cartoons',
      })
    );
    const agent = await friendWith(Permission.REQUEST);
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: JAPANESE_ANIMATION,
      seasons: [1],
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, null);
    assert.strictEqual(res.body.seriesType, null);
  });

  it("gives a request a rule's series type along with its folder and profile", async () => {
    await getRepository(OverrideRule).save(
      new OverrideRule({
        sonarrServiceId: 0,
        genre: '16',
        language: 'ko|zh',
        rootFolder: '/anime',
        profileId: 7,
        seriesType: 'anime',
      })
    );
    const agent = await friendWith(Permission.REQUEST);
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: KOREAN_ANIMATION,
      seasons: [1],
    });
    assert.strictEqual(res.status, 201);
    assert.deepStrictEqual(
      [res.body.rootFolder, res.body.profileId, res.body.seriesType],
      ['/anime', 7, 'anime']
    );
  });

  it('takes anime or not as anyone ticks it, over a rule and the title', async (t) => {
    t.mock.method(
      MediaRequestSubscriber.prototype,
      'sendToSonarr',
      async () => undefined
    );
    await getRepository(OverrideRule).save(
      new OverrideRule({
        sonarrServiceId: 0,
        genre: '16',
        language: 'ko',
        seriesType: 'anime',
      })
    );
    await getRepository(Media).save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId: KOREAN_ANIMATION,
        animeSetting: true,
      })
    );

    const agent = await friendWith(Permission.REQUEST);
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: KOREAN_ANIMATION,
      seasons: [1],
      seriesType: 'standard',
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.seriesType, 'standard');

    // Their own edit can change it, and null reverts it.
    let edited = await agent
      .put(`/request/${res.body.id}`)
      .send({ seasons: [1], seriesType: 'anime' });
    assert.strictEqual(edited.status, 200);
    assert.strictEqual(edited.body.seriesType, 'anime');
    edited = await agent
      .put(`/request/${res.body.id}`)
      .send({ seasons: [1], seriesType: null });
    assert.strictEqual(edited.body.seriesType, null);
    // Omitted, it stays unchanged.
    await agent
      .put(`/request/${res.body.id}`)
      .send({ seasons: [1], seriesType: 'anime' });
    edited = await agent.put(`/request/${res.body.id}`).send({ seasons: [1] });
    assert.strictEqual(edited.body.seriesType, 'anime');
  });

  it("keeps a rule's series type off a title set otherwise", async () => {
    await getRepository(OverrideRule).save(
      new OverrideRule({
        sonarrServiceId: 0,
        genre: '16',
        language: 'ko',
        seriesType: 'anime',
      })
    );
    await getRepository(Media).save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId: KOREAN_ANIMATION,
        animeSetting: false,
      })
    );
    const agent = await friendWith(Permission.REQUEST);
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: KOREAN_ANIMATION,
      seasons: [1],
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.seriesType, null);
  });

  it("goes by the title's own anime setting over detection for rules", async () => {
    await getRepository(OverrideRule).save(
      new OverrideRule({
        sonarrServiceId: 0,
        genre: '16',
        rootFolder: '/cartoons',
      })
    );
    await getRepository(Media).save([
      new Media({
        mediaType: MediaType.TV,
        tmdbId: KOREAN_ANIMATION,
        animeSetting: true,
      }),
      new Media({
        mediaType: MediaType.TV,
        tmdbId: JAPANESE_ANIMATION,
        animeSetting: false,
      }),
    ]);
    const agent = await friendWith(Permission.REQUEST);
    // Marked anime: anime settings apply, not the ordinary rule.
    let res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: KOREAN_ANIMATION,
      seasons: [1],
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, null);
    // Marked not anime: the ordinary rule applies.
    res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: JAPANESE_ANIMATION,
      seasons: [1],
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/cartoons');
  });
});

describe('anime movies', () => {
  const ANIMATION = { id: 16, name: 'Animation' };
  // Japanese animation without TMDB's anime keyword, like Lantern Drift.
  const JAPANESE_ANIMATION = 99100;
  const FRENCH_ANIMATION = 99101;
  movieDetails.set(JAPANESE_ANIMATION, {
    genres: [ANIMATION],
    original_language: 'ja',
    release_date: '2001-07-20',
  });
  movieDetails.set(FRENCH_ANIMATION, {
    genres: [ANIMATION],
    original_language: 'fr',
    release_date: '2016-06-29',
  });

  async function friendWith(permissions: number) {
    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'friend@seerr.dev' },
    });
    friend.permissions = permissions;
    await userRepo.save(friend);
    return loginAs('friend@seerr.dev', 'test1234');
  }

  beforeEach(() => {
    configureRadarr([
      {
        id: 0,
        isDefault: true,
        is4k: false,
        activeAnimeDirectory: '/anime-movies',
        activeAnimeProfileId: 9,
      },
    ]);
    getSettings().sonarr = [];
  });

  it("gives a movie request a Radarr rule's anime choice", async () => {
    await getRepository(OverrideRule).save(
      new OverrideRule({
        radarrServiceId: 0,
        genre: '16',
        language: 'fr',
        seriesType: 'anime',
      })
    );
    const agent = await friendWith(Permission.REQUEST);
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: FRENCH_ANIMATION,
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.seriesType, 'anime');
  });

  it('leaves anime to the anime settings, not an ordinary rule, once the server has them', async () => {
    await getRepository(OverrideRule).save(
      new OverrideRule({
        radarrServiceId: 0,
        genre: '16',
        rootFolder: '/cartoons',
      })
    );
    let agent = await friendWith(Permission.REQUEST);
    let res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: JAPANESE_ANIMATION,
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, null);
    await getRepository(MediaRequest).delete({ id: res.body.id });

    // A server without anime settings follows its rules.
    configureRadarr([{ id: 0, isDefault: true, is4k: false }]);
    agent = await friendWith(Permission.REQUEST);
    res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: JAPANESE_ANIMATION,
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/cartoons');
  });

  it('takes anime or not as anyone ticks it on a movie request', async (t) => {
    t.mock.method(
      MediaRequestSubscriber.prototype,
      'sendToRadarr',
      async () => undefined
    );
    const agent = await friendWith(Permission.REQUEST);
    let res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: FRENCH_ANIMATION,
      seriesType: 'anime',
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.seriesType, 'anime');
    // Movies have no daily type.
    res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: JAPANESE_ANIMATION,
      seriesType: 'daily',
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.seriesType, null);
  });

  it('sends anime to Radarr with the anime folder and profile, and the rest as usual', async () => {
    const added: RadarrMovieOptions[] = [];
    Object.defineProperty(RadarrAPI.prototype, 'addMovie', {
      configurable: true,
      set() {},
      get() {
        return async (options: RadarrMovieOptions) => {
          added.push(options);
          return { id: added.length, titleSlug: `movie-${added.length}` };
        };
      },
    });
    configureRadarr([
      {
        id: 0,
        isDefault: true,
        is4k: false,
        tags: [1],
        activeAnimeDirectory: '/anime-movies',
        activeAnimeProfileId: 9,
        animeTags: [4],
      },
    ]);
    const agent = await friendWith(
      Permission.REQUEST | Permission.MANAGE_REQUESTS
    );
    for (const mediaId of [JAPANESE_ANIMATION, FRENCH_ANIMATION]) {
      const res = await agent
        .post('/request')
        .send({ mediaType: MediaType.MOVIE, mediaId });
      assert.strictEqual(res.status, 201);
    }
    assert.deepStrictEqual(
      added.map((a) => [
        a.tmdbId,
        a.rootFolderPath,
        a.qualityProfileId,
        a.tags,
      ]),
      [
        [JAPANESE_ANIMATION, '/anime-movies', 9, [4]],
        [FRENCH_ANIMATION, '/movies', 1, [1]],
      ]
    );
  });

  it('sends a movie as its own anime setting says, over detection', async () => {
    const added: RadarrMovieOptions[] = [];
    Object.defineProperty(RadarrAPI.prototype, 'addMovie', {
      configurable: true,
      set() {},
      get() {
        return async (options: RadarrMovieOptions) => {
          added.push(options);
          return { id: added.length, titleSlug: `movie-${added.length}` };
        };
      },
    });
    await getRepository(Media).save([
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: JAPANESE_ANIMATION,
        animeSetting: false,
      }),
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: FRENCH_ANIMATION,
        animeSetting: true,
      }),
    ]);
    const agent = await friendWith(
      Permission.REQUEST | Permission.MANAGE_REQUESTS
    );
    for (const mediaId of [JAPANESE_ANIMATION, FRENCH_ANIMATION]) {
      const res = await agent
        .post('/request')
        .send({ mediaType: MediaType.MOVIE, mediaId });
      assert.strictEqual(res.status, 201);
    }
    // Sent in the background, once each request is saved.
    for (let i = 0; i < 100 && added.length < 2; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.deepStrictEqual(
      [...added]
        .sort(
          (a, b) =>
            Number(a.tmdbId === FRENCH_ANIMATION) -
            Number(b.tmdbId === FRENCH_ANIMATION)
        )
        .map((a) => [a.tmdbId, a.rootFolderPath, a.qualityProfileId]),
      [
        [JAPANESE_ANIMATION, '/movies', 1],
        [FRENCH_ANIMATION, '/anime-movies', 9],
      ]
    );
  });
});

describe('default quality profiles and folders by profile', () => {
  const ANIMATION = { id: 16, name: 'Animation' };
  const GLASSWING = 99200;
  const LANTERN_SONG = 99201;
  const HARBOUR_LIGHTS = 99202;
  movieDetails.set(HARBOUR_LIGHTS, {
    genres: [{ id: 99, name: 'Documentary' }],
    original_language: 'en',
    release_date: '2012-02-03',
  });
  movieDetails.set(GLASSWING, {
    genres: [],
    original_language: 'en',
    release_date: '2019-04-12',
  });
  movieDetails.set(LANTERN_SONG, {
    genres: [ANIMATION],
    original_language: 'ja',
    release_date: '2003-08-01',
  });

  let added: RadarrMovieOptions[];

  /** The friend, with these permissions and saved profiles, signed in. */
  async function friendWith(
    permissions: number,
    defaultProfiles: UserSettings['defaultProfiles'] = []
  ) {
    const userRepo = getRepository(User);
    const friend = await userRepo.findOneOrFail({
      where: { email: 'friend@seerr.dev' },
    });
    friend.permissions = permissions;
    friend.settings = Object.assign(
      friend.settings ?? new UserSettings({ user: friend }),
      { defaultProfiles }
    );
    await userRepo.save(friend);
    return loginAs('friend@seerr.dev', 'test1234');
  }

  const sent = () =>
    added.map((a) => [a.tmdbId, a.qualityProfileId, a.rootFolderPath]);

  beforeEach(() => {
    added = [];
    Object.defineProperty(RadarrAPI.prototype, 'addMovie', {
      configurable: true,
      set() {},
      get() {
        return async (options: RadarrMovieOptions) => {
          added.push(options);
          return { id: added.length, titleSlug: `movie-${added.length}` };
        };
      },
    });
    Object.defineProperty(RadarrAPI.prototype, 'getProfiles', {
      configurable: true,
      set() {},
      get() {
        return async () => [
          { id: 1, name: 'Any' },
          { id: 5, name: 'Ultra' },
          { id: 9, name: 'Anime' },
          { id: 12, name: 'Anime Ultra' },
        ];
      },
    });
    configureRadarr([
      {
        id: 0,
        isDefault: true,
        is4k: false,
        activeAnimeDirectory: '/anime-movies',
        activeAnimeProfileId: 9,
      },
    ]);
    getSettings().sonarr = [];
  });

  const advanced =
    Permission.REQUEST | Permission.REQUEST_ADVANCED | Permission.AUTO_APPROVE;

  it("sends a request without a profile with the requester's saved one", async () => {
    const agent = await friendWith(advanced, [
      { service: 'radarr', serverId: 0, profileId: 5 },
      { service: 'radarr', serverId: 0, anime: true, profileId: 12 },
    ]);
    for (const mediaId of [GLASSWING, LANTERN_SONG]) {
      const res = await agent
        .post('/request')
        .send({ mediaType: MediaType.MOVIE, mediaId });
      assert.strictEqual(res.status, 201);
    }

    assert.deepStrictEqual(sent(), [
      [GLASSWING, 5, '/movies'],
      [LANTERN_SONG, 12, '/anime-movies'],
    ]);
  });

  it("uses the server's profile when the saved one is gone or not theirs to choose", async () => {
    let agent = await friendWith(advanced, [
      { service: 'radarr', serverId: 0, profileId: 404 },
    ]);
    let res = await agent
      .post('/request')
      .send({ mediaType: MediaType.MOVIE, mediaId: GLASSWING });
    assert.strictEqual(res.status, 201);

    agent = await friendWith(Permission.REQUEST | Permission.AUTO_APPROVE, [
      { service: 'radarr', serverId: 0, anime: true, profileId: 12 },
    ]);
    res = await agent
      .post('/request')
      .send({ mediaType: MediaType.MOVIE, mediaId: LANTERN_SONG });
    assert.strictEqual(res.status, 201);

    assert.deepStrictEqual(sent(), [
      [GLASSWING, 1, '/movies'],
      [LANTERN_SONG, 9, '/anime-movies'],
    ]);
  });

  it('sends a profile to its mapped folder when the request names none', async () => {
    getSettings().radarr[0].profileFolders = [
      { profileId: 5, rootFolder: '/ultra' },
    ];
    const agent = await friendWith(advanced, [
      { service: 'radarr', serverId: 0, profileId: 5 },
    ]);
    const res = await agent
      .post('/request')
      .send({ mediaType: MediaType.MOVIE, mediaId: GLASSWING });
    assert.strictEqual(res.status, 201);

    assert.deepStrictEqual(sent(), [[GLASSWING, 5, '/ultra']]);
  });

  /** Approves a request as an admin, which sends it. */
  const approve = async (id: number) => {
    const admin = await loginAs('admin@seerr.dev', 'test1234');
    assert.strictEqual(
      (await admin.post(`/request/${id}/approve`)).status,
      200
    );
    // On Postgres it can still be sending after the reply.
    for (let i = 0; i < 100 && !added.length; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };

  it('puts a mapped profile in its folder over the one someone else picked', async () => {
    getSettings().radarr[0].profileFolders = [
      { profileId: 5, rootFolder: '/ultra' },
    ];
    const agent = await friendWith(
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    let res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: GLASSWING,
      profileId: 5,
      rootFolder: '/movies',
    });
    assert.strictEqual(res.status, 201);
    assert.notStrictEqual(res.body.rootFolder, '/movies');

    // Edited back to another folder, it stays in the mapped one.
    res = await agent.put(`/request/${res.body.id}`).send({
      mediaType: MediaType.MOVIE,
      profileId: 5,
      rootFolder: '/movies',
    });
    assert.strictEqual(res.status, 200);
    assert.notStrictEqual(res.body.rootFolder, '/movies');

    await approve(res.body.id);
    assert.deepStrictEqual(sent(), [[GLASSWING, 5, '/ultra']]);
  });

  it('follows the mapping for a folder picked without a profile', async () => {
    getSettings().radarr[0].profileFolders = [
      { profileId: 1, rootFolder: '/standard' },
    ];
    const agent = await friendWith(advanced);
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: GLASSWING,
      rootFolder: '/movies',
    });
    assert.strictEqual(res.status, 201);
    assert.deepStrictEqual(sent(), [[GLASSWING, 1, '/standard']]);
  });

  describe('left as the request window filled them in', () => {
    const untouched = {
      mediaType: MediaType.MOVIE,
      mediaId: GLASSWING,
      serverId: 0,
      profileId: 1,
      rootFolder: '/movies',
      tags: [],
    };
    const optionsOf = ({
      profileId,
      rootFolder,
      tags,
    }: Pick<MediaRequest, 'profileId' | 'rootFolder' | 'tags'>) => ({
      profileId,
      rootFolder,
      tags,
    });
    const none = { profileId: null, rootFolder: null, tags: null };

    it('follow the title being set as anime before it is sent', async () => {
      const agent = await friendWith(
        Permission.REQUEST | Permission.REQUEST_ADVANCED
      );
      const res = await agent.post('/request').send(untouched);
      assert.strictEqual(res.status, 201);
      assert.deepStrictEqual(optionsOf(res.body), none);

      await getRepository(Media).update(res.body.media.id, {
        animeSetting: true,
      });
      await approve(res.body.id);
      assert.deepStrictEqual(sent(), [[GLASSWING, 9, '/anime-movies']]);
    });

    it('follow a change of the server’s defaults, after an edit too', async () => {
      const agent = await friendWith(
        Permission.REQUEST | Permission.REQUEST_ADVANCED
      );
      const { body } = await agent
        .post('/request')
        .send({ ...untouched, profileId: 5 });
      assert.strictEqual(body.profileId, 5);

      const res = await agent.put(`/request/${body.id}`).send(untouched);
      assert.strictEqual(res.status, 200);
      assert.deepStrictEqual(optionsOf(res.body), none);

      Object.assign(getSettings().radarr[0], {
        activeProfileId: 5,
        activeDirectory: '/new-movies',
      });
      await approve(body.id);
      assert.deepStrictEqual(sent(), [[GLASSWING, 5, '/new-movies']]);
    });

    it('stay when they were picked over a rule, or by one', async () => {
      const agent = await friendWith(
        Permission.REQUEST | Permission.REQUEST_ADVANCED
      );
      await getRepository(OverrideRule).save(
        new OverrideRule({
          radarrServiceId: 0,
          genre: '99',
          profileId: 5,
          rootFolder: '/documentaries',
          tags: '3',
        })
      );
      const { body } = await agent
        .post('/request')
        .send({ ...untouched, mediaId: HARBOUR_LIGHTS });
      const { profileId, rootFolder, tags } = untouched;
      assert.deepStrictEqual(optionsOf(body), { profileId, rootFolder, tags });

      const res = await agent
        .put(`/request/${body.id}`)
        .send({ ...untouched, profileId: 5, tags: [3] });
      assert.deepStrictEqual(optionsOf(res.body), {
        profileId: 5,
        rootFolder,
        tags: [3],
      });
    });

    it('leave a folder a manager picked, when the requester edits', async () => {
      configureSonarr([
        {
          id: 0,
          isDefault: true,
          is4k: false,
          profileFolders: [{ profileId: 5, rootFolder: '/ultra' }],
        },
      ]);
      const agent = await friendWith(Permission.REQUEST);
      const { id } = await seedTvRequest(
        await getRepository(User).findOneByOrFail({
          email: 'friend@seerr.dev',
        }),
        [1]
      );
      await getRepository(MediaRequest).update(id, {
        profileId: 5,
        rootFolder: '/picked',
      });

      const res = await agent
        .put(`/request/${id}`)
        .send({ mediaType: MediaType.TV, seasons: [1, 2] });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.rootFolder, '/picked');
    });

    it('keep what an edit leaves out', async () => {
      configureRadarr([
        { id: 0, isDefault: true, is4k: false },
        {
          id: 1,
          isDefault: false,
          is4k: false,
          profileFolders: [{ profileId: 5, rootFolder: '/second' }],
        },
      ]);
      const agent = await friendWith(
        Permission.REQUEST | Permission.REQUEST_ADVANCED
      );
      const { body } = await agent
        .post('/request')
        .send({ ...untouched, serverId: 1, profileId: 5, tags: [7] });

      const res = await agent
        .put(`/request/${body.id}`)
        .send({ mediaType: MediaType.MOVIE, rootFolder: '/elsewhere' });
      assert.strictEqual(res.body.serverId, 1);
      assert.strictEqual(res.body.profileId, 5);
      assert.deepStrictEqual(res.body.tags, [7]);
      // Its own server's mapping holds, not the default server's.
      assert.strictEqual(res.body.rootFolder, null);
    });
  });

  it("keeps a request manager's own folder, but not a rule's for a mapped profile", async () => {
    getSettings().radarr[0].profileFolders = [
      { profileId: 5, rootFolder: '/ultra' },
    ];
    let agent = await friendWith(
      Permission.REQUEST | Permission.MANAGE_REQUESTS
    );
    let res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: GLASSWING,
      profileId: 5,
      rootFolder: '/movies',
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.rootFolder, '/movies');

    const friendId = await userIdOf('friend@seerr.dev');
    await getRepository(OverrideRule).save([
      new OverrideRule({
        radarrServiceId: 0,
        users: String(friendId),
        genre: '99',
        profileId: 5,
        rootFolder: '/documentaries',
      }),
    ]);
    agent = await friendWith(Permission.REQUEST);
    res = await agent
      .post('/request')
      .send({ mediaType: MediaType.MOVIE, mediaId: HARBOUR_LIGHTS });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.profileId, 5);
    // The rule's profile is mapped, so its folder gives way.
    assert.strictEqual(res.body.rootFolder, '/ultra');
  });

  it('changes nothing until a mapping is set', async () => {
    const agent = await friendWith(
      Permission.REQUEST | Permission.REQUEST_ADVANCED
    );
    const res = await agent.post('/request').send({
      mediaType: MediaType.MOVIE,
      mediaId: GLASSWING,
      profileId: 5,
      rootFolder: '/movies',
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.profileId, 5);
    await approve(res.body.id);
    assert.deepStrictEqual(sent(), [[GLASSWING, 5, '/movies']]);
  });
});

describe('requests for a blocklisted title', () => {
  // A request created before its title was blocklisted.
  async function seedBlocklisted(status: MediaRequestStatus) {
    const seeded = await seedRequest(status);
    await getRepository(Media).update(seeded.media.id, {
      status: MediaStatus.BLOCKLISTED,
      status4k: MediaStatus.BLOCKLISTED,
    });
    return seeded;
  }

  const mediaStatusOf = async (id: number) =>
    (await getRepository(Media).findOneOrFail({ where: { id } })).status;

  it('refuses to approve one, and sends nothing to Radarr', async (t) => {
    const sendToRadarr = t.mock.method(
      MediaRequestSubscriber.prototype,
      'sendToRadarr',
      async () => undefined
    );
    const pending = await seedBlocklisted(MediaRequestStatus.PENDING);
    // Creating the request checked it once and found it pending.
    sendToRadarr.mock.resetCalls();
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${pending.id}/approve`);

    assert.strictEqual(res.status, 409);
    assert.match(res.body.message, /blocklisted/i);
    assert.strictEqual(sendToRadarr.mock.callCount(), 0);
    const persisted = await getRepository(MediaRequest).findOneOrFail({
      where: { id: pending.id },
    });
    assert.strictEqual(persisted.status, MediaRequestStatus.PENDING);
    assert.strictEqual(
      await mediaStatusOf(pending.media.id),
      MediaStatus.BLOCKLISTED
    );
  });

  it('refuses to retry one', async () => {
    const failed = await seedBlocklisted(MediaRequestStatus.FAILED);
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${failed.id}/retry`);

    assert.strictEqual(res.status, 409);
    const persisted = await getRepository(MediaRequest).findOneOrFail({
      where: { id: failed.id },
    });
    assert.strictEqual(persisted.status, MediaRequestStatus.FAILED);
  });

  it('keeps the title blocklisted when one is declined or deleted', async () => {
    const pending = await seedBlocklisted(MediaRequestStatus.PENDING);
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const declined = await admin.post(`/request/${pending.id}/decline`);
    assert.strictEqual(declined.status, 200);
    assert.strictEqual(
      await mediaStatusOf(pending.media.id),
      MediaStatus.BLOCKLISTED
    );

    const deleted = await admin.delete(`/request/${pending.id}`);
    assert.strictEqual(deleted.status, 204);
    assert.strictEqual(
      await mediaStatusOf(pending.media.id),
      MediaStatus.BLOCKLISTED
    );
  });

  it('never sends an approved one to Radarr', async () => {
    const added: RadarrMovieOptions[] = [];
    Object.defineProperty(RadarrAPI.prototype, 'addMovie', {
      configurable: true,
      set() {},
      get() {
        return async (options: RadarrMovieOptions) => {
          added.push(options);
          return { id: 1, titleSlug: 'movie-1' };
        };
      },
    });
    configureRadarr([{ id: 0, isDefault: true, is4k: false }]);
    movieDetails.set(54321, {
      genres: [],
      original_language: 'en',
      release_date: '2020-01-01',
    });
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 54321,
        status: MediaStatus.BLOCKLISTED,
        status4k: MediaStatus.BLOCKLISTED,
      })
    );

    await getRepository(MediaRequest).save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy: await getRepository(User).findOneOrFail({
          where: { email: 'friend@seerr.dev' },
        }),
        is4k: false,
      })
    );

    assert.deepStrictEqual(added, []);
    assert.strictEqual(await mediaStatusOf(media.id), MediaStatus.BLOCKLISTED);
  });

  it('refuses a new request when only the 4K copy is blocklisted', async () => {
    await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 54322,
        status: MediaStatus.UNKNOWN,
        status4k: MediaStatus.BLOCKLISTED,
      })
    );
    const agent = await loginAs('friend@seerr.dev', 'test1234');

    const res = await agent
      .post('/request')
      .send({ mediaType: MediaType.MOVIE, mediaId: 54322 });

    assert.strictEqual(res.status, 403);
    assert.strictEqual(await getRepository(MediaRequest).count(), 0);
  });
});

describe('retrying a failed request', () => {
  it('lets a second failure be reported', async (t) => {
    t.mock.method(
      MediaRequestSubscriber.prototype,
      'sendToRadarr',
      async () => undefined
    );
    const failed = await seedRequest(MediaRequestStatus.FAILED);
    // The first failure was reported.
    assert.ok(await claimDelivery(failed.id, Notification.MEDIA_FAILED));
    const admin = await loginAs('admin@seerr.dev', 'test1234');

    const res = await admin.post(`/request/${failed.id}/retry`);

    assert.strictEqual(res.status, 200);
    assert.strictEqual(
      await hasDelivery(failed.id, Notification.MEDIA_FAILED),
      false
    );
  });
});

describe('GET /request/count', () => {
  it('counts only their own requests for someone who may not view others', async () => {
    await seedRequest();
    const userRepo = getRepository(User);
    const admin = await userRepo.findOneByOrFail({ email: 'admin@seerr.dev' });
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 67890,
        status: MediaStatus.UNKNOWN,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    await getRepository(MediaRequest).save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.PENDING,
        media,
        requestedBy: admin,
        is4k: false,
      })
    );

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const own = await agent.get('/request/count');
    assert.strictEqual(own.status, 200);
    assert.strictEqual(own.body.total, 1);
    assert.strictEqual(own.body.pending, 1);
    assert.strictEqual(own.body.movie, 1);

    await userRepo.update(
      { email: 'friend@seerr.dev' },
      { permissions: Permission.REQUEST | Permission.REQUEST_VIEW }
    );
    const viewer = await agent.get('/request/count');
    assert.strictEqual(viewer.body.total, 2);
    assert.strictEqual(viewer.body.pending, 2);

    const manager = await (
      await loginAs('admin@seerr.dev', 'test1234')
    ).get('/request/count');
    assert.strictEqual(manager.body.total, 2);
  });

  it('counts each kind and status, by the standard or 4K copy asked for', async () => {
    const admin = await getRepository(User).findOneByOrFail({
      email: 'admin@seerr.dev',
    });
    const { APPROVED, COMPLETED, DECLINED, FAILED } = MediaRequestStatus;
    const { AVAILABLE, PROCESSING } = MediaStatus;
    // Kind, request status, 4K, then the title's standard and 4K status.
    const rows = [
      [MediaType.MOVIE, APPROVED, false, AVAILABLE, PROCESSING],
      [MediaType.MOVIE, APPROVED, true, AVAILABLE, PROCESSING],
      [MediaType.TV, APPROVED, true, PROCESSING, AVAILABLE],
      [MediaType.TV, APPROVED, false, PROCESSING, AVAILABLE],
      [MediaType.TV, COMPLETED, false, AVAILABLE, AVAILABLE],
      [MediaType.MOVIE, DECLINED, false, PROCESSING, PROCESSING],
      [MediaType.MOVIE, FAILED, false, PROCESSING, PROCESSING],
    ] as const;
    for (const [i, [type, status, is4k, here, here4k]] of rows.entries()) {
      const media = await getRepository(Media).save(
        new Media({
          mediaType: type,
          tmdbId: 88000 + i,
          status: here,
          status4k: here4k,
        })
      );
      const added = await getRepository(MediaRequest).insert({
        type,
        status: MediaRequestStatus.PENDING,
        is4k,
        media,
        requestedBy: admin,
      });
      // Set without what follows an approval, which would move it on.
      await dataSource.query(
        `UPDATE media_request SET status = ${status} WHERE id = ${added.identifiers[0].id}`
      );
    }
    const agent = await loginAs('admin@seerr.dev', 'test1234');
    const { body } = await agent.get('/request/count');
    assert.deepStrictEqual(body, {
      total: 7,
      movie: 4,
      tv: 3,
      music: 0,
      pending: 0,
      approved: 4,
      declined: 1,
      processing: 2,
      available: 2,
      completed: 1,
    });
  });
});

describe('seasons and series ids asked for', () => {
  const GLASSWING = 67951;
  const listing = (seasons: number[], tvdbId?: number) =>
    showDetails.set(GLASSWING, {
      genres: [],
      original_language: 'en',
      seasons: seasons.map((n) => ({ season_number: n, episode_count: 8 })),
      external_ids: tvdbId ? { tvdb_id: tvdbId } : {},
    } as never);

  it('stores each edited season once, and only seasons the series has', async () => {
    listing([1, 2, 3]);
    const owner = await seedUser('friend@seerr.dev');
    const mediaRequest = await seedTvRequest(owner, [1], { tmdbId: GLASSWING });

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2, 2, 2, 99],
    });

    assert.strictEqual(res.status, 200);
    const saved = await getRepository(MediaRequest).findOneOrFail({
      where: { id: mediaRequest.id },
    });
    assert.deepStrictEqual(
      saved.seasons.map((s) => s.seasonNumber).sort((a, b) => a - b),
      [1, 2]
    );
    showDetails.delete(GLASSWING);
  });

  it('counts a season added to an older request towards the quota from then', async () => {
    listing([1, 2, 3]);
    const owner = await seedUser('friend@seerr.dev', {
      tvQuotaLimit: 3,
      tvQuotaDays: 7,
    });
    const long = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const mediaRequest = await getRepository(MediaRequest).save(
      new MediaRequest({
        type: MediaType.TV,
        status: MediaRequestStatus.PENDING,
        media: await seedTvMedia(GLASSWING),
        requestedBy: owner,
        is4k: false,
        createdAt: long,
        seasons: [
          new SeasonRequest({
            seasonNumber: 1,
            status: MediaRequestStatus.PENDING,
            createdAt: long,
          }),
        ],
      })
    );
    assert.strictEqual((await owner.getQuota()).tv.used, 0);

    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.put(`/request/${mediaRequest.id}`).send({
      mediaType: MediaType.TV,
      seasons: [1, 2],
    });

    assert.strictEqual(res.status, 200);
    assert.strictEqual((await owner.getQuota()).tv.used, 1);
    await getRepository(MediaRequest).delete(mediaRequest.id);
    showDetails.delete(GLASSWING);
  });

  it('requests each season once, only those the series has, under the series’ own TVDB id', async () => {
    getSettings().sonarr = [];
    listing([1, 2], 81001);
    showDetails.set(GLASSWING + 1, showDetails.get(GLASSWING)!);
    await seedUser('friend@seerr.dev');
    const agent = await loginAs('friend@seerr.dev', 'test1234');
    const res = await agent.post('/request').send({
      mediaType: MediaType.TV,
      mediaId: GLASSWING + 1,
      seasons: [1, 1, 1, 7],
      tvdbId: 81002,
    });
    showDetails.delete(GLASSWING);
    showDetails.delete(GLASSWING + 1);
    assert.strictEqual(res.status, 201, JSON.stringify(res.body));
    assert.deepStrictEqual(
      res.body.seasons.map((s: { seasonNumber: number }) => s.seasonNumber),
      [1]
    );
    assert.strictEqual(res.body.media.tvdbId, 81001);
  });
});
