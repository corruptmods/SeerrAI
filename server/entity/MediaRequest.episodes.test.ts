import SonarrAPI from '@server/api/servarr/sonarr';
import TheMovieDb from '@server/api/themoviedb';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Episode from '@server/entity/Episode';
import Media from '@server/entity/Media';
import {
  MediaRequest,
  NoSeasonsAvailableError,
} from '@server/entity/MediaRequest';
import Season from '@server/entity/Season';
import SeasonRequest from '@server/entity/SeasonRequest';
import { User } from '@server/entity/User';
import { completeEpisodeRequests } from '@server/lib/episodeRequests';
import { Permission } from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

/*
 * Requests for single episodes: each covers only its own episodes, and is
 * done once those are here, not when the season is.
 */

setupTestDb();

const TMDB = 7300;
let requester: User;

const stub = (proto: object, name: string, value: unknown) =>
  Object.defineProperty(proto, name, {
    configurable: true,
    set() {},
    get() {
      return async () => value;
    },
  });

beforeEach(async () => {
  mock.method(MediaRequest, 'sendNotification', async () => true);
  getSettings().main.partialRequestsEnabled = true;
  getSettings().sonarr = [];
  stub(TheMovieDb.prototype, 'getTvShow', {
    id: TMDB,
    name: 'Glasswing',
    first_air_date: '2021-04-01',
    external_ids: { tvdb_id: 8300 },
    seasons: [
      { season_number: 1, episode_count: 8 },
      { season_number: 2, episode_count: 8 },
    ],
    keywords: { results: [] },
    genres: [],
  });
  stub(SonarrAPI.prototype, 'getEpisodes', []);
  requester = await getRepository(User).save(
    new User({
      email: 'episodes@example.invalid',
      permissions: Permission.REQUEST,
      avatar: '',
    })
  );
});

afterEach(() => mock.restoreAll());

const ask = (episodes?: number[]) =>
  MediaRequest.request(
    {
      mediaId: TMDB,
      mediaType: MediaType.TV,
      seasons: [1],
      is4k: false,
      ...(episodes && { episodes: { 1: episodes } }),
    } as never,
    requester
  );

const asked = async (id: number) =>
  (
    await getRepository(MediaRequest).findOneOrFail({ where: { id } })
  ).seasons.map((s) => (s.episodes ?? []).map((e) => e.episodeNumber).sort());

const approved = async (id: number) => {
  await getRepository(MediaRequest).update(id, {
    status: MediaRequestStatus.APPROVED,
  });
  await getRepository(SeasonRequest).update(
    { request: { id } },
    { status: MediaRequestStatus.APPROVED }
  );
};

const arrives = async (numbers: number[], status = MediaStatus.AVAILABLE) => {
  const media = await getRepository(Media).findOneOrFail({
    where: { tmdbId: TMDB },
  });
  let season = await getRepository(Season).findOne({
    where: { media: { id: media.id }, seasonNumber: 1 },
  });
  season ??= await getRepository(Season).save(
    new Season({
      seasonNumber: 1,
      status: MediaStatus.PARTIALLY_AVAILABLE,
      status4k: MediaStatus.UNKNOWN,
      media: Promise.resolve(media),
    })
  );
  for (const episodeNumber of numbers) {
    await getRepository(Episode).save(
      new Episode({
        episodeNumber,
        status,
        season: Promise.resolve(season),
      } as never)
    );
  }
};

describe('requesting single episodes', () => {
  it('leaves the season open for its other episodes, and for the whole of it', async () => {
    await ask([2]);
    const next = await ask([2, 3]);
    assert.deepEqual(await asked(next.id), [[3]], 'only what is not asked yet');
    await assert.rejects(ask([2, 3]), NoSeasonsAvailableError);
    const whole = await ask();
    assert.deepEqual(await asked(whole.id), [[]], 'the whole season');
    await assert.rejects(ask([5]), NoSeasonsAvailableError);
  });

  it('is done once its episodes are here, not the season', async () => {
    const first = await ask([2]);
    const second = await ask([3]);
    await approved(first.id);
    await approved(second.id);
    await arrives([2]);
    await completeEpisodeRequests();
    const status = async (id: number) =>
      (await getRepository(MediaRequest).findOneByOrFail({ id })).status;
    assert.equal(await status(first.id), MediaRequestStatus.COMPLETED);
    assert.equal(await status(second.id), MediaRequestStatus.APPROVED);
    // The season is partly here through it: the rest can still be asked for.
    const more = await ask([4]);
    assert.deepEqual(await asked(more.id), [[4]]);
  });

  it('is left waiting while an episode it named is missing', async () => {
    const request = await ask([2, 3]);
    await approved(request.id);
    await arrives([2]);
    await arrives([3], MediaStatus.UNKNOWN);
    await completeEpisodeRequests();
    const now = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(now.status, MediaRequestStatus.APPROVED);
  });
});

describe('approving a series request with a season that arrived meanwhile', () => {
  it('keeps that season completed', async () => {
    const request = await MediaRequest.request(
      {
        mediaId: TMDB,
        mediaType: MediaType.TV,
        seasons: [1, 2],
        is4k: false,
      } as never,
      requester
    );
    const repo = getRepository(MediaRequest);
    const pending = await repo.findOneOrFail({ where: { id: request.id } });
    const first = pending.seasons.find((s) => s.seasonNumber === 1);
    await getRepository(SeasonRequest).update(first?.id as number, {
      status: MediaRequestStatus.COMPLETED,
    });
    const again = await repo.findOneOrFail({
      where: { id: request.id },
      relations: { media: true, requestedBy: true },
    });
    again.status = MediaRequestStatus.APPROVED;
    await repo.save(again);
    const saved = await repo.findOneOrFail({ where: { id: request.id } });
    assert.deepEqual(
      saved.seasons
        .sort((a, b) => a.seasonNumber - b.seasonNumber)
        .map((s) => s.status),
      [MediaRequestStatus.COMPLETED, MediaRequestStatus.APPROVED]
    );
  });
});

describe('declining a request for a film that is here', () => {
  it('leaves the film available', async () => {
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: 7301,
        mediaType: MediaType.MOVIE,
        status: MediaStatus.PENDING,
      })
    );
    const repo = getRepository(MediaRequest);
    const request = await repo.save(
      new MediaRequest({
        type: MediaType.MOVIE,
        media,
        requestedBy: requester,
        status: MediaRequestStatus.PENDING,
        is4k: false,
      })
    );
    await getRepository(Media).update(media.id, {
      status: MediaStatus.AVAILABLE,
    });
    const loaded = await repo.findOneOrFail({
      where: { id: request.id },
      relations: { media: true, requestedBy: true },
    });
    loaded.status = MediaRequestStatus.DECLINED;
    await repo.save(loaded);
    const now = await getRepository(Media).findOneByOrFail({ id: media.id });
    assert.equal(now.status, MediaStatus.AVAILABLE);
  });
});
