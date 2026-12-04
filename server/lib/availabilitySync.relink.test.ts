import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';

import type { JellyfinLibraryItemExtended } from '@server/api/jellyfin';
import JellyfinAPI from '@server/api/jellyfin';
import MaintainerrAPI, { DELETING_ACTIONS } from '@server/api/maintainerr';
import type { PlexLibraryItem, PlexMetadata } from '@server/api/plexapi';
import PlexAPI from '@server/api/plexapi';
import type { RadarrMovie } from '@server/api/servarr/radarr';
import RadarrAPI from '@server/api/servarr/radarr';
import type { SonarrSeries } from '@server/api/servarr/sonarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import type { TmdbTvDetails } from '@server/api/themoviedb/interfaces';
import { MediaStatus, MediaType } from '@server/constants/media';
import type { MediaServerKind } from '@server/constants/server';
import { MEDIA_SERVER_KINDS, typeOfKind } from '@server/constants/server';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import MediaLibraryItem from '@server/entity/MediaLibraryItem';
import Season from '@server/entity/Season';
import { User } from '@server/entity/User';
import { scheduledJobs } from '@server/job/schedule';
import availabilitySync, {
  MASS_REMOVAL_LIMIT,
  MISSING_GRACE_HOURS,
} from '@server/lib/availabilitySync';
import { resetDeletingSoonForTests } from '@server/lib/deletingSoon';
import { removeServer } from '@server/lib/mediaServerAdmin';
import type {
  MaintainerrSettings,
  RadarrSettings,
  SonarrSettings,
} from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import schedule from 'node-schedule';

/*
 * The availability sync finds a title its stored item id no longer points
 * at by the title's own ids before marking it removed, and marks it removed
 * at once only when every source agrees it is gone. Invented titles only:
 * Glasswing, Static Garden, Lantern Song, Harbour Lights.
 */

setupTestDb();

const HOUR = 60 * 60 * 1000;

/** Plex: items by rating key, and each library's listing. */
let plexItems: Record<string, PlexMetadata> = {};
let plexChildren: Record<string, PlexMetadata[]> = {};
let plexLibraries: Record<string, PlexLibraryItem[]> = {};
let plexListingError: Error | undefined;
let sonarrSeries: SonarrSeries | undefined;
let radarrMovie: RadarrMovie | undefined;
let jellyfinItems: Record<string, JellyfinLibraryItemExtended> = {};

/** Replaces a method, or an arrow-function field, on every instance. */
const stub = (target: object, name: string, fn: unknown) =>
  Object.defineProperty(target, name, {
    get: () => fn,
    set() {},
    configurable: true,
  });

const notFound = () =>
  Object.assign(new Error('Request failed with status code 404'), {
    response: { status: 404 },
  });

stub(PlexAPI.prototype, 'getStatus', async () => ({}));
stub(PlexAPI.prototype, 'getMetadata', async (key: string) => {
  if (plexItems[key]) return plexItems[key];
  throw notFound();
});
stub(
  PlexAPI.prototype,
  'getChildrenMetadata',
  async (key: string) => plexChildren[key] ?? []
);
stub(
  PlexAPI.prototype,
  'getLibraryContents',
  async (id: string, { offset = 0 }: { offset?: number } = {}) => {
    if (plexListingError) throw plexListingError;
    const items = plexLibraries[id] ?? [];
    return { totalSize: items.length, items: items.slice(offset) };
  }
);

stub(SonarrAPI.prototype, 'getSeriesById', async (id: number) => {
  if (sonarrSeries?.id === id) return sonarrSeries;
  throw notFound();
});
stub(SonarrAPI.prototype, 'getSeriesByTvdbId', async () => {
  if (sonarrSeries) return sonarrSeries;
  throw new Error('Series not found');
});
stub(RadarrAPI.prototype, 'getMovie', async ({ id }: { id: number }) => {
  if (radarrMovie?.id === id) return radarrMovie;
  throw notFound();
});
stub(RadarrAPI.prototype, 'getMovieByTmdbId', async () => {
  if (radarrMovie) return radarrMovie;
  throw new Error('Movie not found');
});

stub(JellyfinAPI.prototype, 'getSystemInfo', async () => ({
  ServerName: 'Test',
}));
stub(JellyfinAPI.prototype, 'setUserId', () => undefined);
stub(
  JellyfinAPI.prototype,
  'getItemData',
  async (id: string) => jellyfinItems[id]
);
stub(JellyfinAPI.prototype, 'getSeasons', async () => []);
stub(JellyfinAPI.prototype, 'getEpisodes', async () => []);
stub(JellyfinAPI.prototype, 'getLibraryPage', async () => ({
  Items: [],
  TotalRecordCount: 0,
}));

const tmdbShow = ({ tvId }: { tvId: number }): Promise<TmdbTvDetails> =>
  Promise.resolve({
    id: tvId,
    name: 'Glasswing',
    external_ids: {},
    seasons: [1, 2].map((n) => ({
      id: n,
      air_date: '1995-01-01',
      episode_count: 13,
      name: `Season ${n}`,
      overview: '',
      season_number: n,
    })),
  } as unknown as TmdbTvDetails);
Object.defineProperty(availabilitySync.tmdb, 'getTvShowForScan', {
  value: tmdbShow,
  configurable: true,
});

const episodes = (count: number, width = 1920): PlexMetadata[] =>
  Array.from({ length: count }, (_, i) => ({
    ratingKey: `ep-${i}`,
    guid: `plex://episode/${i}`,
    type: 'movie' as const,
    title: `Episode ${i + 1}`,
    Guid: [],
    index: i + 1,
    leafCount: 0,
    viewedLeafCount: 0,
    addedAt: 0,
    updatedAt: 0,
    Media: [{ width, videoResolution: '1080' } as PlexMetadata['Media'][0]],
  }));

/** A Plex show item with its seasons' episodes, matched to these ids. */
const plexShow = (
  ratingKey: string,
  guids: string[],
  seasons: number[] = [1, 2]
): PlexMetadata => {
  plexChildren[ratingKey] = seasons.map((n) => ({
    ratingKey: `${ratingKey}-s${n}`,
    guid: `plex://season/${ratingKey}-${n}`,
    type: 'season',
    title: `Season ${n}`,
    Guid: [],
    index: n,
    leafCount: 13,
    viewedLeafCount: 0,
    addedAt: 0,
    updatedAt: 0,
    Media: [],
  }));
  for (const n of seasons) {
    plexChildren[`${ratingKey}-s${n}`] = episodes(13);
  }
  const item: PlexMetadata = {
    ratingKey,
    guid: `plex://show/${ratingKey}`,
    type: 'show',
    title: 'A show',
    Guid: guids.map((id) => ({ id })),
    index: 1,
    leafCount: 26,
    viewedLeafCount: 0,
    addedAt: 0,
    updatedAt: 0,
    Media: [],
  };
  plexItems[ratingKey] = item;
  return item;
};

/** A Plex movie item matched to these ids. */
const plexMovie = (ratingKey: string, guids: string[]): PlexMetadata => {
  const item: PlexMetadata = {
    ratingKey,
    guid: `plex://movie/${ratingKey}`,
    type: 'movie',
    title: 'A film',
    Guid: guids.map((id) => ({ id })),
    index: 1,
    leafCount: 0,
    viewedLeafCount: 0,
    addedAt: 0,
    updatedAt: 0,
    Media: [
      { width: 1920, videoResolution: '1080' } as PlexMetadata['Media'][0],
    ],
  };
  plexItems[ratingKey] = item;
  return item;
};

/** Puts Plex items in a library's listing, as /library/sections/x/all has them. */
const listIn = (libraryId: string, ...items: PlexMetadata[]) => {
  plexLibraries[libraryId] = [
    ...(plexLibraries[libraryId] ?? []),
    ...items.map((item) => item as unknown as PlexLibraryItem),
  ];
};

const connect = (...kinds: MediaServerKind[]) => {
  const settings = getSettings();
  settings.main.mediaServerType = typeOfKind(kinds[0]);
  for (const kind of MEDIA_SERVER_KINDS) {
    settings[kind].connected = kinds.includes(kind);
  }
  settings.jellyfin = { ...settings.jellyfin, apiKey: 'test-api-key' };
  settings.plex.libraries = [
    { id: '1', name: 'TV', enabled: true, type: 'show' },
    { id: '2', name: 'Films', enabled: true, type: 'movie' },
  ];
};

const sonarr = (): void => {
  const settings = getSettings();
  settings.sonarr = [
    {
      id: 0,
      name: 'Sonarr',
      hostname: 'localhost',
      port: 8989,
      apiKey: 'key',
      useSsl: false,
      is4k: false,
      isDefault: true,
      syncEnabled: true,
    } as SonarrSettings,
  ];
  settings.radarr = [];
};

const radarr = (): void => {
  const settings = getSettings();
  settings.radarr = [
    {
      id: 0,
      name: 'Radarr',
      hostname: 'localhost',
      port: 7878,
      apiKey: 'key',
      useSsl: false,
      is4k: false,
      isDefault: true,
      syncEnabled: true,
    } as RadarrSettings,
  ];
  settings.sonarr = [];
};

const saveShow = async (
  tmdbId: number,
  fields: Partial<Media> = {}
): Promise<Media> => {
  const media = new Media();
  media.tmdbId = tmdbId;
  media.tvdbId = tmdbId + 100000;
  media.mediaType = MediaType.TV;
  media.status = MediaStatus.AVAILABLE;
  Object.assign(media, fields);
  media.seasons = [1, 2].map(
    (seasonNumber) =>
      new Season({
        seasonNumber,
        status: MediaStatus.AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
      })
  );
  return getRepository(Media).save(media);
};

const saveMovie = async (
  tmdbId: number,
  fields: Partial<Media> = {}
): Promise<Media> => {
  const media = new Media();
  media.tmdbId = tmdbId;
  media.mediaType = MediaType.MOVIE;
  media.status = MediaStatus.AVAILABLE;
  Object.assign(media, fields);
  return getRepository(Media).save(media);
};

const reload = (tmdbId: number) =>
  getRepository(Media).findOneOrFail({
    where: { tmdbId },
    relations: { seasons: true },
  });

const backdate = (media: Media, hours: number) =>
  getRepository(Media).update(media.id, {
    missingSince: new Date(Date.now() - hours * HOUR),
  });

const seriesWith = (media: Media, files: number, id = 41): SonarrSeries =>
  ({
    id,
    tvdbId: media.tvdbId,
    title: 'A show',
    seasons: [1, 2].map((seasonNumber) => ({
      seasonNumber,
      monitored: true,
      statistics: { episodeFileCount: files ? 13 : 0, totalEpisodeCount: 13 },
    })),
    statistics: { episodeFileCount: files },
  }) as unknown as SonarrSeries;

beforeEach(async () => {
  plexItems = {};
  plexChildren = {};
  plexLibraries = {};
  plexListingError = undefined;
  sonarrSeries = undefined;
  radarrMovie = undefined;
  jellyfinItems = {};
  resetDeletingSoonForTests();
  getSettings().maintainerr = [];
  connect('plex');
  sonarr();
  if (!(await getRepository(User).findOne({ where: { id: 1 } }))) {
    const admin = new User();
    admin.id = 1;
    admin.plexToken = 'plex-token';
    admin.jellyfinUserId = 'admin-user-id';
    admin.jellyfinDeviceId = 'admin-device-id';
    admin.email = 'admin@test.com';
    admin.permissions = 2;
    admin.username = 'admin';
    await getRepository(User).save(admin);
  }
});

describe('a title whose media server item changed', () => {
  it('relinks a show Plex gave a new rating key, and keeps it', async () => {
    const show = await saveShow(9101, { ratingKey: 'old-rk' });
    await getRepository(MediaLibraryItem).save(
      new MediaLibraryItem({
        mediaId: show.id,
        server: 'plex',
        libraryId: '1',
        is4k: false,
        itemId: 'old-rk',
      })
    );
    // The old key answers 404; the library lists the show under a new one.
    listIn('1', plexShow('new-rk', ['tmdb://9101', 'tvdb://109101']));

    await availabilitySync.run();

    const media = await reload(9101);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(media.ratingKey, 'new-rk');
    assert.equal(media.missingSince, null);
    assert.deepEqual(
      media.seasons.map((season) => season.status),
      [MediaStatus.AVAILABLE, MediaStatus.AVAILABLE]
    );
    const rows = await getRepository(MediaLibraryItem).find({
      where: { mediaId: show.id },
    });
    assert.deepEqual(
      rows.map((row) => [row.libraryId, row.itemId]),
      [['1', 'new-rk']]
    );
  });

  it('finds a show whose stored item now holds another title', async () => {
    await saveShow(9102, { ratingKey: 'rk-taken' });
    // The stored key is Static Garden now; Lantern Song is under another.
    plexShow('rk-taken', ['tmdb://9999', 'tvdb://109999']);
    listIn('1', plexShow('rk-real', ['tmdb://9102']));

    await availabilitySync.run();

    const media = await reload(9102);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(media.ratingKey, 'rk-real');
  });

  it('marks removed a show whose stored item holds another title and is nowhere else', async () => {
    await saveShow(9103, { ratingKey: 'rk-taken' });
    plexShow('rk-taken', ['tmdb://9998']);

    await availabilitySync.run();

    const media = await reload(9103);
    assert.equal(media.status, MediaStatus.DELETED);
    assert.equal(media.ratingKey, null);
  });

  it('accepts no item that names another title by the same IMDb id only', async () => {
    await saveMovie(9104, { ratingKey: 'gone', imdbId: 'tt0009104' });
    radarr();
    // A film with the IMDb id but another TMDB id: not this one.
    listIn('2', plexMovie('other', ['tmdb://1', 'imdb://tt0009104']));

    await availabilitySync.run();

    const media = await reload(9104);
    assert.equal(media.status, MediaStatus.DELETED);
  });

  it('keeps a show whose lookup failed, and marks it removed only on a sync past the grace period', async () => {
    const show = await saveShow(9105, { ratingKey: 'gone-rk' });
    plexListingError = new Error('Request failed with status code 503');

    await availabilitySync.run();
    let media = await reload(9105);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.ok(media.missingSince);
    const first = new Date(media.missingSince!).getTime();

    // Again soon after: still waiting, from the first time it was missed.
    await availabilitySync.run();
    media = await reload(9105);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(new Date(media.missingSince!).getTime(), first);

    await backdate(show, MISSING_GRACE_HOURS + 1);
    await availabilitySync.run();
    media = await reload(9105);
    assert.equal(media.status, MediaStatus.DELETED);
    assert.equal(media.missingSince, null);
    assert.deepEqual(
      media.seasons.map((season) => season.status),
      [MediaStatus.DELETED, MediaStatus.DELETED]
    );
  });

  it('forgets the missing mark once the title is found again', async () => {
    const show = await saveShow(9106, { ratingKey: 'rk' });
    await backdate(show, 2);
    plexShow('rk', ['tmdb://9106']);

    await availabilitySync.run();

    const media = await reload(9106);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(media.missingSince, null);
  });

  it('ignores a missing mark weeks old: it starts over', async () => {
    const show = await saveShow(9107, { ratingKey: 'gone-rk' });
    await backdate(show, 24 * 30);
    plexListingError = new Error('Request failed with status code 503');

    await availabilitySync.run();

    const media = await reload(9107);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.ok(Date.now() - new Date(media.missingSince!).getTime() < HOUR);
  });
});

describe('what Sonarr and Radarr say', () => {
  it('keeps a show Sonarr has files for, as before', async () => {
    const show = await saveShow(9201, {
      ratingKey: 'gone-rk',
      externalServiceId: 41,
    });
    sonarrSeries = seriesWith(show, 26);

    await availabilitySync.run();

    const media = await reload(9201);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(media.missingSince, null);
  });

  it('marks removed in one sync a show Sonarr deleted with its files, gone from Plex', async () => {
    await saveShow(9202, { ratingKey: 'gone-rk', externalServiceId: 42 });

    await availabilitySync.run();

    const media = await reload(9202);
    assert.equal(media.status, MediaStatus.DELETED);
    assert.equal(media.externalServiceId, null);
  });

  it('keeps a show Sonarr deleted while its files stay on Plex', async () => {
    await saveShow(9203, { ratingKey: 'rk', externalServiceId: 43 });
    plexShow('rk', ['tmdb://9203']);

    await availabilitySync.run();

    const media = await reload(9203);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(media.ratingKey, 'rk');
  });

  it('keeps a film Radarr lists without a file (a stalled download removed) while Plex has it', async () => {
    radarr();
    await saveMovie(9204, { ratingKey: 'rk', externalServiceId: 44 });
    radarrMovie = { id: 44, tmdbId: 9204, hasFile: false } as RadarrMovie;
    plexMovie('rk', ['tmdb://9204']);

    await availabilitySync.run();

    const media = await reload(9204);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(media.missingSince, null);
  });

  it('waits on a show Sonarr still lists without files, as when its storage is offline', async () => {
    const show = await saveShow(9205, {
      ratingKey: 'gone-rk',
      externalServiceId: 45,
    });
    sonarrSeries = seriesWith(show, 0, 45);

    await availabilitySync.run();
    let media = await reload(9205);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.ok(media.missingSince);

    await backdate(show, MISSING_GRACE_HOURS + 1);
    await availabilitySync.run();
    media = await reload(9205);
    assert.equal(media.status, MediaStatus.DELETED);
    // Sonarr still lists it: its link there stays.
    assert.equal(media.externalServiceId, 45);
  });

  it('keeps a show Sonarr has files for under an id Seerr AI never stored, and links it', async () => {
    const show = await saveShow(9206, { ratingKey: 'gone-rk' });
    sonarrSeries = seriesWith(show, 26, 46);

    await availabilitySync.run();

    const media = await reload(9206);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(media.externalServiceId, 46);
  });

  it('marks removed at once a film Maintainerr deleted, even while Radarr lists it', async () => {
    radarr();
    await saveMovie(9207, { ratingKey: 'gone-rk', externalServiceId: 47 });
    radarrMovie = { id: 47, tmdbId: 9207, hasFile: false } as RadarrMovie;
    getSettings().maintainerr = [
      {
        id: 0,
        name: 'Maintainerr',
        hostname: 'maintainerr.test',
        port: 6246,
        useSsl: false,
        urlBase: '',
        apiKey: '',
        showBadges: true,
        showDeletingSoon: true,
        allowKeep: true,
        keepDays: 0,
        soonDays: 7,
      } as MaintainerrSettings,
    ];
    const collections = mock.method(
      MaintainerrAPI.prototype,
      'getCollections',
      async () => [
        {
          id: 1,
          title: 'Old films',
          isActive: true,
          arrAction: [...DELETING_ACTIONS][0],
          deleteAfterDays: 1,
          type: 'movie',
        },
      ]
    );
    const items = mock.method(
      MaintainerrAPI.prototype,
      'getCollectionMedia',
      async () => [
        {
          tmdbId: 9207,
          addDate: new Date(Date.now() - 2 * 24 * HOUR).toISOString(),
          mediaServerId: 'gone-rk',
        },
      ]
    );
    try {
      await availabilitySync.run();
    } finally {
      collections.mock.restore();
      items.mock.restore();
    }

    const media = await reload(9207);
    assert.equal(media.status, MediaStatus.DELETED);
  });
});

describe('a library that looks unavailable', () => {
  it('holds removals for a library that lists far fewer titles than the scans recorded', async () => {
    // The scans recorded six shows in TV; Plex now lists one other.
    const shows = await Promise.all(
      [9301, 9302, 9303, 9304, 9305, 9306].map((tmdbId) =>
        saveShow(tmdbId, { ratingKey: `rk-${tmdbId}` })
      )
    );
    await getRepository(MediaLibraryItem).save(
      shows.map(
        (show) =>
          new MediaLibraryItem({
            mediaId: show.id,
            server: 'plex',
            libraryId: '1',
            is4k: false,
            itemId: `rk-${show.tmdbId}`,
          })
      )
    );
    listIn('1', plexShow('rk-harbour', ['tmdb://9399']));

    await availabilitySync.run();

    for (const show of shows) {
      const media = await reload(show.tmdbId);
      assert.equal(media.status, MediaStatus.AVAILABLE);
      assert.ok(media.missingSince);
    }
  });

  it('holds removals for a library whose items mostly answer 404 in this sync', async () => {
    const shows = await Promise.all(
      [9311, 9312, 9313, 9314, 9315].map((tmdbId) =>
        saveShow(tmdbId, { ratingKey: `rk-${tmdbId}` })
      )
    );
    await getRepository(MediaLibraryItem).save(
      shows.map(
        (show) =>
          new MediaLibraryItem({
            mediaId: show.id,
            server: 'plex',
            libraryId: '1',
            is4k: false,
            itemId: `rk-${show.tmdbId}`,
          })
      )
    );
    // The listing is as large as ever (other shows); these five all 404.
    listIn(
      '1',
      ...Array.from({ length: 10 }, (_, i) =>
        plexShow(`other-${i}`, [`tmdb://${9500 + i}`])
      )
    );

    await availabilitySync.run();

    for (const show of shows) {
      assert.equal((await reload(show.tmdbId)).status, MediaStatus.AVAILABLE);
    }
    // Its items are kept, so a later sync still sees the library as
    // unavailable while it is, past the grace period too.
    assert.equal(await getRepository(MediaLibraryItem).count(), shows.length);
    for (const show of shows) {
      await backdate(show, MISSING_GRACE_HOURS + 1);
    }
    await availabilitySync.run();
    for (const show of shows) {
      assert.equal((await reload(show.tmdbId)).status, MediaStatus.AVAILABLE);
    }

    // Held no longer than a week.
    for (const show of shows) {
      await backdate(show, 24 * 8);
    }
    await availabilitySync.run();
    for (const show of shows) {
      assert.equal((await reload(show.tmdbId)).status, MediaStatus.DELETED);
    }
  });

  it(`holds more than ${MASS_REMOVAL_LIMIT} first-time removals in one sync, and removes them once confirmed`, async () => {
    radarr();
    const films = await Promise.all(
      Array.from({ length: MASS_REMOVAL_LIMIT + 1 }, (_, i) =>
        saveMovie(9400 + i, { ratingKey: `gone-${i}` })
      )
    );

    await availabilitySync.run();
    for (const film of films) {
      const media = await reload(film.tmdbId);
      assert.equal(media.status, MediaStatus.AVAILABLE);
      assert.ok(media.missingSince);
    }

    for (const film of films) {
      await backdate(film, MISSING_GRACE_HOURS + 1);
    }
    await availabilitySync.run();
    for (const film of films) {
      assert.equal((await reload(film.tmdbId)).status, MediaStatus.DELETED);
    }
  });
});

describe('disconnecting a media server', () => {
  it('relinks on Plex a film only the removed server kept available', async (t) => {
    t.after(async () => {
      await schedule.gracefulShutdown();
      scheduledJobs.length = 0;
    });
    connect('plex', 'jellyfin');
    radarr();
    // Plex's stored key is stale; Jellyfin had it, so it stayed available.
    await saveMovie(9501, {
      ratingKey: 'stale-rk',
      jellyfinMediaId: 'jf-harbour',
    });
    jellyfinItems = {
      'jf-harbour': {
        Name: 'Harbour Lights',
        Id: 'jf-harbour',
        Type: 'Movie',
        HasSubtitles: false,
        LocationType: 'FileSystem',
        MediaType: 'Video',
        ProviderIds: { Tmdb: '9501' },
      } as JellyfinLibraryItemExtended,
    };
    listIn('2', plexMovie('fresh-rk', ['tmdb://9501']));

    await removeServer('jellyfin');
    while (availabilitySync.running) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    const media = await reload(9501);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(media.ratingKey, 'fresh-rk');
    assert.equal(media.jellyfinMediaId, null);
  });
});

describe('removals made in Seerr AI', () => {
  it('clears the missing mark with the rest of a version removed from the title page', () => {
    const media = new Media();
    media.missingSince = new Date();
    media.missingSince4k = new Date();
    media.resetServiceData(false);
    assert.equal(media.missingSince, null);
    assert.ok(media.missingSince4k);
  });
});
