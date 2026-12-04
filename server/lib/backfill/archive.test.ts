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
  movieQuery,
  planAlbum,
  planMovie,
  planSeries,
  restriction,
  seconds,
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
    assert.equal(check.picks[0].judgedAs, 'Glasswing (1931) 480p WEBRip');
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
    assert.equal(tmdb.find.confidence, 'high');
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
    assert.equal(
      archiveIdOf({ guid: archiveGuid('glasswing_1931') }),
      'glasswing_1931'
    );
    assert.equal(archiveIdOf({ guid: 'https://indexer/1' }), null);
  });
});
