import type { AddSeriesOptions } from '@server/api/servarr/sonarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import TheMovieDb from '@server/api/themoviedb';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import Season from '@server/entity/Season';
import SeasonRequest from '@server/entity/SeasonRequest';
import { User } from '@server/entity/User';
import { UserSettings } from '@server/entity/UserSettings';
import { Permission } from '@server/lib/permissions';
import type { SonarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

/*
 * A series sent to Sonarr without a quality profile goes with the requester's
 * saved one (their anime one for anime), and to the folder that profile maps
 * to when the request names none.
 */

setupTestDb();

const stub = (proto: object, name: string, value: unknown) =>
  Object.defineProperty(proto, name, {
    configurable: true,
    set() {},
    get() {
      return typeof value === 'function' ? value : async () => value;
    },
  });

let added: AddSeriesOptions[];
let requester: User;

const series = (id: number, anime: boolean) => ({
  id,
  name: anime ? 'Lantern Song' : 'Harbour Lights',
  first_air_date: '2021-04-01',
  external_ids: { tvdb_id: id + 1000 },
  seasons: [{ season_number: 1, episode_count: 8 }],
  keywords: { results: [] },
  genres: anime ? [{ id: 16, name: 'Animation' }] : [],
  original_language: anime ? 'ja' : 'en',
  origin_country: [anime ? 'JP' : 'GB'],
});

const requestSeries = async (tmdbId: number, anime: boolean) => {
  stub(TheMovieDb.prototype, 'getTvShow', series(tmdbId, anime));
  await MediaRequest.request(
    { mediaId: tmdbId, mediaType: MediaType.TV, seasons: [1], is4k: false },
    requester
  );
  // Sending is not awaited by the request; give it a moment.
  await new Promise((resolve) => setTimeout(resolve, 300));
};

beforeEach(async () => {
  added = [];
  mock.method(MediaRequest, 'sendNotification', async () => true);
  stub(SonarrAPI.prototype, 'getTags', []);
  stub(SonarrAPI.prototype, 'getEpisodes', []);
  stub(SonarrAPI.prototype, 'getProfiles', [
    { id: 1, name: 'Any' },
    { id: 4, name: 'Ultra' },
    { id: 6, name: 'Anime' },
    { id: 8, name: 'Anime Ultra' },
  ]);
  stub(SonarrAPI.prototype, 'addSeries', async (options: AddSeriesOptions) => {
    added.push(options);
    return { id: added.length, titleSlug: `series-${added.length}` };
  });

  getSettings().sonarr = [
    {
      id: 0,
      name: 'Sonarr',
      hostname: 'sonarr.invalid',
      port: 8989,
      apiKey: 'x',
      useSsl: false,
      activeProfileId: 1,
      activeProfileName: 'Any',
      activeDirectory: '/tv',
      activeAnimeProfileId: 6,
      activeAnimeDirectory: '/anime',
      activeLanguageProfileId: 1,
      is4k: false,
      isDefault: true,
      enableSeasonFolders: true,
      syncEnabled: false,
      preventSearch: true,
      tags: [],
      tagRequests: false,
      animeTags: [],
      seriesType: 'standard',
      animeSeriesType: 'anime',
    } as unknown as SonarrSettings,
  ];

  requester = await getRepository(User).save(
    new User({
      email: 'glasswing@example.invalid',
      permissions:
        Permission.REQUEST |
        Permission.REQUEST_ADVANCED |
        Permission.AUTO_APPROVE,
      avatar: '',
    })
  );
  requester.settings = await getRepository(UserSettings).save(
    new UserSettings({
      user: requester,
      defaultProfiles: [
        { service: 'sonarr', serverId: 0, profileId: 4 },
        { service: 'sonarr', serverId: 0, anime: true, profileId: 8 },
      ],
    })
  );
});

afterEach(() => {
  mock.restoreAll();
  getSettings().sonarr = [];
});

describe('a series sent without a quality profile', () => {
  it("goes with the requester's saved profile, the anime one for anime", async () => {
    await requestSeries(77001, false);
    await requestSeries(77002, true);

    assert.deepEqual(
      added.map((a) => [a.tvdbid, a.profileId, a.rootFolderPath]),
      [
        [78001, 4, '/tv'],
        [78002, 8, '/anime'],
      ]
    );
  });

  it('goes to the folder its profile maps to', async () => {
    getSettings().sonarr[0].profileFolders = [
      { profileId: 4, rootFolder: '/tv-ultra' },
    ];

    await requestSeries(77003, false);

    assert.deepEqual(
      added.map((a) => [a.profileId, a.rootFolderPath]),
      [[4, '/tv-ultra']]
    );
  });

  it("goes with the server's profile once the saved one is gone", async () => {
    stub(SonarrAPI.prototype, 'getProfiles', [{ id: 1, name: 'Any' }]);

    await requestSeries(77004, false);

    assert.deepEqual(
      added.map((a) => [a.profileId, a.rootFolderPath]),
      [[1, '/tv']]
    );
  });
});

describe('a series that is available without the requested season', () => {
  it('still sends the season to Sonarr', async () => {
    // Sonarr never had season 2, so the scanner made no row for it.
    await getRepository(Media).save(
      new Media({
        tmdbId: 77005,
        tvdbId: 78005,
        mediaType: MediaType.TV,
        status: MediaStatus.AVAILABLE,
        seasons: [
          new Season({ seasonNumber: 1, status: MediaStatus.AVAILABLE }),
        ],
      })
    );
    stub(TheMovieDb.prototype, 'getTvShow', {
      ...series(77005, false),
      seasons: [
        { season_number: 1, episode_count: 8 },
        { season_number: 2, episode_count: 8 },
      ],
    });

    await MediaRequest.request(
      { mediaId: 77005, mediaType: MediaType.TV, seasons: [2], is4k: false },
      requester
    );
    await new Promise((resolve) => setTimeout(resolve, 300));

    assert.deepEqual(
      added.map((a) => [a.tvdbid, a.seasons]),
      [[78005, [2]]]
    );
  });
});

describe('a series TMDB has no TVDB ID for', () => {
  const noTvdb = (tmdbId: number) => ({
    ...series(tmdbId, false),
    external_ids: {},
  });

  it('is sent with the TVDB ID picked for it, though the title was known', async () => {
    // Known from an earlier declined request, without a TVDB ID.
    await getRepository(Media).save(
      new Media({
        tmdbId: 77010,
        mediaType: MediaType.TV,
        status: MediaStatus.UNKNOWN,
      })
    );
    stub(TheMovieDb.prototype, 'getTvShow', noTvdb(77010));
    stub(SonarrAPI.prototype, 'findTvdbIdByTmdbId', undefined);

    await MediaRequest.request(
      {
        mediaId: 77010,
        mediaType: MediaType.TV,
        seasons: [1],
        is4k: false,
        tvdbId: 78010,
      },
      requester
    );
    await new Promise((resolve) => setTimeout(resolve, 300));

    assert.deepEqual(
      added.map((a) => a.tvdbid),
      [78010]
    );
    const media = await getRepository(Media).findOneOrFail({
      where: { tmdbId: 77010 },
    });
    assert.equal(media.tvdbId, 78010);
  });

  it('is sent with the TVDB ID Sonarr finds by its TMDB ID', async () => {
    stub(TheMovieDb.prototype, 'getTvShow', noTvdb(77011));
    const asked: number[] = [];
    stub(SonarrAPI.prototype, 'findTvdbIdByTmdbId', async (id: number) => {
      asked.push(id);
      return 78011;
    });

    await MediaRequest.request(
      { mediaId: 77011, mediaType: MediaType.TV, seasons: [1], is4k: false },
      requester
    );
    await new Promise((resolve) => setTimeout(resolve, 300));

    assert.deepEqual(asked, [77011]);
    assert.deepEqual(
      added.map((a) => a.tvdbid),
      [78011]
    );
    const media = await getRepository(Media).findOneOrFail({
      where: { tmdbId: 77011 },
    });
    assert.equal(media.tvdbId, 78011);
  });

  it('shows as requested, not pending, when it can’t be sent at all', async () => {
    stub(TheMovieDb.prototype, 'getTvShow', noTvdb(77012));
    stub(SonarrAPI.prototype, 'findTvdbIdByTmdbId', undefined);

    await MediaRequest.request(
      { mediaId: 77012, mediaType: MediaType.TV, seasons: [1], is4k: false },
      requester
    );
    await new Promise((resolve) => setTimeout(resolve, 300));

    assert.deepEqual(added, []);
    const media = await getRepository(Media).findOneOrFail({
      where: { tmdbId: 77012 },
      relations: { requests: true },
    });
    assert.equal(media.requests[0].status, MediaRequestStatus.FAILED);
    assert.equal(media.status, MediaStatus.PROCESSING);
  });
});

describe('sending a request again', () => {
  const TMDB_ID = 880101;
  const sent = async (seasons: [number, MediaRequestStatus][]) => {
    stub(TheMovieDb.prototype, 'getTvShow', series(TMDB_ID, false));
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: TMDB_ID,
        tvdbId: TMDB_ID + 1000,
        mediaType: MediaType.TV,
        status: MediaStatus.PROCESSING,
      })
    );
    const requests = getRepository(MediaRequest);
    const { id } = await requests.save(
      new MediaRequest({
        media,
        type: MediaType.TV,
        status: MediaRequestStatus.FAILED,
        requestedBy: requester,
        is4k: false,
        seasons: seasons.map(
          ([seasonNumber, status]) =>
            new SeasonRequest({ seasonNumber, status })
        ),
      }),
      { listeners: false }
    );
    const request = await requests.findOneByOrFail({ id });
    request.status = MediaRequestStatus.APPROVED;
    await requests.save(request);
    await new Promise((resolve) => setTimeout(resolve, 300));
    return requests.findOneByOrFail({ id });
  };
  const { APPROVED, COMPLETED, FAILED } = MediaRequestStatus;

  it('leaves out the seasons that have come, which may be deleted since', async () => {
    await sent([
      [1, COMPLETED],
      [2, FAILED],
    ]);
    assert.deepEqual(
      added.map((options) => options.seasons),
      [[2]]
    );
  });

  it('sends nothing when all of them have come', async () => {
    const request = await sent([[1, COMPLETED]]);
    assert.equal(added.length, 0);
    assert.equal(request.status, COMPLETED);
    assert.notEqual(request.status, APPROVED);
  });
});

describe('declining a film request', () => {
  it('leaves the film requested while another request for it is open', async () => {
    const requests = getRepository(MediaRequest);
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: 880102,
        mediaType: MediaType.MOVIE,
        status: MediaStatus.PENDING,
      })
    );
    const [first, second] = await requests.save(
      [1, 2].map(
        () =>
          new MediaRequest({
            media,
            type: MediaType.MOVIE,
            status: MediaRequestStatus.PENDING,
            requestedBy: requester,
            is4k: false,
          })
      ),
      { listeners: false }
    );
    const decline = async (id: number) => {
      const request = await requests.findOneByOrFail({ id });
      request.status = MediaRequestStatus.DECLINED;
      await requests.save(request);
      return (await getRepository(Media).findOneByOrFail({ id: media.id }))
        .status;
    };
    assert.equal(await decline(first.id), MediaStatus.PENDING);
    assert.equal(await decline(second.id), MediaStatus.UNKNOWN);
  });
});
