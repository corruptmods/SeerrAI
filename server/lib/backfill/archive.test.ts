import type { ArchiveDoc, ArchiveItem } from '@server/api/archiveorg';
import type { AlbumContext } from '@server/lib/backfill/albums';
import {
  albumQuery,
  archiveGuid,
  archiveIdOf,
  archiveSearches,
  audioKind,
  checkAlbum,
  checkMovie,
  checkSeries,
  episodeLength,
  movieQuery,
  planAlbum,
  planMovie,
  planSeries,
  qualityWords,
  restriction,
  screenDocs,
  seconds,
  seriesNameOf,
  titleYearOf,
} from '@server/lib/backfill/archive';
import type BackfillLidarr from '@server/lib/backfill/lidarr';
import type { AlbumTrack } from '@server/lib/backfill/lidarr';
import type { SeriesContext } from '@server/lib/backfill/matcher';
import type { MovieContext } from '@server/lib/backfill/movies';
import type BackfillRadarr from '@server/lib/backfill/radarr';
import type { RadarrMovieDetail } from '@server/lib/backfill/radarr';
import type BackfillSonarr from '@server/lib/backfill/sonarr';
import type {
  SonarrEpisode,
  SonarrQuality,
  SonarrQualityProfile,
} from '@server/lib/backfill/sonarr';
import { BACKFILL_DEFAULTS } from '@server/lib/settings';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

/*
 * archive.org matching, from stubbed search, metadata and torrent answers:
 * strict on films (title, year, IMDb id, running time), episodes named in
 * file names, albums by their track list and lengths; items that only lend
 * or stream are passed over.
 */

const MB = 1024 ** 2;
const q = (id: number, name: string): SonarrQuality => ({
  quality: { id, name },
  revision: { version: 1, real: 0 },
});
const WEBRIP_480 = q(12, 'WEBRip-480p');

const PROFILE: SonarrQualityProfile = {
  id: 1,
  name: 'Any',
  upgradeAllowed: true,
  cutoff: 12,
  items: [{ quality: WEBRIP_480.quality, allowed: true }],
  minFormatScore: 0,
  cutoffFormatScore: 0,
};

const URL = 'https://archive.org/details/x';

/* -------------------------------- films -------------------------------- */

const FILM: RadarrMovieDetail = {
  id: 55,
  title: 'Glasswing',
  year: 1931,
  tmdbId: 9001,
  imdbId: 'tt7700001',
  runtime: 72,
  path: '/movies/Glasswing (1931)',
  qualityProfileId: 1,
  monitored: true,
  isAvailable: true,
  hasFile: false,
  movieFileId: 0,
};

const movieCtx = (movie = FILM): MovieContext => ({
  movie,
  file: null,
  profile: PROFILE,
  names: [movie.title],
  radarr: {
    parse: async (title: string) =>
      title.startsWith(`${movie.title} (${movie.year})`)
        ? {
            title,
            movie: { id: movie.id, title: movie.title },
            parsedMovieInfo: { quality: WEBRIP_480 },
          }
        : { title },
  } as unknown as BackfillRadarr,
});

const FILM_DOC: ArchiveDoc = {
  identifier: 'glasswing_1931',
  title: 'Glasswing',
  year: '1931',
  mediatype: 'movies',
};

const filmItem = (
  over: Partial<ArchiveItem['metadata']> = {}
): ArchiveItem => ({
  metadata: {
    identifier: 'glasswing_1931',
    title: 'Glasswing (1931)',
    date: '1931',
    mediatype: 'movies',
    collection: ['feature_films', 'moviesandfilms'],
    licenseurl: 'http://creativecommons.org/publicdomain/mark/1.0/',
    ...over,
  },
  files: [
    {
      name: 'Glasswing.mpeg',
      source: 'original',
      format: 'MPEG2',
      size: String(900 * MB),
      length: '4310.2',
      height: '480',
      width: '640',
    },
    {
      name: 'Glasswing.mp4',
      source: 'derivative',
      format: 'h.264',
      size: String(400 * MB),
      length: '4310.1',
      height: '480',
      width: '640',
    },
    {
      name: 'Glasswing_trailer.mp4',
      source: 'original',
      format: 'h.264',
      size: String(20 * MB),
      length: '120',
    },
    {
      name: 'glasswing_1931_archive.torrent',
      source: 'metadata',
      format: 'Archive BitTorrent',
    },
  ],
});

const torrentOf = (name: string, files: [string, number][]) =>
  files.map(([path, size], index) => ({
    index,
    path: `${name}/${path}`,
    size,
  }));

describe('archive.org: films', () => {
  it('takes a film by title, year and running time, the uploaded file first', async () => {
    const check = checkMovie(
      'glasswing_1931',
      FILM_DOC,
      filmItem(),
      movieCtx(),
      URL
    );
    assert.ok(check.ok);
    assert.equal(check.picks[0].file.name, 'Glasswing.mpeg');
    // 640×480: standard definition, judged as DVD, not a web release.
    assert.equal(check.picks[0].judgedAs, 'Glasswing (1931) DVDRip');
    assert.ok(
      check.find.reasons.includes(
        'Quality judged from its 640×480 picture: DVD'
      )
    );
    assert.equal(check.find.confidence, 'high');
    assert.equal(
      check.find.licence,
      'http://creativecommons.org/publicdomain/mark/1.0/'
    );
    assert.deepEqual(check.find.collections, [
      'feature_films',
      'moviesandfilms',
    ]);
    assert.equal(check.find.resolution, '640×480');
    assert.ok(check.find.reasons.some((r) => /Runs 72 min/.test(r)));

    const torrent = torrentOf('glasswing_1931', [
      ['Glasswing.mp4', 400 * MB],
      ['Glasswing.mpeg', 900 * MB],
      ['glasswing_1931_meta.xml', 1000],
    ]);
    const { plan, summary } = await planMovie(check.picks, torrent, movieCtx());
    assert.equal(summary.fill, 1);
    assert.equal(plan[0].index, 1);
    assert.equal(plan[0].path, 'glasswing_1931/Glasswing.mpeg');
    assert.deepEqual(plan[0].episodeIds, [55]);
    assert.equal(plan[0].quality?.quality.name, 'WEBRip-480p');
  });

  it('turns down another year', () => {
    const check = checkMovie(
      'glasswing_1931',
      { ...FILM_DOC, year: '1958' },
      filmItem({ date: '1958' }),
      movieCtx({ ...FILM, imdbId: undefined }),
      URL
    );
    assert.deepEqual(check, { ok: false, problem: 'From 1958, not 1931' });
  });

  it('turns down a file that does not run the film’s length', () => {
    const check = checkMovie(
      'glasswing_1931',
      FILM_DOC,
      filmItem(),
      movieCtx({ ...FILM, runtime: 110 }),
      URL
    );
    assert.equal(check.ok, false);
    assert.match(!check.ok ? check.problem : '', /^Runs 72 min, not 110 min$/);
  });

  it('turns down an item with another film’s IMDb id, and takes one with its own', () => {
    const other = checkMovie(
      'glasswing_1931',
      { ...FILM_DOC, 'external-identifier': 'urn:imdb:tt0000002' },
      filmItem(),
      movieCtx(),
      URL
    );
    assert.equal(other.ok, false);
    assert.equal(!other.ok && other.unrelated, true);
    // Its own id: taken even with no running time to check.
    const own = checkMovie(
      'glasswing_1931',
      { ...FILM_DOC, 'external-identifier': ['urn:imdb:tt7700001'] },
      filmItem(),
      movieCtx({ ...FILM, runtime: undefined }),
      URL
    );
    assert.ok(own.ok);
    assert.ok(own.find.reasons.includes('IMDb id matches (tt7700001)'));
  });

  it('reads ids as archive.org gives them: lists, TMDB urns and imdb links', () => {
    const noRuntime = movieCtx({ ...FILM, runtime: undefined });
    // A list holding other ids too.
    const listed = checkMovie(
      'glasswing_1931',
      FILM_DOC,
      filmItem({
        'external-identifier': ['youtube:Zq0Glasswing', 'urn:imdb:tt7700001'],
      }),
      noRuntime,
      URL
    );
    assert.ok(listed.ok);
    assert.ok(listed.find.reasons.includes('IMDb id matches (tt7700001)'));
    // A TMDB urn alone is as good as an IMDb id.
    const tmdb = checkMovie(
      'glasswing_1931',
      FILM_DOC,
      filmItem({ 'external-identifier': 'urn:themoviedb:9001' }),
      noRuntime,
      URL
    );
    assert.ok(tmdb.ok);
    assert.ok(tmdb.find.reasons.includes('TMDB id matches (9001)'));
    // Its running time was not checked: never sure.
    assert.equal(tmdb.find.confidence, 'medium');
    const otherTmdb = checkMovie(
      'glasswing_1931',
      FILM_DOC,
      filmItem({
        'external-identifier': ['urn:themoviedb:9002'],
      }),
      movieCtx(),
      URL
    );
    assert.equal(otherTmdb.ok, false);
    assert.equal(!otherTmdb.ok && otherTmdb.unrelated, true);
    assert.match(!otherTmdb.ok ? otherTmdb.problem : '', /TMDB id \(9002\)/);
    // An imdb field, bare or as a link.
    for (const imdb of ['tt7700001', 'http://imdb.com/title/tt7700001']) {
      const check = checkMovie(
        'glasswing_1931',
        FILM_DOC,
        filmItem({ imdb }),
        noRuntime,
        URL
      );
      assert.ok(check.ok, imdb);
      assert.ok(check.find.reasons.includes('IMDb id matches (tt7700001)'));
    }
    const otherImdb = checkMovie(
      'glasswing_1931',
      FILM_DOC,
      filmItem({ imdb: 'http://imdb.com/title/tt7700002' }),
      movieCtx(),
      URL
    );
    assert.equal(!otherImdb.ok && otherImdb.unrelated, true);
  });

  it('takes the year from "Title (1931)" when the item gives none', () => {
    const item = filmItem({ title: 'Glasswing (1931)', licenseurl: undefined });
    delete item.metadata!.date;
    const check = checkMovie(
      'glasswing_1931',
      { identifier: 'glasswing_1931', title: 'Glasswing (1931)' },
      item,
      movieCtx({ ...FILM, imdbId: undefined }),
      URL
    );
    assert.ok(check.ok);
    assert.equal(check.find.year, 1931);
    assert.equal(check.find.licence, undefined);
    assert.ok(check.find.reasons.includes('Year matches (1931)'));
    assert.equal(titleYearOf('Lantern Song (1940)'), 1940);
    assert.equal(titleYearOf('Lantern Song 1940s'), undefined);
  });

  it('needs a running time or an IMDb id to go on', () => {
    const check = checkMovie(
      'glasswing_1931',
      FILM_DOC,
      filmItem(),
      movieCtx({ ...FILM, runtime: undefined, imdbId: undefined }),
      URL
    );
    assert.equal(check.ok, false);
  });

  it('a film not in the torrent is not planned', async () => {
    const check = checkMovie(
      'glasswing_1931',
      FILM_DOC,
      filmItem(),
      movieCtx(),
      URL
    );
    assert.ok(check.ok);
    const { summary, plan } = await planMovie(
      check.picks,
      torrentOf('glasswing_1931', [['Other.mp4', MB]]),
      movieCtx()
    );
    assert.equal(summary.fill, 0);
    assert.equal(plan[0].reason, 'Not in the item’s torrent');
  });
});

describe('archive.org: what can’t be downloaded', () => {
  it('passes over lending, stream-only, dark and torrentless items', () => {
    assert.match(
      restriction(
        'glasswing_1931',
        filmItem({ 'access-restricted-item': 'true' })
      )!,
      /lending library/
    );
    assert.match(
      restriction('glasswing_1931', filmItem({ collection: ['inlibrary'] }))!,
      /inlibrary/
    );
    assert.match(
      restriction('glasswing_1931', filmItem({ collection: ['stream_only'] }))!,
      /stream_only/
    );
    assert.equal(
      restriction('glasswing_1931', { ...filmItem(), is_dark: true }),
      'Taken down on archive.org'
    );
    const item = filmItem();
    item.files = item.files!.filter((f) => !f.name.endsWith('.torrent'));
    assert.equal(
      restriction('glasswing_1931', item),
      'archive.org offers no torrent for it'
    );
    assert.equal(restriction('glasswing_1931', filmItem()), null);
    assert.equal(
      restriction('glasswing_1931', {}),
      'archive.org has no such item'
    );
    // A dark item comes back with nothing but is_dark.
    assert.equal(
      restriction('glasswing_1931', { is_dark: true }),
      'Taken down on archive.org'
    );
    // access-restricted-item is the string "true", as on tvnews items.
    assert.equal(
      restriction(
        'glasswing_1931',
        filmItem({ 'access-restricted-item': 'false' })
      ),
      null
    );
    assert.match(
      restriction(
        'glasswing_1931',
        filmItem({ collection: ['feature_films', 'printdisabled'] })
      )!,
      /printdisabled/
    );
  });

  it('never takes a private file', () => {
    const item = filmItem();
    item.files = item.files!.map((f) =>
      f.name.endsWith('.mpeg') ? { ...f, private: 'true' } : f
    );
    const check = checkMovie('glasswing_1931', FILM_DOC, item, movieCtx(), URL);
    assert.ok(check.ok);
    assert.equal(check.picks[0].file.name, 'Glasswing.mp4');
    assert.ok(check.find.reasons.some((r) => /derivative/.test(r)));
  });
});

/* ------------------------------- episodes ------------------------------- */

const ep = (
  id: number,
  season: number,
  episode: number,
  title: string,
  hasFile = false,
  airDateUtc = '1955-01-01T00:00:00Z'
): SonarrEpisode => ({
  id,
  seriesId: 8,
  seasonNumber: season,
  episodeNumber: episode,
  title,
  hasFile,
  monitored: true,
  episodeFileId: hasFile ? 900 + id : 0,
  airDateUtc,
});

const EPISODES = [
  ep(101, 1, 1, 'The Pier', true),
  ep(102, 1, 2, 'Fog Bell'),
  ep(103, 1, 3, 'Tide Tables', false, '1955-03-14T20:00:00Z'),
  ep(104, 1, 4, 'Night Ferry'),
];

const seriesCtx = (): SeriesContext => ({
  series: {
    id: 8,
    title: 'Harbour Lights',
    runtime: 25,
    seriesType: 'standard',
  } as SeriesContext['series'],
  episodes: EPISODES,
  files: [],
  profile: PROFILE,
  names: ['Harbour Lights'],
  sonarr: {
    parse: async (title: string) => {
      const m = title.match(/^Harbour Lights - S(\d+)E(\d+)/);
      if (!m) return { title };
      const found = EPISODES.find(
        (e) =>
          e.seasonNumber === Number(m[1]) && e.episodeNumber === Number(m[2])
      );
      return {
        title,
        series: { id: 8, title: 'Harbour Lights' },
        episodes: found ? [found] : [],
        parsedEpisodeInfo: { quality: WEBRIP_480 },
      };
    },
  } as unknown as BackfillSonarr,
});

const SERIES_ITEM: ArchiveItem = {
  metadata: {
    identifier: 'harbour_lights_tv',
    title: 'Harbour Lights (1955 TV series)',
    collection: ['classic_tv'],
    licenseurl: 'https://creativecommons.org/licenses/by-nc/4.0/',
  },
  files: [
    {
      name: 'Harbour Lights S01E01 The Pier.mp4',
      source: 'original',
      size: String(200 * MB),
      length: '1500',
    },
    {
      name: 'Harbour Lights S01E02 Fog Bell.mp4',
      source: 'original',
      size: String(200 * MB),
      length: '1490',
    },
    {
      name: 'Harbour Lights 1955-03-14.mp4',
      source: 'original',
      size: String(200 * MB),
      length: '1510',
    },
    // A promo, not the episode.
    {
      name: 'Harbour Lights S01E04 promo clip.mp4',
      source: 'original',
      size: String(10 * MB),
      length: '60',
    },
    {
      name: 'harbour_lights_tv_archive.torrent',
      source: 'metadata',
      format: 'Archive BitTorrent',
    },
  ],
};

describe('archive.org: episodes', () => {
  it('picks the missing episodes out of a many-episode item', async () => {
    const missing = EPISODES.filter((e) => !e.hasFile);
    const check = checkSeries(
      'harbour_lights_tv',
      {
        identifier: 'harbour_lights_tv',
        title: 'Harbour Lights (1955 TV series)',
      },
      SERIES_ITEM,
      seriesCtx(),
      missing,
      URL
    );
    assert.ok(check.ok);
    const picked = check.picks.map((p) => [p.episode!.id, p.file.name]);
    assert.deepEqual(picked, [
      [102, 'Harbour Lights S01E02 Fog Bell.mp4'],
      [103, 'Harbour Lights 1955-03-14.mp4'],
    ]);
    assert.equal(check.find.confidence, 'medium', 'one by air date');

    const torrent = torrentOf('harbour_lights_tv', [
      ['Harbour Lights S01E01 The Pier.mp4', 200 * MB],
      ['Harbour Lights S01E02 Fog Bell.mp4', 200 * MB],
      ['Harbour Lights 1955-03-14.mp4', 200 * MB],
    ]);
    const { plan, summary } = await planSeries(
      check.picks,
      torrent,
      seriesCtx()
    );
    assert.equal(summary.fill, 2);
    assert.deepEqual(
      plan.map((e) => [e.index, e.episodeIds]),
      [
        [1, [102]],
        [2, [103]],
      ]
    );
  });

  it('turns down an item named for another series', () => {
    const check = checkSeries(
      'other',
      { identifier: 'other', title: 'Lantern Song' },
      {
        ...SERIES_ITEM,
        metadata: { ...SERIES_ITEM.metadata, title: 'Lantern Song' },
      },
      seriesCtx(),
      EPISODES,
      URL
    );
    assert.equal(check.ok, false);
  });
});

/* -------------------------------- albums -------------------------------- */

const track = (
  id: number,
  n: number,
  title: string,
  seconds: number
): AlbumTrack => ({
  id,
  albumId: 70,
  title,
  absoluteTrackNumber: n,
  albumReleaseId: 9,
  hasFile: false,
  duration: seconds * 1000,
});

const TRACKS = [
  track(501, 1, 'Opening', 200),
  track(502, 2, 'Lantern Song', 245),
  track(503, 3, 'Static Garden', 312),
];

const albumCtx = (): AlbumContext => ({
  album: {
    id: 70,
    title: 'Static Garden',
    artistId: 7,
    releases: [
      {
        id: 9,
        albumId: 70,
        foreignReleaseId: 'std',
        title: 'Static Garden',
        status: 'Official',
        trackCount: 3,
        format: 'Digital Media',
        monitored: true,
      },
    ],
  } as AlbumContext['album'],
  artist: { id: 7, artistName: 'Glasswing' } as AlbumContext['artist'],
  tracks: TRACKS,
  files: [],
  profile: {
    ...PROFILE,
    items: [
      { quality: { id: 2, name: 'MP3-320' }, allowed: true },
      { quality: { id: 6, name: 'FLAC' }, allowed: true },
    ],
  },
  names: ['Glasswing Static Garden', 'Static Garden'],
  lidarr: {
    parse: async (title: string) => ({
      title,
      parsedAlbumInfo: {
        quality: /FLAC/.test(title)
          ? { quality: { id: 6, name: 'FLAC' } }
          : { quality: { id: 2, name: 'MP3-320' } },
      },
    }),
  } as unknown as BackfillLidarr,
  editionTracks: async () => TRACKS,
});

const audio = (
  name: string,
  format: string,
  title: string,
  n: number,
  length: number,
  source = 'original'
) => ({
  name,
  format,
  title,
  track: String(n),
  length: String(length),
  size: String(20 * MB),
  source,
});

const ALBUM_ITEM: ArchiveItem = {
  metadata: {
    identifier: 'glasswing_static_garden',
    title: 'Static Garden',
    creator: 'Glasswing',
    collection: ['netlabels'],
    licenseurl: 'https://creativecommons.org/licenses/by-sa/3.0/',
  },
  files: [
    audio('gw01.flac', 'Flac', 'Opening', 1, 201),
    audio('gw02.flac', 'Flac', 'Lantern Song', 2, 244),
    audio('gw03.flac', 'Flac', 'Static Garden', 3, 313),
    audio('gw01.mp3', 'VBR MP3', 'Opening', 1, 201, 'derivative'),
    audio('gw02.mp3', 'VBR MP3', 'Lantern Song', 2, 244, 'derivative'),
    audio('gw03.mp3', 'VBR MP3', 'Static Garden', 3, 313, 'derivative'),
    {
      name: 'glasswing_static_garden_archive.torrent',
      format: 'Archive BitTorrent',
      source: 'metadata',
    },
  ],
};

const ALBUM_TORRENT = torrentOf('glasswing_static_garden', [
  ['gw01.flac', 20 * MB],
  ['gw01.mp3', 20 * MB],
  ['gw02.flac', 20 * MB],
  ['gw02.mp3', 20 * MB],
  ['gw03.flac', 20 * MB],
  ['gw03.mp3', 20 * MB],
]);

describe('archive.org: albums', () => {
  it('matches an album by its track list, lossless first', async () => {
    const check = checkAlbum(
      'glasswing_static_garden',
      {
        identifier: 'glasswing_static_garden',
        title: 'Static Garden',
        creator: 'Glasswing',
      },
      ALBUM_ITEM,
      albumCtx(),
      URL
    );
    assert.ok(check.ok);
    assert.equal(check.find.format, 'FLAC');
    assert.deepEqual(
      check.picks.map((p) => p.file.name),
      ['gw01.flac', 'gw02.flac', 'gw03.flac']
    );
    const { plan, summary, reasons } = await planAlbum(
      check.picks,
      ALBUM_TORRENT,
      albumCtx(),
      'FLAC',
      check.find
    );
    assert.equal(summary.fill, 3);
    assert.deepEqual(
      plan.map((e) => [e.path, e.episodeIds[0], e.quality?.quality.name]),
      [
        ['glasswing_static_garden/gw01.flac', 501, 'FLAC'],
        ['glasswing_static_garden/gw02.flac', 502, 'FLAC'],
        ['glasswing_static_garden/gw03.flac', 503, 'FLAC'],
      ]
    );
    assert.ok(reasons.includes('3 of 3 tracks matched by title or number'));
    assert.equal(check.find.confidence, 'high');
  });

  it('leaves out a track whose length is another take’s', async () => {
    const item = structuredClone(ALBUM_ITEM);
    item.files![1].length = '400';
    const check = checkAlbum(
      'glasswing_static_garden',
      { identifier: 'glasswing_static_garden' },
      item,
      albumCtx(),
      URL
    );
    assert.ok(check.ok);
    const { plan, summary } = await planAlbum(
      check.picks,
      ALBUM_TORRENT,
      albumCtx(),
      'FLAC',
      check.find
    );
    assert.equal(summary.fill, 2);
    assert.equal(
      plan.find((e) => e.episodeIds[0] === 502)?.reason,
      'Runs 6:40, the track 4:05'
    );
    assert.equal(check.find.confidence, 'medium');
  });

  it('reads archive.org’s audio formats, lossless first', () => {
    const kind = (name: string, format: string) =>
      audioKind({ name, format })?.label;
    assert.equal(kind('a.flac', '24bit Flac'), 'FLAC 24bit');
    assert.equal(kind('a.flac', 'Flac'), 'FLAC');
    assert.equal(kind('a.flac', 'FLAC'), 'FLAC');
    assert.equal(kind('a.mp3', 'VBR MP3'), 'MP3-VBR-V0');
    assert.equal(kind('a.mp3', '320Kbps MP3'), 'MP3-320');
    assert.equal(kind('a.mp3', '128Kbps MP3'), 'MP3-128');
    assert.equal(kind('a.ogg', 'Ogg Vorbis'), undefined);
    assert.equal(kind('a.ffp', 'Flac FingerPrint'), undefined);
    const rank = (name: string, format: string) =>
      audioKind({ name, format })!.rank;
    assert.ok(rank('a.flac', '24bit Flac') < rank('a.flac', 'Flac'));
    assert.ok(rank('a.flac', 'Flac') < rank('a.mp3', '320Kbps MP3'));
    assert.ok(rank('a.mp3', '320Kbps MP3') < rank('a.mp3', 'VBR MP3'));
    assert.ok(rank('a.mp3', 'VBR MP3') < rank('a.mp3', '128Kbps MP3'));
    assert.ok(rank('a.mp3', '128Kbps MP3') < rank('a.mp3', '64Kbps MP3'));
  });

  it('takes a live recording’s VBR MP3s over its low-bitrate ones and Ogg', () => {
    const item: ArchiveItem = {
      metadata: {
        identifier: 'gw2001-05-08',
        title: 'Static Garden',
        creator: 'Glasswing',
        collection: ['Glasswing', 'etree'],
      },
      files: [
        ...ALBUM_ITEM.files!.filter((f) => f.name.endsWith('.mp3')),
        audio('gw01_64kb.mp3', '64Kbps MP3', 'Opening', 1, 201, 'derivative'),
        audio(
          'gw02_64kb.mp3',
          '64Kbps MP3',
          'Lantern Song',
          2,
          244,
          'derivative'
        ),
        audio(
          'gw03_64kb.mp3',
          '64Kbps MP3',
          'Static Garden',
          3,
          313,
          'derivative'
        ),
        audio('gw01.ogg', 'Ogg Vorbis', 'Opening', 1, 201, 'derivative'),
        audio('gw02.ogg', 'Ogg Vorbis', 'Lantern Song', 2, 244, 'derivative'),
        audio('gw03.ogg', 'Ogg Vorbis', 'Static Garden', 3, 313, 'derivative'),
        { name: 'gw.ffp', format: 'Flac FingerPrint', source: 'original' },
        {
          name: 'gw2001-05-08_archive.torrent',
          format: 'Archive BitTorrent',
          source: 'metadata',
        },
      ],
    };
    // Lengths as "MM:SS" here, as some audio items give them.
    item.files![0].length = '3:21';
    item.files![1].length = '4:04';
    item.files![2].length = '5:13';
    const check = checkAlbum(
      'gw2001-05-08',
      { identifier: 'gw2001-05-08' },
      item,
      albumCtx(),
      URL
    );
    assert.ok(check.ok);
    assert.equal(check.find.format, 'MP3-VBR-V0');
    assert.deepEqual(
      check.picks.map((p) => p.file.name),
      ['gw01.mp3', 'gw02.mp3', 'gw03.mp3']
    );
  });

  it('turns down another artist’s album of the same name', () => {
    const check = checkAlbum(
      'x',
      { identifier: 'x' },
      {
        ...ALBUM_ITEM,
        metadata: { ...ALBUM_ITEM.metadata, creator: 'Lantern Song' },
      },
      albumCtx(),
      URL
    );
    assert.equal(check.ok, false);
  });
});

describe('archive.org: settings and queries', () => {
  it('is off unless turned on, and then per kind of title', () => {
    assert.equal(archiveSearches(BACKFILL_DEFAULTS, 'movie'), false);
    const on = {
      archiveOrg: { enabled: true, movies: true, series: false, music: true },
    };
    assert.equal(archiveSearches(on, 'movie'), true);
    assert.equal(archiveSearches(on, 'series'), false);
    assert.equal(archiveSearches(on, 'album'), true);
  });

  it('builds queries by title, IMDb id and artist, leaving lending items out', () => {
    assert.equal(
      movieQuery(['Glasswing'], 'tt7700001', 9001),
      '(title:("Glasswing") OR external-identifier:("urn:imdb:tt7700001") OR external-identifier:("urn:themoviedb:9001")) AND mediatype:(movies) AND NOT collection:(inlibrary OR lendinglibrary OR printdisabled OR stream_only OR internetarchivebooks)'
    );
    assert.match(
      albumQuery('Glasswing', 'Static "Garden"'),
      /^creator:\("Glasswing"\) AND title:\("Static Garden"\) AND mediatype:\(audio OR etree\)/
    );
  });

  it('reads lengths and guids', () => {
    assert.equal(seconds('4310.2'), 4310.2);
    assert.equal(seconds('362.74'), 362.74);
    assert.equal(seconds('03:25'), 205);
    assert.equal(seconds('4:05'), 245);
    assert.equal(seconds('1:01:01'), 3661);
    assert.equal(seconds(''), undefined);
    const own = {
      guid: archiveGuid('glasswing_1931'),
      indexer: 'archive.org',
      indexerId: -1,
    };
    assert.equal(archiveIdOf(own), 'glasswing_1931');
    assert.equal(archiveIdOf({ ...own, guid: 'https://indexer/1' }), null);
    // An indexer's release naming itself so is not an archive.org find.
    assert.equal(archiveIdOf({ ...own, indexerId: 3 }), null);
    assert.equal(archiveIdOf({ ...own, indexer: 'Knaben' }), null);
    assert.equal(archiveIdOf({ guid: own.guid }), null);
    assert.equal(archiveIdOf({ ...own, guid: 'archive.org:' }), null);
  });
});

/* ---------------------------- review cases ----------------------------- */

const video = (
  name: string,
  over: Partial<NonNullable<ArchiveItem['files']>[number]> = {}
) => ({
  name,
  source: 'original',
  format: 'h.264',
  size: String(200 * MB),
  ...over,
});

const itemOf = (
  identifier: string,
  title: string,
  files: NonNullable<ArchiveItem['files']>,
  meta: Partial<ArchiveItem['metadata']> = {}
): ArchiveItem => ({
  metadata: { identifier, title, collection: ['classic_tv'], ...meta },
  files: [
    ...files,
    {
      name: `${identifier}_archive.torrent`,
      source: 'metadata',
      format: 'Archive BitTorrent',
    },
  ],
});

/** A series context for another name, with the same episodes. */
const namedCtx = (name: string): SeriesContext => {
  const ctx = seriesCtx();
  return {
    ...ctx,
    series: { ...ctx.series, title: name },
    names: [name],
  };
};

describe('archive.org: series names and episodes, strictly', () => {
  const missing = EPISODES.filter((e) => !e.hasFile);
  const check = (ctx: SeriesContext, item: ArchiveItem) =>
    checkSeries(
      item.metadata!.identifier!,
      { identifier: item.metadata!.identifier! },
      item,
      ctx,
      missing,
      URL
    );

  it('does not take "Lost in Space" for "Lost"', () => {
    const lostInSpace = itemOf('lost_in_space', 'Lost in Space', [
      video('Lost in Space S01E02.mp4', { length: '1500' }),
    ]);
    const asItem = check(namedCtx('Lost'), lostInSpace);
    assert.equal(asItem.ok, false);
    assert.equal(!asItem.ok && asItem.unrelated, true);
    // Its files under an item titled "Lost": still another series.
    const misfiled = itemOf('lost_tv', 'Lost', [
      video('Lost in Space S01E02.mp4', { length: '1500' }),
    ]);
    const asFiles = check(namedCtx('Lost'), misfiled);
    assert.deepEqual(asFiles, {
      ok: false,
      problem: 'Its files are named for another series',
    });
    assert.equal(seriesNameOf('Lost in Space S01E02'), 'Lost in Space');
    assert.equal(
      seriesNameOf('Harbour Lights (1955) - S01E02 - Fog Bell'),
      'Harbour Lights'
    );
    assert.equal(seriesNameOf('Harbour.Lights.1x02.avi'), 'Harbour Lights');
  });

  it('does not take "TLW 1x02" for "The Lost World"', () => {
    const tlw = itemOf('tlw', 'TLW 1x02', [
      video('TLW 1x02.avi', { length: '1500' }),
    ]);
    const result = check(namedCtx('The Lost World'), tlw);
    assert.equal(!result.ok && result.unrelated, true);
  });

  it('reads names written with underscores', () => {
    const item = itemOf('hl', 'Harbour Lights', [
      video('harbour_lights_s01e02.mp4', { length: '1500' }),
      video('harbour_lights_s01e04_trailer.mp4', { length: '1500' }),
    ]);
    const result = check(seriesCtx(), item);
    assert.ok(result.ok);
    assert.deepEqual(
      result.picks.map((p) => p.episode!.id),
      [102]
    );
    const both = itemOf('hl', 'Harbour Lights', [
      video('harbour_lights_s01e02e03.mp4', { length: '1500' }),
    ]);
    assert.equal(check(seriesCtx(), both).ok, false);
  });

  it('spots a trailer though one of the names has no letters', () => {
    const ctx = seriesCtx();
    const item = itemOf('hl', 'Harbour Lights', [
      video('Harbour Lights S01E02 trailer.mp4', { length: '1500' }),
    ]);
    const named = { ...ctx, names: [...ctx.names, '???'] };
    assert.equal(check(named, item).ok, false);
  });

  it('is never sure of an episode whose running time is unknown', () => {
    const item = itemOf('hl_s01e02', 'Harbour Lights S01E02', [
      video('hl.mp4'),
    ]);
    const result = check(seriesCtx(), item);
    assert.ok(result.ok);
    assert.equal(result.picks[0].episode!.id, 102);
    assert.equal(result.find.confidence, 'medium');
    assert.ok(result.find.reasons.includes('Running time not checked'));
    // Timed and numbered: sure.
    const timed = itemOf('hl_s01e02', 'Harbour Lights S01E02', [
      video('hl.mp4', { length: '1490' }),
    ]);
    const sure = check(seriesCtx(), timed);
    assert.ok(sure.ok);
    assert.equal(sure.find.confidence, 'high');
  });

  it('turns down a file far from an episode’s length', () => {
    // 35 minutes for a 25-minute episode.
    const item = itemOf('hl', 'Harbour Lights', [
      video('Harbour Lights S01E02.mp4', { length: '2100' }),
    ]);
    assert.deepEqual(check(seriesCtx(), item), {
      ok: false,
      problem: 'Its files don’t run an episode’s length',
    });
    assert.equal(episodeLength(29 * 60, 25), true);
    assert.equal(episodeLength(35 * 60, 25), false);
  });

  it('leaves out two episodes in one file, however they are named', () => {
    const byFileTitle = itemOf('hl', 'Harbour Lights', [
      video('hl_02.mp4', {
        length: '1500',
        title: 'Harbour Lights S01E02E03',
      }),
    ]);
    assert.equal(check(seriesCtx(), byFileTitle).ok, false);
    const byItemTitle = itemOf('hl_2', 'Harbour Lights S01E02-03', [
      video('hl.mp4', { length: '1500' }),
    ]);
    assert.equal(check(seriesCtx(), byItemTitle).ok, false);
  });
});

describe('archive.org: films, strictly', () => {
  it('does not take another item on the film’s id alone', () => {
    // Uploader-set id, another title, no year, no running time.
    const item = itemOf(
      'totally_other',
      'Totally Other',
      [video('Totally_Other.mp4', { size: String(600 * MB) })],
      { 'external-identifier': 'urn:imdb:tt7700001' }
    );
    const result = checkMovie(
      'totally_other',
      { identifier: 'totally_other' },
      item,
      movieCtx(),
      URL
    );
    assert.equal(result.ok, false);
    assert.match(
      !result.ok ? result.problem : '',
      /^Only its id agrees; its title and its year and its running time could not be checked$/
    );
  });

  it('skips trailers and reels, even with the film’s id, for the film itself', () => {
    const item = itemOf(
      'glasswing_1931',
      'Glasswing (1931)',
      [
        video('trailers_reel.mp4', { size: String(900 * MB) }),
        video('Glasswing.mp4', { size: String(400 * MB), length: '4310' }),
      ],
      { 'external-identifier': 'urn:imdb:tt7700001' }
    );
    const result = checkMovie(
      'glasswing_1931',
      FILM_DOC,
      item,
      movieCtx(),
      URL
    );
    assert.ok(result.ok);
    assert.equal(result.picks[0].file.name, 'Glasswing.mp4');
    const onlyTrailers = itemOf(
      'glasswing_trailers',
      'Glasswing',
      [video('Glasswing_trailer.mp4'), video('Glasswing - Featurette.mp4')],
      { 'external-identifier': 'urn:imdb:tt7700001', year: '1931' }
    );
    const none = checkMovie(
      'glasswing_trailers',
      FILM_DOC,
      onlyTrailers,
      movieCtx(),
      URL
    );
    assert.deepEqual(none, { ok: false, problem: 'No video file in it' });
    // A word of the film's own name is not an extra.
    const reel = checkMovie(
      'reel_life',
      { identifier: 'reel_life' },
      itemOf('reel_life', 'Reel Life (1931)', [
        video('Reel_Life.mp4', { length: '4310' }),
      ]),
      movieCtx({ ...FILM, title: 'Reel Life', imdbId: undefined }),
      URL
    );
    assert.ok(reel.ok);
  });

  it('lets an id stand in for one unchecked thing, and is then never sure', () => {
    const item = itemOf(
      'glasswing_1931',
      'Glasswing',
      [video('Glasswing.mp4', { length: '4310', height: '480' })],
      { 'external-identifier': 'urn:themoviedb:9001' }
    );
    const result = checkMovie(
      'glasswing_1931',
      { identifier: 'glasswing_1931' },
      item,
      movieCtx(),
      URL
    );
    assert.ok(result.ok);
    assert.ok(
      result.find.reasons.includes(
        "its year not checked: taken on the id's word"
      )
    );
    assert.equal(result.find.confidence, 'high');
    const untimed = checkMovie(
      'glasswing_1931',
      FILM_DOC,
      itemOf('glasswing_1931', 'Glasswing (1931)', [video('Glasswing.mp4')], {
        'external-identifier': 'urn:themoviedb:9001',
      }),
      movieCtx(),
      URL
    );
    assert.ok(untimed.ok);
    assert.equal(untimed.find.confidence, 'medium');
  });

  it('prefers the year in the title over a date that is the upload’s', () => {
    const item = itemOf(
      'glasswing_1931',
      'Glasswing (1931)',
      [video('Glasswing.mp4', { length: '4310' })],
      { date: '2009-05-01' }
    );
    const result = checkMovie(
      'glasswing_1931',
      { identifier: 'glasswing_1931' },
      item,
      movieCtx({ ...FILM, imdbId: undefined }),
      URL
    );
    assert.ok(result.ok);
    assert.equal(result.find.year, 1931);
  });

  it('judges quality from the picture size, never better than it is', () => {
    assert.equal(qualityWords({}), '');
    assert.equal(qualityWords({ height: '240', width: '320' }), 'SDTV');
    assert.equal(qualityWords({ height: '416', width: '560' }), 'DVDRip');
    assert.equal(qualityWords({ height: '576', width: '720' }), 'DVDRip');
    assert.equal(qualityWords({ height: '544', width: '1280' }), '720p WEBRip');
    assert.equal(qualityWords({ height: '720' }), '720p WEBRip');
    assert.equal(
      qualityWords({ height: '1080', width: '1920' }),
      '1080p WEBRip'
    );
    assert.equal(
      qualityWords({ height: '2160', width: '3840' }),
      '2160p WEBRip'
    );
    // No size given: nothing for the *arr to read, so Unknown.
    const result = checkMovie(
      'glasswing_1931',
      FILM_DOC,
      itemOf('glasswing_1931', 'Glasswing (1931)', [
        video('Glasswing.mp4', { length: '4310' }),
      ]),
      movieCtx(),
      URL
    );
    assert.ok(result.ok);
    assert.equal(result.picks[0].judgedAs, 'Glasswing (1931)');
    assert.ok(
      result.find.reasons.includes(
        'archive.org gives no picture size: quality unknown'
      )
    );
  });
});

describe('archive.org: screening search results', () => {
  it('reaches the right film far down the results, before opening any', () => {
    const docs: ArchiveDoc[] = [
      { identifier: 'talk_1', title: 'Glasswing Tonight: Episode 4' },
      { identifier: 'clip_2', title: 'Glasswing clip', year: '1931' },
      { identifier: 'review_3', title: 'Reviewing Glasswing' },
      { identifier: 'remake_4', title: 'Glasswing', year: '1958' },
      {
        identifier: 'other_5',
        title: 'Glasswing',
        'external-identifier': 'urn:imdb:tt0000002',
      },
      { identifier: 'talk_6', title: 'The Glasswing Hour' },
      { identifier: 'talk_7', title: 'Glasswing (1931) commentary' },
      {
        identifier: 'nearby_8',
        title: 'Glasswing',
        year: '1932',
        downloads: 999,
      },
      {
        identifier: 'glasswing_1931',
        title: 'Glasswing (1931)',
        date: '2011-02-03',
        downloads: 50,
        'external-identifier': ['youtube:x', 'urn:imdb:tt7700001'],
      },
      { identifier: 'plain_10', title: 'Glasswing', downloads: 5000 },
    ];
    const screened = screenDocs(docs, { kind: 'movie', ctx: movieCtx() });
    assert.deepEqual(
      screened.map((d) => d.identifier),
      ['glasswing_1931', 'plain_10', 'nearby_8']
    );
  });

  it('keeps series and albums by their names', () => {
    const series = screenDocs(
      [
        { identifier: 'a', title: 'Lost in Space S01E02' },
        { identifier: 'b', title: 'Harbour Lights S01E02', downloads: 3 },
        {
          identifier: 'c',
          title: 'Harbour Lights - Night Ferry',
          downloads: 9,
        },
        { identifier: 'd', title: 'Harbour Lights Revisited' },
      ],
      { kind: 'series', ctx: seriesCtx() }
    );
    assert.deepEqual(
      series.map((d) => d.identifier),
      ['b', 'c']
    );
    const albums = screenDocs(
      [
        { identifier: 'x', title: 'Static Garden', creator: 'Lantern Song' },
        { identifier: 'y', title: 'Static Garden', creator: 'Glasswing' },
      ],
      { kind: 'album', ctx: albumCtx() }
    );
    assert.deepEqual(
      albums.map((d) => d.identifier),
      ['y']
    );
  });
});

/* --------------------------- second review ----------------------------- */

const LOST_EPISODES = [
  ep(201, 1, 1, 'Pilot', true),
  ep(202, 1, 2, 'Tabula Rasa'),
  ep(203, 1, 3, 'The Interview'),
  ep(204, 1, 4, 'Bonus Round'),
];

/** "Lost", with episodes whose titles sound like extras. */
const lostCtx = (): SeriesContext => ({
  ...namedCtx('Lost'),
  episodes: LOST_EPISODES,
});

describe('archive.org: episodes named by their titles', () => {
  const missing = LOST_EPISODES.filter((e) => !e.hasFile);
  const check = (ctx: SeriesContext, item: ArchiveItem) =>
    checkSeries(
      item.metadata!.identifier!,
      { identifier: item.metadata!.identifier! },
      item,
      ctx,
      missing,
      URL
    );

  it('takes files named by episode title, not as another series', () => {
    const item = itemOf('lost', 'Lost', [
      video('Lost - Tabula Rasa.mp4', { length: '1500' }),
    ]);
    const result = check(lostCtx(), item);
    assert.ok(result.ok, !result.ok ? result.problem : '');
    assert.equal(result.picks[0].episode!.id, 202);
    // The series name and the title, nothing between.
    const plain = itemOf('hl', 'Harbour Lights', [
      video('Harbour Lights Fog Bell.mp4', { length: '1500' }),
    ]);
    const hl = checkSeries(
      'hl',
      { identifier: 'hl' },
      plain,
      seriesCtx(),
      EPISODES.filter((e) => !e.hasFile),
      URL
    );
    assert.ok(hl.ok, !hl.ok ? hl.problem : '');
    assert.equal(hl.picks[0].episode!.id, 102);
    // Numbered file whose own title says the episode title.
    const titled = itemOf('lost', 'Lost', [
      video('S01E02.mp4', { length: '1500', title: 'Lost - Tabula Rasa' }),
    ]);
    const byNumber = check(lostCtx(), titled);
    assert.ok(byNumber.ok, !byNumber.ok ? byNumber.problem : '');
    assert.equal(byNumber.picks[0].episode!.id, 202);
  });

  it('keeps episodes whose titles hold an extra’s word', () => {
    const item = itemOf('lost', 'Lost', [
      video('Lost S01E03 The Interview.mp4', { length: '1500' }),
      video('Lost S01E04 Bonus Round.mp4', { length: '1500' }),
      // Numbered, but a promo all the same.
      video('Lost S01E02 promo.mp4', { length: '1500' }),
    ]);
    const result = check(lostCtx(), item);
    assert.ok(result.ok);
    assert.deepEqual(
      result.picks.map((p) => p.episode!.id),
      [203, 204]
    );
  });

  it('takes the usual ways a whole series is titled', () => {
    for (const title of [
      'Lost - Complete Series',
      'Lost: The Complete First Season',
      'Lost TV Show Episodes',
      'Lost (TV Series 2004)',
      'Lost Season 1',
    ]) {
      const item = itemOf('lost', title, [
        video('Lost S01E02.mp4', { length: '1500' }),
      ]);
      const result = check(lostCtx(), item);
      assert.ok(result.ok, `${title}: ${!result.ok ? result.problem : ''}`);
      assert.equal(
        screenDocs([{ identifier: 'lost', title }], {
          kind: 'series',
          ctx: lostCtx(),
        }).length,
        1,
        title
      );
    }
    for (const title of ['Lost in Space', 'Lost in Space: Complete Series']) {
      const item = itemOf('lis', title, [
        video('Lost S01E02.mp4', { length: '1500' }),
      ]);
      assert.equal(check(lostCtx(), item).ok, false, title);
    }
    assert.equal(seriesNameOf('Lost (TV Series 2004)'), 'Lost');
  });
});

describe('archive.org: films, second look', () => {
  it('times the original by archive.org’s copy of it, and takes the original', () => {
    const item = itemOf('glasswing_1931', 'Glasswing (1931)', [
      video('Glasswing.mpeg', { size: String(900 * MB), height: '480' }),
      video('Glasswing.mp4', {
        source: 'derivative',
        original: 'Glasswing.mpeg',
        size: String(400 * MB),
        length: '4310',
        height: '480',
      }),
    ]);
    const result = checkMovie(
      'glasswing_1931',
      FILM_DOC,
      item,
      movieCtx(),
      URL
    );
    assert.ok(result.ok);
    assert.equal(result.picks[0].file.name, 'Glasswing.mpeg');
    assert.equal(result.find.confidence, 'high');
  });

  it('lets an id overrule a year that is only the upload’s date', () => {
    const item = itemOf(
      'glasswing_1931',
      'Glasswing',
      [video('Glasswing.mp4', { length: '4310' })],
      { date: '2011-02-03', 'external-identifier': 'urn:imdb:tt7700001' }
    );
    const doc = {
      identifier: 'glasswing_1931',
      title: 'Glasswing',
      date: '2011-02-03',
      'external-identifier': 'urn:imdb:tt7700001',
    };
    const result = checkMovie('glasswing_1931', doc, item, movieCtx(), URL);
    assert.ok(result.ok, !result.ok ? result.problem : '');
    assert.equal(result.find.year, undefined);
    assert.ok(result.find.reasons.some((r) => /^Dated 2011/.test(r)));
    assert.equal(
      screenDocs([doc], { kind: 'movie', ctx: movieCtx() }).length,
      1
    );
    // A year the item states is not overruled.
    const stated = checkMovie(
      'glasswing_1931',
      { ...doc, year: '2011' },
      { ...item, metadata: { ...item.metadata, year: '2011' } },
      movieCtx(),
      URL
    );
    assert.equal(stated.ok, false);
  });

  it('takes a film with no year on its exact title and running time, never surely', () => {
    const item = itemOf('glasswing', 'Glasswing', [
      video('Glasswing.mp4', { length: '4330' }),
    ]);
    const ctx = movieCtx({ ...FILM, imdbId: undefined, tmdbId: 0 });
    const result = checkMovie(
      'glasswing',
      { identifier: 'glasswing', title: 'Glasswing' },
      item,
      ctx,
      URL
    );
    assert.ok(result.ok, !result.ok ? result.problem : '');
    assert.equal(result.find.confidence, 'medium');
    // Four minutes off: not enough without a year.
    const off = itemOf('glasswing', 'Glasswing', [
      video('Glasswing.mp4', { length: String(76 * 60) }),
    ]);
    assert.equal(
      checkMovie('glasswing', { identifier: 'glasswing' }, off, ctx, URL).ok,
      false
    );
  });

  it('never judges a small picture better than SDTV, and names qualities plainly', () => {
    assert.equal(qualityWords({ height: '360', width: '640' }), 'SDTV');
    assert.equal(qualityWords({ width: '640' }), 'SDTV');
    assert.equal(qualityWords({ height: '480', width: '640' }), 'DVDRip');
    assert.equal(
      qualityWords({ height: '480', width: '640' }, 'series'),
      '480p WEBRip'
    );
    const hd = checkMovie(
      'glasswing_1931',
      FILM_DOC,
      itemOf('glasswing_1931', 'Glasswing (1931)', [
        video('Glasswing.mp4', {
          length: '4310',
          height: '1080',
          width: '1440',
        }),
      ]),
      movieCtx(),
      URL
    );
    assert.ok(hd.ok);
    assert.ok(
      hd.find.reasons.includes(
        'Quality judged from its 1440×1080 picture: 1080p'
      )
    );
    assert.equal(hd.picks[0].judgedAs, 'Glasswing (1931) 1080p WEBRip');
  });
});

describe('archive.org: albums, second look', () => {
  const albumOf = (files: NonNullable<ArchiveItem['files']>): ArchiveItem => ({
    ...ALBUM_ITEM,
    files: [
      ...files,
      {
        name: 'glasswing_static_garden_archive.torrent',
        format: 'Archive BitTorrent',
        source: 'metadata',
      },
    ],
  });
  const plan = async (item: ArchiveItem) => {
    const check = checkAlbum(
      'glasswing_static_garden',
      { identifier: 'glasswing_static_garden' },
      item,
      albumCtx(),
      URL
    );
    assert.ok(check.ok);
    const torrent = torrentOf(
      'glasswing_static_garden',
      item
        .files!.filter((f) => f.source !== 'metadata')
        .map((f) => [f.name, 20 * MB] as [string, number])
    );
    const judged = await planAlbum(
      check.picks,
      torrent,
      albumCtx(),
      check.find.format ?? '',
      check.find
    );
    return { ...judged, find: check.find };
  };
  const untimed = (name: string, title: string, n: number) => {
    const file: Record<string, unknown> = audio(name, 'Flac', title, n, 0);
    delete file.length;
    return file as unknown as NonNullable<ArchiveItem['files']>[number];
  };

  it('is never sure of an album whose track lengths could not be compared', async () => {
    const { find, reasons, summary } = await plan(
      albumOf([
        untimed('gw01.flac', 'Opening', 1),
        untimed('gw02.flac', 'Lantern Song', 2),
        untimed('gw03.flac', 'Static Garden', 3),
      ])
    );
    assert.equal(summary.fill, 3);
    assert.equal(find.confidence, 'medium');
    assert.ok(
      reasons.includes('No track lengths could be compared with Lidarr’s')
    );
    assert.ok(
      !reasons.includes('Every matched track’s length agrees with Lidarr’s')
    );
  });

  it('leaves out bonus tracks the album doesn’t have', async () => {
    const {
      plan: entries,
      find,
      summary,
    } = await plan(
      albumOf([
        audio('gw01.flac', 'Flac', 'Opening', 1, 201),
        audio('gw02.flac', 'Flac', 'Lantern Song', 2, 244),
        audio('gw03.flac', 'Flac', 'Static Garden', 3, 313),
        audio('gw04.flac', 'Flac', 'Harbour Lights (demo)', 4, 190),
      ])
    );
    assert.equal(summary.fill, 3);
    const bonus = entries.find((e) => e.path.endsWith('gw04.flac'));
    assert.ok(bonus && bonus.action !== 'fill');
    assert.equal(find.confidence, 'high');
  });

  it('matches tracks by title when the item numbers them its own way', async () => {
    const { plan: entries, summary } = await plan(
      albumOf([
        audio('d1t05.flac', 'Flac', 'Opening', 5, 201),
        audio('d1t06.flac', 'Flac', 'Lantern Song', 6, 244),
        audio('d1t07.flac', 'Flac', 'Static Garden', 7, 313),
      ])
    );
    assert.equal(summary.fill, 3);
    assert.deepEqual(
      entries
        .filter((e) => e.action === 'fill')
        .map((e) => [e.path.split('/').pop(), e.episodeIds[0]]),
      [
        ['d1t05.flac', 501],
        ['d1t06.flac', 502],
        ['d1t07.flac', 503],
      ]
    );
  });
});
