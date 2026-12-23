import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import type {
  JellyfinLibraryItem,
  JellyfinLibraryItemExtended,
} from '@server/api/jellyfin';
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
import { namesAnotherTitle, plexItemIds } from '@server/lib/availabilityLookup';
import availabilitySync, {
  MASS_REMOVAL_LIMIT,
  MISSING_GRACE_HOURS,
} from '@server/lib/availabilitySync';
import {
  deletedByMaintainerr,
  keepTitle,
  refreshDeletingSoon,
  resetDeletingSoonForTests,
} from '@server/lib/deletingSoon';
import { removeServer } from '@server/lib/mediaServerAdmin';
import type {
  MaintainerrSettings,
  RadarrSettings,
  SonarrSettings,
} from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import schedule from 'node-schedule';
import { IsNull, Not } from 'typeorm';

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
/** Library listings Plex was asked for. */
let plexListings = 0;
/** Plex items that answer with an error other than 404. */
let plexErrors: Record<string, Error> = {};
let sonarrSeries: SonarrSeries | undefined;
let radarrMovie: RadarrMovie | undefined;
let jellyfinItems: Record<string, JellyfinLibraryItemExtended> = {};
/** Jellyfin: the libraries' items, series' seasons and seasons' episodes. */
let jellyfinLibrary: JellyfinLibraryItemExtended[] = [];
let jellyfinSeasons: Record<string, JellyfinLibraryItem[]> = {};
let jellyfinEpisodes: Record<string, JellyfinLibraryItemExtended[]> = {};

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
  if (plexErrors[key]) throw plexErrors[key];
  if (plexItems[key]) return plexItems[key];
  throw notFound();
});
stub(PlexAPI.prototype, 'getChildrenMetadata', async (key: string) => {
  if (plexErrors[key]) throw plexErrors[key];
  return plexChildren[key] ?? [];
});
stub(
  PlexAPI.prototype,
  'getLibraryContents',
  async (id: string, { offset = 0 }: { offset?: number } = {}) => {
    plexListings += 1;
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
stub(
  JellyfinAPI.prototype,
  'getSeasons',
  async (id: string) => jellyfinSeasons[id] ?? []
);
stub(
  JellyfinAPI.prototype,
  'getEpisodes',
  async (_series: string, season: string) => jellyfinEpisodes[season] ?? []
);
stub(
  JellyfinAPI.prototype,
  'getLibraryPage',
  async (_library: string, type: string, start: number) => {
    const items = jellyfinLibrary.filter((item) => item.Type === type);
    return { Items: start ? [] : items, TotalRecordCount: items.length };
  }
);

/** Episodes of a Jellyfin season, with their video's width. */
const jellyfinEpisodesOf = (width: number): JellyfinLibraryItemExtended[] =>
  Array.from(
    { length: 3 },
    (_, i) =>
      ({
        Name: `Episode ${i + 1}`,
        Id: `jf-ep-${width}-${i}`,
        IndexNumber: i + 1,
        Type: 'Episode',
        HasSubtitles: false,
        LocationType: 'FileSystem',
        MediaType: 'Video',
        MediaSources: [{ MediaStreams: [{ Type: 'Video', Width: width }] }],
      }) as unknown as JellyfinLibraryItemExtended
  );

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
  settings.jellyfin.libraries = [
    { id: 'j1', name: 'TV', enabled: true, type: 'show' },
    { id: 'j2', name: 'Films', enabled: true, type: 'movie' },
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

/** Where the scans recorded a title: a Plex library and item. */
const placeIn = (media: Media, libraryId: string, itemId: string) =>
  getRepository(MediaLibraryItem).save(
    new MediaLibraryItem({
      mediaId: media.id,
      server: 'plex',
      libraryId,
      is4k: false,
      itemId,
    })
  );

/** Backdates the missing marks of a show's seasons. */
const backdateSeasons = (media: Media, hours: number) =>
  getRepository(Season).update(
    { media: { id: media.id }, missingSince: Not(IsNull()) },
    { missingSince: new Date(Date.now() - hours * HOUR) }
  );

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
  plexListings = 0;
  plexErrors = {};
  sonarrSeries = undefined;
  radarrMovie = undefined;
  jellyfinItems = {};
  jellyfinLibrary = [];
  jellyfinSeasons = {};
  jellyfinEpisodes = {};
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

describe('matching a title by its ids', () => {
  it('takes the TMDB id over a TVDB or IMDb id that differs', () => {
    const title = { tmdbId: 9801, tvdbId: 109801, imdbId: 'tt0109801' };
    assert.equal(
      namesAnotherTitle(title, { tmdbId: 9801, tvdbId: 555555 }),
      false
    );
    assert.equal(namesAnotherTitle(title, { tmdbId: 1, tvdbId: 109801 }), true);
    // Without TMDB: another title only when no shared id agrees.
    assert.equal(
      namesAnotherTitle(title, { tvdbId: 555555, imdbId: 'tt0109801' }),
      false
    );
    assert.equal(namesAnotherTitle(title, { tvdbId: 555555 }), true);
    assert.equal(namesAnotherTitle({ tmdbId: 1 }, { tvdbId: 2 }), undefined);
  });

  it('reads the TVDB id of an item the HAMA agent matched', () => {
    assert.deepEqual(
      plexItemIds({
        guid: 'com.plexapp.agents.hama://tvdb-109601?lang=en',
        Guid: [],
      } as unknown as PlexLibraryItem),
      { tvdbId: 109601 }
    );
    assert.deepEqual(
      plexItemIds({
        guid: 'com.plexapp.agents.hama://tvdb2-109602/1?lang=en',
        Guid: [],
      } as unknown as PlexLibraryItem),
      { tvdbId: 109602 }
    );
  });

  it('keeps a show Plex matched to another TVDB entry of the same TMDB title', async () => {
    const show = await saveShow(9804, { ratingKey: 's4' });
    await placeIn(show, '1', 's4');
    listIn('1', plexShow('s4', ['tmdb://9804', 'tvdb://555555']));

    await availabilitySync.run();
    await availabilitySync.run();

    const media = await reload(9804);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(media.ratingKey, 's4');
    assert.equal(media.missingSince, null);
    assert.deepEqual(
      media.seasons.map((season) => season.status),
      [MediaStatus.AVAILABLE, MediaStatus.AVAILABLE]
    );
    assert.equal(
      await getRepository(MediaLibraryItem).count({
        where: { mediaId: show.id },
      }),
      1
    );
  });

  it('keeps it, Sonarr files and all, when Sonarr has the show too', async () => {
    const show = await saveShow(9805, {
      ratingKey: 's5',
      externalServiceId: 41,
    });
    await placeIn(show, '1', 's5');
    sonarrSeries = seriesWith(show, 26);
    listIn('1', plexShow('s5', ['tmdb://9805', 'tvdb://555556']));

    await availabilitySync.run();

    const media = await reload(9805);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(media.ratingKey, 's5');
    assert.equal(media.missingSince, null);
  });

  it('relinks a show the HAMA agent matched, by its TVDB id', async () => {
    await saveShow(9601, { ratingKey: 'gone-rk' });
    const item = plexShow('hama-rk', []);
    item.guid = 'com.plexapp.agents.hama://tvdb-109601?lang=en';
    listIn('1', item);

    await availabilitySync.run();

    const media = await reload(9601);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(media.ratingKey, 'hama-rk');
  });
});

describe('a 4K version kept apart', () => {
  const sonarr4k = () => {
    const settings = getSettings();
    settings.sonarr = [
      ...settings.sonarr,
      { ...settings.sonarr[0], id: 1, name: 'Sonarr 4K', is4k: true },
    ];
  };

  it('marks the non-4K show removed, not relinked to the 4K item that remains (Plex)', async () => {
    sonarr4k();
    getSettings().plex.libraries.push({
      id: '3',
      name: 'TV 4K',
      enabled: true,
      type: 'show',
    });
    const show = await saveShow(9802, {
      ratingKey: 'std-gone',
      ratingKey4k: 'uhd',
      status4k: MediaStatus.AVAILABLE,
    });
    for (const season of show.seasons) {
      season.status4k = MediaStatus.AVAILABLE;
    }
    await getRepository(Media).save(show);
    listIn('3', plexShow('uhd', ['tmdb://9802', 'tvdb://109802']));
    plexChildren['uhd-s1'] = episodes(13, 3840);
    plexChildren['uhd-s2'] = episodes(13, 3840);

    await availabilitySync.run();

    const media = await reload(9802);
    assert.equal(media.status, MediaStatus.DELETED);
    assert.equal(media.ratingKey, null);
    assert.equal(media.status4k, MediaStatus.AVAILABLE);
    assert.equal(media.ratingKey4k, 'uhd');
    assert.deepEqual(
      media.seasons.map((season) => [season.status, season.status4k]),
      [
        [MediaStatus.DELETED, MediaStatus.AVAILABLE],
        [MediaStatus.DELETED, MediaStatus.AVAILABLE],
      ]
    );
    assert.equal(
      await getRepository(MediaLibraryItem).count({
        where: { mediaId: show.id, is4k: false },
      }),
      0
    );
  });

  it('marks the non-4K series removed, not relinked to the 4K item that remains (Jellyfin)', async () => {
    connect('jellyfin');
    sonarr4k();
    const show = await saveShow(9803, {
      jellyfinMediaId: 'jf-std-gone',
      jellyfinMediaId4k: 'jf-uhd',
      status4k: MediaStatus.AVAILABLE,
    });
    for (const season of show.seasons) {
      season.status4k = MediaStatus.AVAILABLE;
    }
    await getRepository(Media).save(show);
    const series = {
      Name: 'Glasswing',
      Id: 'jf-uhd',
      Type: 'Series',
      HasSubtitles: false,
      LocationType: 'FileSystem',
      MediaType: 'Video',
      ProviderIds: { Tmdb: '9803' },
    } as JellyfinLibraryItemExtended;
    jellyfinItems = { 'jf-uhd': series };
    jellyfinLibrary = [series];
    jellyfinSeasons['jf-uhd'] = [1, 2].map((n) => ({
      Name: `Season ${n}`,
      Id: `jf-uhd-s${n}`,
      IndexNumber: n,
      Type: 'Season',
      HasSubtitles: false,
      LocationType: 'FileSystem',
      MediaType: 'Video',
    }));
    for (const n of [1, 2]) {
      jellyfinEpisodes[`jf-uhd-s${n}`] = jellyfinEpisodesOf(3840);
    }

    await availabilitySync.run();

    const media = await reload(9803);
    assert.equal(media.status, MediaStatus.DELETED);
    assert.equal(media.jellyfinMediaId, null);
    assert.equal(media.status4k, MediaStatus.AVAILABLE);
    assert.equal(media.jellyfinMediaId4k, 'jf-uhd');
  });
});

describe('a version the title never had', () => {
  it('reads no library and writes nothing for a film with only a 4K file and no 4K Radarr', async () => {
    radarr();
    await saveMovie(9811, { ratingKey: 'm1' });
    const item = plexMovie('m1', ['tmdb://9811']);
    item.Media = [
      { width: 3840, videoResolution: '4k' } as PlexMetadata['Media'][0],
    ];
    listIn('2', item);

    await availabilitySync.run();

    const media = await reload(9811);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(media.status4k, MediaStatus.UNKNOWN);
    assert.equal(media.ratingKey4k, null);
    assert.equal(plexListings, 0);
    assert.equal(
      await getRepository(MediaLibraryItem).count({
        where: { mediaId: media.id },
      }),
      0
    );
  });

  it('reads no library for a show that is all there', async () => {
    await saveShow(9812, { ratingKey: 's1' });
    listIn('1', plexShow('s1', ['tmdb://9812', 'tvdb://109812']));

    await availabilitySync.run();

    const media = await reload(9812);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(media.ratingKey4k, null);
    assert.equal(plexListings, 0);
  });
});

describe('a run that fails or is stopped', () => {
  const sync = availabilitySync as unknown as {
    checkTitle: (media: Media) => Promise<void>;
  };

  it('settles what it decided when one title fails, and leaves that one as it is', async (t) => {
    radarr();
    await saveMovie(9821, { ratingKey: 'gone-1' });
    await saveMovie(9822, { ratingKey: 'gone-2' });
    const original = sync.checkTitle;
    t.mock.method(sync, 'checkTitle', async function (media: Media) {
      if (media.tmdbId === 9822) {
        throw new Error('Unexpected answer');
      }
      return original.call(availabilitySync, media);
    });

    await availabilitySync.run();

    assert.equal((await reload(9821)).status, MediaStatus.DELETED);
    const failed = await reload(9822);
    assert.equal(failed.status, MediaStatus.AVAILABLE);
    assert.equal(failed.missingSince, null);
  });

  it('marks nothing removed when stopped, but keeps the missing marks', async (t) => {
    radarr();
    await saveMovie(9823, { ratingKey: 'gone-1' });
    await saveMovie(9824, { ratingKey: 'gone-2' });
    const original = sync.checkTitle;
    t.mock.method(sync, 'checkTitle', async function (media: Media) {
      await original.call(availabilitySync, media);
      availabilitySync.cancel();
    });

    await availabilitySync.run();

    const checked = await reload(9823);
    assert.equal(checked.status, MediaStatus.AVAILABLE);
    assert.ok(checked.missingSince);
    const unchecked = await reload(9824);
    assert.equal(unchecked.status, MediaStatus.AVAILABLE);
    assert.equal(unchecked.missingSince, null);
  });

  it('leaves a title a scan changed while the sync ran', async (t) => {
    radarr();
    await saveMovie(9825, { ratingKey: 'gone-1' });
    const original = sync.checkTitle;
    t.mock.method(sync, 'checkTitle', async function (media: Media) {
      await original.call(availabilitySync, media);
      // A scan finds it under a new item meanwhile.
      await getRepository(Media).update(media.id, { ratingKey: 'rescanned' });
    });

    await availabilitySync.run();

    const media = await reload(9825);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(media.ratingKey, 'rescanned');
  });
});

describe('a lookup that is no answer', () => {
  it('waits on a film when its library holds items without ids', async () => {
    radarr();
    const film = await saveMovie(9831, { ratingKey: 'gone-rk' });
    const unmatched = plexMovie('local-rk', []);
    unmatched.guid = 'local://42';
    listIn('2', unmatched);

    await availabilitySync.run();
    let media = await reload(9831);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.ok(media.missingSince);

    await backdate(film, MISSING_GRACE_HOURS + 1);
    await availabilitySync.run();
    media = await reload(9831);
    assert.equal(media.status, MediaStatus.DELETED);
  });

  it('waits on a film when no library of its type is enabled', async () => {
    radarr();
    getSettings().plex.libraries = [
      { id: '1', name: 'TV', enabled: true, type: 'show' },
      { id: '2', name: 'Films', enabled: false, type: 'movie' },
    ];
    await saveMovie(9832, { ratingKey: 'gone-rk' });

    await availabilitySync.run();

    const media = await reload(9832);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.ok(media.missingSince);
  });

  it('keeps the missing mark as it is while Plex cannot answer', async () => {
    radarr();
    const since = new Date(Date.now() - 2 * HOUR);
    await saveMovie(9833, { ratingKey: 'err-rk', missingSince: since });
    plexErrors['err-rk'] = new Error('Request failed with status code 503');

    await availabilitySync.run();

    const media = await reload(9833);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(media.missingSince?.getTime(), since.getTime());
  });

  it('keeps the library items of a title that waits', async () => {
    radarr();
    const film = await saveMovie(9834, {
      ratingKey: 'gone-rk',
      externalServiceId: 47,
    });
    radarrMovie = { id: 47, tmdbId: 9834, hasFile: false } as RadarrMovie;
    await placeIn(film, '2', 'gone-rk');

    await availabilitySync.run();

    assert.equal((await reload(9834)).status, MediaStatus.AVAILABLE);
    assert.equal(
      await getRepository(MediaLibraryItem).count({
        where: { mediaId: film.id },
      }),
      1
    );
  });

  it('clears a stale missing mark on a blocklisted title', async () => {
    await saveMovie(9835, {
      status: MediaStatus.BLOCKLISTED,
      status4k: MediaStatus.AVAILABLE,
      missingSince4k: new Date(Date.now() - 3 * HOUR),
    });

    await availabilitySync.run();

    const media = await reload(9835);
    assert.equal(media.status4k, MediaStatus.AVAILABLE);
    assert.equal(media.missingSince4k, null);
  });

  it('counts titles, not versions, toward the mass-removal limit', async () => {
    radarr();
    const count = Math.ceil(MASS_REMOVAL_LIMIT / 2) + 1;
    for (let i = 0; i < count; i++) {
      await saveMovie(9840 + i, { status4k: MediaStatus.AVAILABLE });
    }

    await availabilitySync.run();

    for (let i = 0; i < count; i++) {
      const media = await reload(9840 + i);
      assert.equal(media.status, MediaStatus.DELETED);
      assert.equal(media.status4k, MediaStatus.DELETED);
    }
  });
});

describe('a season no server has', () => {
  const partShow = async (tmdbId: number) => {
    const show = await saveShow(tmdbId, { ratingKey: `rk-${tmdbId}` });
    await placeIn(show, '1', `rk-${tmdbId}`);
    // Plex has season 1 only.
    listIn('1', plexShow(`rk-${tmdbId}`, [`tmdb://${tmdbId}`], [1]));
    return show;
  };
  const seasons = async (tmdbId: number) =>
    (await reload(tmdbId)).seasons.map((season) => season.status);

  it('marks it removed in the same sync when every server and Sonarr say so', async () => {
    await partShow(9851);

    await availabilitySync.run();

    assert.deepEqual(await seasons(9851), [
      MediaStatus.AVAILABLE,
      MediaStatus.DELETED,
    ]);
    assert.equal((await reload(9851)).status, MediaStatus.PARTIALLY_AVAILABLE);
  });

  it('waits on weaker evidence, then marks it removed', async () => {
    const show = await partShow(9852);
    const unmatched = plexShow('local-rk', []);
    unmatched.guid = 'local://43';
    listIn('1', unmatched);

    await availabilitySync.run();
    assert.deepEqual(await seasons(9852), [
      MediaStatus.AVAILABLE,
      MediaStatus.AVAILABLE,
    ]);
    // The season waits on its own mark, not the show's.
    let media = await reload(9852);
    assert.equal(media.missingSince, null);
    assert.equal(media.seasons[0].missingSince, null);
    assert.ok(media.seasons[1].missingSince);

    await backdateSeasons(show, MISSING_GRACE_HOURS + 1);
    await availabilitySync.run();
    assert.deepEqual(await seasons(9852), [
      MediaStatus.AVAILABLE,
      MediaStatus.DELETED,
    ]);
    media = await reload(9852);
    assert.equal(media.missingSince, null);
    assert.equal(media.seasons[1].missingSince, null);
  });

  it("is not the show's wait: the show going later waits on its own", async () => {
    const show = await partShow(9891);
    const unmatched = plexShow('local-rk', []);
    unmatched.guid = 'local://44';
    listIn('1', unmatched);
    await availabilitySync.run();
    await backdateSeasons(show, MISSING_GRACE_HOURS + 1);

    // Now the whole show is gone, on the same weak evidence.
    delete plexItems['rk-9891'];
    plexLibraries['1'] = [unmatched as unknown as PlexLibraryItem];
    await availabilitySync.run();

    const media = await reload(9891);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.ok(media.missingSince);
    assert.ok(Date.now() - media.missingSince.getTime() < HOUR);
  });

  it('forgets the wait once the season is back', async () => {
    const show = await partShow(9892);
    const unmatched = plexShow('local-rk', []);
    unmatched.guid = 'local://45';
    listIn('1', unmatched);
    await availabilitySync.run();
    assert.ok((await reload(9892)).seasons[1].missingSince);

    plexShow('rk-9892', ['tmdb://9892'], [1, 2]);
    await availabilitySync.run();

    const media = await reload(9892);
    assert.deepEqual(
      media.seasons.map((season) => [season.status, season.missingSince]),
      [
        [MediaStatus.AVAILABLE, null],
        [MediaStatus.AVAILABLE, null],
      ]
    );
    void show;
  });

  it('waits while its library looks unavailable', async () => {
    await partShow(9853);
    // Five more shows the scans recorded in TV, which Plex no longer lists.
    for (const tmdbId of [9854, 9855, 9856, 9857, 9858]) {
      const other = await saveShow(tmdbId, { ratingKey: `rk-${tmdbId}` });
      plexShow(`rk-${tmdbId}`, [`tmdb://${tmdbId}`]);
      await placeIn(other, '1', `rk-${tmdbId}`);
    }

    await availabilitySync.run();

    assert.deepEqual(await seasons(9853), [
      MediaStatus.AVAILABLE,
      MediaStatus.AVAILABLE,
    ]);
  });
});

describe('a title Maintainerr deleted', () => {
  let scheduled: { tmdbId: number }[] = [];
  let collectionIds: number[] = [];

  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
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
    scheduled = [];
    collectionIds = [1];
    mock.method(MaintainerrAPI.prototype, 'getCollections', async () =>
      collectionIds.map((id) => ({
        id,
        title: 'Old films',
        isActive: true,
        arrAction: [...DELETING_ACTIONS][0],
        deleteAfterDays: 1,
        type: 'movie',
      }))
    );
    mock.method(MaintainerrAPI.prototype, 'getCollectionMedia', async () =>
      scheduled.map(({ tmdbId }) => ({
        tmdbId,
        addDate: new Date(Date.now() - 2 * 24 * HOUR).toISOString(),
        mediaServerId: 'gone-rk',
      }))
    );
  });

  /** A film Radarr lists without its file, overdue in Maintainerr. */
  const overdueFilm = async (tmdbId: number) => {
    radarr();
    const film = await saveMovie(tmdbId, {
      ratingKey: 'gone-rk',
      externalServiceId: 47,
    });
    radarrMovie = { id: 47, tmdbId, hasFile: false } as RadarrMovie;
    scheduled = [{ tmdbId }];
    return film;
  };

  it('marks it removed once it leaves the schedule, though Radarr lists it', async () => {
    await overdueFilm(9861);

    // Overdue but still scheduled: not deleted yet.
    await availabilitySync.run();
    assert.equal((await reload(9861)).status, MediaStatus.AVAILABLE);

    scheduled = [];
    await availabilitySync.run();
    assert.equal((await reload(9861)).status, MediaStatus.DELETED);
  });

  it('is not a deletion when the rule that scheduled it is gone', async () => {
    await overdueFilm(9862);
    await availabilitySync.run();

    scheduled = [];
    collectionIds = [];
    await availabilitySync.run();

    assert.equal(deletedByMaintainerr(MediaType.MOVIE, 9862), false);
    assert.equal((await reload(9862)).status, MediaStatus.AVAILABLE);
  });

  it('forgets the deletion once the title is in the library again', async () => {
    await overdueFilm(9863);
    await availabilitySync.run();
    scheduled = [];
    // Back in the library before the next sync.
    listIn('2', plexMovie('back-rk', ['tmdb://9863']));
    await refreshDeletingSoon();
    assert.equal(deletedByMaintainerr(MediaType.MOVIE, 9863), true);

    await availabilitySync.run();

    assert.equal((await reload(9863)).status, MediaStatus.AVAILABLE);
    assert.equal(deletedByMaintainerr(MediaType.MOVIE, 9863), false);
  });

  it('still waits while its library looks unavailable', async () => {
    const film = await overdueFilm(9864);
    await placeIn(film, '2', 'gone-rk');
    for (const tmdbId of [9865, 9866, 9867, 9868, 9869]) {
      const other = await saveMovie(tmdbId, { ratingKey: `rk-${tmdbId}` });
      plexMovie(`rk-${tmdbId}`, [`tmdb://${tmdbId}`]);
      await placeIn(other, '2', `rk-${tmdbId}`);
    }
    await availabilitySync.run();
    scheduled = [];

    await availabilitySync.run();

    assert.equal((await reload(9864)).status, MediaStatus.AVAILABLE);
  });
});

describe('an item whose version cannot be told yet', () => {
  const sonarr4k = () => {
    const settings = getSettings();
    settings.sonarr = [
      ...settings.sonarr,
      { ...settings.sonarr[0], id: 1, name: 'Sonarr 4K', is4k: true },
    ];
  };

  it('waits on a show found by its ids before Plex lists its seasons', async () => {
    sonarr4k();
    await saveShow(9871, { ratingKey: 'old-rk' });
    listIn('1', plexShow('new-rk', ['tmdb://9871', 'tvdb://109871']));
    plexChildren['new-rk'] = [];

    await availabilitySync.run();

    const media = await reload(9871);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.ok(media.missingSince);
  });

  it("waits on a show found by its ids when one season's episodes can't be read", async () => {
    sonarr4k();
    await saveShow(9872, { ratingKey: 'old-rk' });
    listIn('1', plexShow('new-rk', ['tmdb://9872', 'tvdb://109872']));
    plexErrors['new-rk-s1'] = new Error('Request failed with status code 503');
    plexChildren['new-rk-s2'] = episodes(13, 3840);

    await availabilitySync.run();

    const media = await reload(9872);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.ok(media.missingSince);
  });

  it('waits on a film found by its ids before Plex reads its file', async () => {
    radarr();
    await saveMovie(9873, { ratingKey: 'old-rk' });
    const item = plexMovie('new-rk', ['tmdb://9873']);
    item.Media = [];
    listIn('2', item);

    await availabilitySync.run();

    const media = await reload(9873);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.ok(media.missingSince);
  });

  it('relinks a show whose episodes say its version, with a 4K Sonarr', async () => {
    sonarr4k();
    await saveShow(9874, { ratingKey: 'old-rk' });
    listIn('1', plexShow('new-rk', ['tmdb://9874', 'tvdb://109874']));

    await availabilitySync.run();

    const media = await reload(9874);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(media.ratingKey, 'new-rk');
    assert.equal(media.missingSince, null);
  });
});

describe('items without ids in a library', () => {
  const DAY = 24 * HOUR;
  const unmatchedFilm = (addedAgo: number) => {
    const item = plexMovie('local-rk', []);
    item.guid = 'local://46';
    item.addedAt = Math.floor((Date.now() - addedAgo) / 1000);
    listIn('2', item);
  };

  it('make a missing film wait when one was added lately', async () => {
    radarr();
    await saveMovie(9881, { ratingKey: 'gone-rk' });
    unmatchedFilm(HOUR);

    await availabilitySync.run();

    const media = await reload(9881);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.ok(media.missingSince);
  });

  it('do not when they were all there for days', async () => {
    radarr();
    await saveMovie(9882, { ratingKey: 'gone-rk' });
    unmatchedFilm(10 * DAY);

    await availabilitySync.run();

    assert.equal((await reload(9882)).status, MediaStatus.DELETED);
  });

  for (const [when, ago, status] of [
    ['lately', HOUR, MediaStatus.AVAILABLE],
    ['days ago', 10 * DAY, MediaStatus.DELETED],
  ] as const) {
    it(`go by when Jellyfin added them (${when})`, async () => {
      connect('jellyfin');
      radarr();
      await saveMovie(9883, { jellyfinMediaId: 'jf-gone' });
      jellyfinLibrary = [
        {
          Name: 'Home video',
          Id: 'jf-local',
          Type: 'Movie',
          HasSubtitles: false,
          LocationType: 'FileSystem',
          MediaType: 'Video',
          ProviderIds: {},
          DateCreated: new Date(Date.now() - ago).toISOString(),
        } as unknown as JellyfinLibraryItemExtended,
      ];

      await availabilitySync.run();

      assert.equal((await reload(9883)).status, status);
    });
  }
});

describe('a run that ends on an error', () => {
  it('marks nothing removed and keeps library items, but records the missing marks', async (t) => {
    radarr();
    const film = await saveMovie(9826, { ratingKey: 'gone-1' });
    await placeIn(film, '2', 'gone-1');
    await saveMovie(9827, { ratingKey: 'gone-2' });
    const sync = availabilitySync as unknown as {
      loadAvailableMediaPaginated: (size: number) => AsyncGenerator<Media>;
    };
    const original = sync.loadAvailableMediaPaginated;
    t.mock.method(
      sync,
      'loadAvailableMediaPaginated',
      async function* (size: number) {
        for await (const media of original.call(availabilitySync, size)) {
          yield media;
          throw new Error('Connection terminated');
        }
      }
    );

    await availabilitySync.run();

    const media = await reload(9826);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.ok(media.missingSince);
    assert.equal(
      await getRepository(MediaLibraryItem).count({
        where: { mediaId: film.id },
      }),
      1
    );
    assert.equal((await reload(9827)).missingSince, null);
  });
});

describe('keeping a title from Maintainerr', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  let scheduled: number[] = [];
  const maintainerr = () => {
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
    mock.method(MaintainerrAPI.prototype, 'getCollections', async () => [
      {
        id: 1,
        title: 'Old films',
        isActive: true,
        arrAction: [...DELETING_ACTIONS][0],
        deleteAfterDays: 1,
        type: 'movie',
      },
    ]);
    mock.method(MaintainerrAPI.prototype, 'getCollectionMedia', async () =>
      scheduled.map((tmdbId) => ({
        tmdbId,
        addDate: new Date(Date.now() - 2 * 24 * HOUR).toISOString(),
        mediaServerId: `rk-${tmdbId}`,
      }))
    );
  };

  it('is no deletion once kept, but a keep that failed is', async () => {
    maintainerr();
    scheduled = [9875, 9876];
    await refreshDeletingSoon();
    mock.method(MaintainerrAPI.prototype, 'postpone', async () => undefined);
    await keepTitle(MediaType.MOVIE, 9875, 'admin');
    mock.method(MaintainerrAPI.prototype, 'postpone', async () => {
      throw new Error('Request failed with status code 500');
    });
    await assert.rejects(keepTitle(MediaType.MOVIE, 9876, 'admin'));

    // Both leave the schedule: one kept, the other deleted.
    scheduled = [];
    await refreshDeletingSoon();

    assert.equal(deletedByMaintainerr(MediaType.MOVIE, 9875), false);
    assert.equal(deletedByMaintainerr(MediaType.MOVIE, 9876), true);
  });
});

describe('a show whose own status lags its seasons', () => {
  it('keeps every season when only some are available', async () => {
    const show = await saveShow(9901, { ratingKey: 'rk-9901' });
    show.status = MediaStatus.PROCESSING;
    show.seasons[1].status = MediaStatus.PROCESSING;
    await getRepository(Media).save(show);
    listIn('1', plexShow('rk-9901', ['tmdb://9901'], [1]));

    await availabilitySync.run();

    const media = await reload(9901);
    assert.deepEqual(
      media.seasons.map((season) => [season.seasonNumber, season.status]),
      [
        [1, MediaStatus.AVAILABLE],
        [2, MediaStatus.PROCESSING],
      ]
    );
  });

  it('marks its last available season removed', async () => {
    const show = await saveShow(9902, { ratingKey: 'rk-9902' });
    show.status = MediaStatus.PROCESSING;
    show.seasons[1].status = MediaStatus.PROCESSING;
    await getRepository(Media).save(show);

    await availabilitySync.run();

    const media = await reload(9902);
    assert.equal(media.seasons.length, 2);
    assert.equal(media.seasons[0].status, MediaStatus.DELETED);
  });
});

describe('a show a scan changes while it is checked', () => {
  afterEach(() =>
    Object.defineProperty(availabilitySync.tmdb, 'getTvShowForScan', {
      value: tmdbShow,
      configurable: true,
    })
  );

  it('keeps what the scan found', async () => {
    const show = await saveShow(9903, { ratingKey: 'rk-9903' });
    await getRepository(Season).update(show.seasons[1].id, {
      status: MediaStatus.UNKNOWN,
    });
    listIn('1', plexShow('rk-9903', ['tmdb://9903'], [1]));
    Object.defineProperty(availabilitySync.tmdb, 'getTvShowForScan', {
      value: async (ids: { tvId: number }) => {
        await getRepository(Season).update(show.seasons[1].id, {
          status: MediaStatus.AVAILABLE,
        });
        return tmdbShow(ids);
      },
      configurable: true,
    });

    await availabilitySync.run();

    const media = await reload(9903);
    assert.equal(media.seasons[1].status, MediaStatus.AVAILABLE);
    assert.equal(media.status, MediaStatus.AVAILABLE);
  });

  it('writes nothing for a show that is all there', async () => {
    const show = await saveShow(9904, { ratingKey: 'rk-9904' });
    const before = new Date('2020-01-01T00:00:00Z');
    await getRepository(Media).update(show.id, { lastSeasonChange: before });
    listIn('1', plexShow('rk-9904', ['tmdb://9904']));

    await availabilitySync.run();

    assert.equal(
      (await reload(9904)).lastSeasonChange.getTime(),
      before.getTime()
    );
  });
});

describe('Sonarr or Radarr answering in part', () => {
  /** Each server's series, by port; one missing refuses the connection. */
  const servers = (
    byPort: Record<number, SonarrSeries | undefined>,
    down: number[] = []
  ) => {
    getSettings().sonarr = Object.keys(byPort).map(
      (port, id) =>
        ({
          id,
          name: `Sonarr ${id}`,
          hostname: 'localhost',
          port: Number(port),
          apiKey: 'key',
          is4k: false,
        }) as SonarrSettings
    );
    const portOf = (api: unknown) => {
      const port = Number(
        new URL(
          (api as { axios: { defaults: { baseURL: string } } }).axios.defaults
            .baseURL
        ).port
      );
      if (down.includes(port)) throw new Error('connect ECONNREFUSED');
      return port;
    };
    stub(
      SonarrAPI.prototype,
      'getSeriesById',
      async function (this: unknown, id: number) {
        const series = byPort[portOf(this)];
        if (series?.id === id) return series;
        throw notFound();
      }
    );
    stub(
      SonarrAPI.prototype,
      'getSeriesByTvdbId',
      async function (this: unknown) {
        const series = byPort[portOf(this)];
        if (series) return series;
        throw new Error('Series not found');
      }
    );
  };

  afterEach(() => {
    stub(SonarrAPI.prototype, 'getSeriesById', async (id: number) => {
      if (sonarrSeries?.id === id) return sonarrSeries;
      throw notFound();
    });
    stub(SonarrAPI.prototype, 'getSeriesByTvdbId', async () => {
      if (sonarrSeries) return sonarrSeries;
      throw new Error('Series not found');
    });
  });

  it('keeps the link, and every season, of a series on two servers', async () => {
    const show = await saveShow(9911, {
      serviceId: 0,
      externalServiceId: 41,
      externalServiceSlug: 'glasswing',
    });
    const holding = (id: number, season: number): SonarrSeries => {
      const series = seriesWith(show, 13, id);
      for (const s of series.seasons) {
        s.statistics!.episodeFileCount = s.seasonNumber === season ? 13 : 0;
      }
      return series;
    };
    servers({ 8001: holding(41, 1), 8002: holding(77, 2) });

    await availabilitySync.run();

    const media = await reload(9911);
    assert.deepEqual([media.serviceId, media.externalServiceId], [0, 41]);
    assert.deepEqual(
      media.seasons.map((season) => season.status),
      [MediaStatus.AVAILABLE, MediaStatus.AVAILABLE]
    );
  });

  it('links a series found on another server to that server', async () => {
    const show = await saveShow(9912, {
      serviceId: 0,
      externalServiceId: 41,
      externalServiceSlug: 'old',
    });
    const moved = { ...seriesWith(show, 26, 77), titleSlug: 'new' };
    servers({ 8001: undefined, 8002: moved });

    await availabilitySync.run();

    const media = await reload(9912);
    assert.deepEqual(
      [media.serviceId, media.externalServiceId, media.externalServiceSlug],
      [1, 77, 'new']
    );
  });

  it('keeps the seasons only Sonarr had, however long it is down', async () => {
    const show = await saveShow(9913, {
      ratingKey: 'rk-9913',
      serviceId: 0,
      externalServiceId: 41,
    });
    listIn('1', plexShow('rk-9913', ['tmdb://9913'], [1]));
    servers({ 8001: seriesWith(show, 26) }, [8001]);
    await getRepository(Season).update(show.seasons[1].id, {
      missingSince: new Date(Date.now() - (MISSING_GRACE_HOURS + 1) * HOUR),
    });

    await availabilitySync.run();

    assert.equal((await reload(9913)).seasons[1].status, MediaStatus.AVAILABLE);
  });
});

describe('a server that contradicts itself', () => {
  it('keeps a film whose item answers 404 while Plex still lists it', async () => {
    radarr();
    const film = await saveMovie(9921, { ratingKey: 'rk-9921' });
    await placeIn(film, '2', 'rk-9921');
    listIn('2', plexMovie('rk-9921', ['tmdb://9921']));
    delete plexItems['rk-9921'];

    await availabilitySync.run();

    const media = await reload(9921);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(media.ratingKey, 'rk-9921');
    assert.equal(
      await getRepository(MediaLibraryItem).countBy({ mediaId: film.id }),
      1
    );
  });

  it('keeps a series Jellyfin cannot open while it still lists it', async () => {
    connect('jellyfin');
    await saveShow(9922, { jellyfinMediaId: 'jf-9922' });
    jellyfinLibrary = [
      {
        Id: 'jf-9922',
        Type: 'Series',
        ProviderIds: { Tmdb: '9922' },
      } as JellyfinLibraryItemExtended,
    ];

    await availabilitySync.run();

    const media = await reload(9922);
    assert.equal(media.status, MediaStatus.AVAILABLE);
    assert.equal(media.jellyfinMediaId, 'jf-9922');
  });

  it('waits when Plex lists a show without a single season', async () => {
    await saveShow(9923, { ratingKey: 'rk-9923' });
    listIn('1', plexShow('rk-9923', ['tmdb://9923'], []));

    await availabilitySync.run();

    const media = await reload(9923);
    assert.deepEqual(
      media.seasons.map((season) => season.status),
      [MediaStatus.AVAILABLE, MediaStatus.AVAILABLE]
    );
    assert.ok(media.seasons[0].missingSince);
  });
});
