import type {
  ArchiveDoc,
  ArchiveFile,
  ArchiveItem,
} from '@server/api/archiveorg';
import type { BackfillKind } from '@server/entity/BackfillSeries';
import { episodeNamedIn, episodeTitled } from '@server/lib/agent/numbering';
import type { AlbumContext } from '@server/lib/backfill/albums';
import { judgeAlbumPack } from '@server/lib/backfill/albums';
import type { PackFile, SeriesContext } from '@server/lib/backfill/matcher';
import { sameShow } from '@server/lib/backfill/matcher';
import type { MovieContext } from '@server/lib/backfill/movies';
import { movieAsEpisodes } from '@server/lib/backfill/movies';
import { baseName, titleForParse } from '@server/lib/backfill/naming';
import type { PlanEntry, PlanSummary } from '@server/lib/backfill/plan';
import { decide, dedupe, summarize } from '@server/lib/backfill/plan';
import type { SonarrEpisode } from '@server/lib/backfill/sonarr';
import { namesAlbum } from '@server/lib/music/albumRelease';
import type { BackfillSettings } from '@server/lib/settings';

/*
 * archive.org as Backfill's fallback: which items might be the title, which
 * of an item's files are the film, the episodes or the album's tracks, and
 * the plan Backfill downloads them by. Matching is strict, since a wrong
 * download is worse than none:
 *
 * - A film is its title, its year (±1) and, when both have one, its IMDb id;
 *   and one video file whose running time is the film's (Radarr's runtime),
 *   unless the IMDb ids agree.
 * - An episode is named in a file (S01E02, 1x02, its air date, or its exact
 *   title) of an item named for the series, and runs about an episode's
 *   length.
 * - An album is by the artist and named for the album; its files are matched
 *   to Lidarr's tracks by title (or number), and a track whose length is
 *   not the track's is left out. Lossless first, then the best MP3s.
 *
 * Items that can't be downloaded are passed over: taken down, lending
 * library or stream-only items, private files, items with no torrent.
 * Whatever the licence, it is shown with the find; nothing downloads before
 * an admin approves it.
 */

export const ARCHIVE_INDEXER = 'archive.org';
/** Not a Prowlarr indexer id. */
export const ARCHIVE_INDEXER_ID = -1;
const GUID_PREFIX = 'archive.org:';

export const archiveGuid = (identifier: string): string =>
  `${GUID_PREFIX}${identifier}`;

/** What tells an archive.org find from an indexer's release. */
export interface ArchiveMarked {
  guid?: string | null;
  indexer?: string | null;
  indexerId?: number | null;
}

/**
 * The item a candidate came from, if it is an archive.org find: its guid,
 * its indexer and its indexer id must all say so, so a release that only
 * names itself so is not taken for one.
 */
export const archiveIdOf = (candidate: ArchiveMarked): string | null =>
  candidate.guid?.startsWith(GUID_PREFIX) &&
  candidate.indexer === ARCHIVE_INDEXER &&
  candidate.indexerId === ARCHIVE_INDEXER_ID &&
  candidate.guid.length > GUID_PREFIX.length
    ? candidate.guid.slice(GUID_PREFIX.length)
    : null;

export const isArchiveFind = (candidate: ArchiveMarked): boolean =>
  archiveIdOf(candidate) !== null;

/** What an admin is shown about an archive.org find before approving. */
export interface ArchiveFind {
  identifier: string;
  /** The item's page. */
  url: string;
  title: string;
  year?: number;
  mediatype?: string;
  collections: string[];
  /** The item's licence link (licenseurl), if it gives one. */
  licence?: string;
  /** Its rights statement, if any. */
  rights?: string;
  confidence: 'high' | 'medium';
  /** Why it is taken to be this title, one line each. */
  reasons: string[];
  /** "640×480" for video. */
  resolution?: string;
  /** "FLAC", "MP3 (VBR)", "MPEG4"… */
  format?: string;
}

/** Whether archive.org is searched for this kind of title. */
export const archiveSearches = (
  settings: Pick<BackfillSettings, 'archiveOrg'>,
  kind: BackfillKind
): boolean => {
  const a = settings.archiveOrg;
  if (!a?.enabled) return false;
  return kind === 'movie' ? a.movies : kind === 'album' ? a.music : a.series;
};

/* ------------------------------ reading -------------------------------- */

const list = (value: unknown): string[] =>
  (Array.isArray(value) ? value : value == null ? [] : [value])
    .map((v) => String(v).trim())
    .filter(Boolean);

const first = (value: unknown): string | undefined => list(value)[0];

const truthy = (value: unknown): boolean =>
  value === true || /^(true|1|yes)$/i.test(String(value ?? '').trim());

/** A year from `year`, else from a date ("1931-04-02", "1931"). */
export const yearOf = (...values: unknown[]): number | undefined => {
  for (const value of values) {
    const match = String(first(value) ?? '').match(/\b(1[89]\d{2}|20\d{2})\b/);
    if (match) return Number(match[1]);
  }
  return undefined;
};

/** A year in brackets in a title: "Glasswing (1940)". */
export const titleYearOf = (title: unknown): number | undefined => {
  const match = String(first(title) ?? '').match(
    /[([](1[89]\d{2}|20\d{2})[)\]]/
  );
  return match ? Number(match[1]) : undefined;
};

/** Seconds from "5423.07", "90:23" or "1:30:23". */
export const seconds = (value: unknown): number | undefined => {
  const text = String(value ?? '').trim();
  if (!text) return undefined;
  if (/^\d+(\.\d+)?$/.test(text)) return Number(text);
  const parts = text.split(':').map(Number);
  if (parts.length < 2 || parts.length > 3 || parts.some(Number.isNaN)) {
    return undefined;
  }
  return parts.reduce((total, part) => total * 60 + part, 0);
};

const numberOf = (value: unknown): number => Number(value) || 0;

/**
 * IMDb ids an item carries: in `external-identifier` ("urn:imdb:tt0012345",
 * one string or a list), or in an `imdb` field ("tt0012345", or a link
 * such as "http://imdb.com/title/tt0012345").
 */
export const imdbIdsOf = (...values: unknown[]): string[] => [
  ...new Set(
    values.flatMap(list).flatMap((v) => v.match(/\btt\d{6,9}\b/g) ?? [])
  ),
];

/** TMDB ids an item carries ("urn:themoviedb:193125"). */
export const tmdbIdsOf = (...values: unknown[]): number[] => [
  ...new Set(
    values
      .flatMap(list)
      .flatMap((v) => [...v.matchAll(/\burn:themoviedb:(\d+)\b/gi)])
      .map((m) => Number(m[1]))
  ),
];

/** Collections that only lend or stream, never give the files. */
const NOT_DOWNLOADABLE = new Set([
  'inlibrary',
  'lendinglibrary',
  'printdisabled',
  'stream_only',
  'internetarchivebooks',
]);

/** Why an item can't be downloaded, or null. */
export const restriction = (
  identifier: string,
  item: ArchiveItem
): string | null => {
  // A dark item comes back with no metadata or files at all.
  if (truthy(item.is_dark)) return 'Taken down on archive.org';
  if (!item.metadata || !item.files) return 'archive.org has no such item';
  const meta = item.metadata;
  if (truthy(meta['access-restricted-item'])) {
    return 'Access-restricted on archive.org (lending library)';
  }
  const lent = list(meta.collection).find((c) =>
    NOT_DOWNLOADABLE.has(c.toLowerCase())
  );
  if (lent) return `In archive.org's ${lent} collection: not downloadable`;
  if (!item.files.some((f) => f.name === `${identifier}_archive.torrent`)) {
    return 'archive.org offers no torrent for it';
  }
  return null;
};

const isPrivate = (file: ArchiveFile) => truthy(file.private);

const VIDEO = /\.(mkv|mp4|m4v|avi|mov|wmv|webm|mpe?g|ts)$/i;

/**
 * Quality words for the *arrs to parse, from a video's frame size, never
 * better than it is: HD sizes as WEBRip at their resolution; standard
 * definition (400 to 576 lines) as the lowest standard-definition quality
 * above SDTV in that *arr, which is DVD in Radarr and WEBRip-480p in
 * Sonarr; fewer lines as SDTV; and nothing at all (the *arr's Unknown)
 * when archive.org gives no size. The *arr's quality for the file, and the
 * one it is imported with, comes from these words.
 */
export const qualityWords = (
  file: Pick<ArchiveFile, 'height' | 'width'>,
  kind: 'movie' | 'series' = 'movie'
): string => {
  const h = numberOf(file.height);
  const w = numberOf(file.width);
  if (!h && !w) return '';
  if (h >= 1800 || w >= 3200) return '2160p WEBRip';
  if (h >= 1000 || w >= 1700) return '1080p WEBRip';
  if (h >= 700 || w >= 1200) return '720p WEBRip';
  // With only a width, the fewest lines it could have (16:9).
  const lines = h || Math.round((w * 9) / 16);
  if (lines < 400) return 'SDTV';
  return kind === 'series' ? '480p WEBRip' : 'DVDRip';
};

/** Quality words as people say them: "DVD", "480p web", "1080p". */
const qualityLabel = (words: string): string =>
  words === 'DVDRip'
    ? 'DVD'
    : words === '480p WEBRip'
      ? '480p web'
      : words.replace(/ WEBRip$/, '');

const qualityReason = (
  file: Pick<ArchiveFile, 'height' | 'width'>,
  words: string
): string => {
  const size = resolutionOf(file);
  return words
    ? `Quality judged from its ${size} picture: ${qualityLabel(words)}`
    : 'archive.org gives no picture size: quality unknown';
};

const resolutionOf = (
  file: Pick<ArchiveFile, 'height' | 'width'>
): string | undefined => {
  const w = numberOf(file.width);
  const h = numberOf(file.height);
  return w && h ? `${w}×${h}` : h ? `${h}p` : undefined;
};

/** Better video first: an original, then taller, then larger. */
const videoRank = (a: ArchiveFile, b: ArchiveFile): number =>
  Number(b.source === 'original') - Number(a.source === 'original') ||
  numberOf(b.height) - numberOf(a.height) ||
  numberOf(b.size) - numberOf(a.size);

/** Words that make a file not the title itself, whatever else it says. */
const NEVER_THE_TITLE =
  /(^|[^a-z])(samples?|trailers?|teasers?|previews?|promos?|clips?|tv[ ._-]?spots?)([^a-z]|$)/i;

/** Names of trailers, clips, samples and other extras. */
const EXTRA =
  /(^|[^a-z])(samples?|trailers?|teasers?|previews?|clips?|extras?|featurettes?|interviews?|bonus|reviews?|promos?|reels?|tv[ ._-]?spots?|behind[ ._-]?the[ ._-]?scenes|deleted[ ._-]?scenes?|making[ ._-]?of|outtakes?|bloopers?)([^a-z]|$)/i;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whether a file is an extra, not counting words of the title's own name
 * (or, for a series, its episodes' titles: "The Interview"). A name with an
 * episode number is an episode unless it says it is a trailer, promo,
 * sample or clip: "S01E04 Bonus Round" is an episode.
 */
const isExtra = (file: ArchiveFile, names: string[]): boolean => {
  const strip = (text: string) =>
    names.reduce(
      (t, n) =>
        t.replace(
          new RegExp(
            n
              .split(/[^\p{L}\p{N}]+/u)
              .filter(Boolean)
              .map(escape)
              .join('[^\\p{L}\\p{N}]+'),
            'giu'
          ),
          ' '
        ),
      text
    );
  return [baseName(file.name), String(file.title ?? '')].some((text) => {
    const left = strip(text);
    return EPISODE_MARK.test(text)
      ? NEVER_THE_TITLE.test(left)
      : EXTRA.test(left);
  });
};

/**
 * Originals given the running time of archive.org's copies of them when
 * they have none of their own: a derivative names its `original`.
 */
const creditOriginals = (
  videos: ArchiveFile[],
  item: ArchiveItem
): ArchiveFile[] => {
  const timedCopy = new Map<string, ArchiveFile>();
  for (const f of item.files ?? []) {
    if (f.source === 'derivative' && f.original && seconds(f.length)) {
      if (!timedCopy.has(f.original)) timedCopy.set(f.original, f);
    }
  }
  return videos.map((v) =>
    v.source === 'original' && !seconds(v.length) && timedCopy.has(v.name)
      ? { ...v, length: timedCopy.get(v.name)!.length }
      : v
  );
};

/** Public video files that are not trailers, clips, samples or extras. */
const videosOf = (item: ArchiveItem, names: string[] = []): ArchiveFile[] =>
  (item.files ?? []).filter(
    (f) =>
      VIDEO.test(f.name) &&
      !isPrivate(f) &&
      f.source !== 'metadata' &&
      !isExtra(f, names) &&
      numberOf(f.size) >= 5 * 1024 * 1024
  );

/** What the admin sees of an item, its reasons aside. */
const findOf = (
  identifier: string,
  doc: ArchiveDoc,
  item: ArchiveItem,
  itemUrl: string
): Omit<ArchiveFind, 'confidence' | 'reasons'> => {
  const meta = item.metadata ?? {};
  const title = first(meta.title) ?? first(doc.title) ?? identifier;
  return {
    identifier,
    url: itemUrl,
    title,
    // Many feature films give no year, only "Title (1940)"; their date is
    // often when they were uploaded, so a year in the title comes first.
    year:
      yearOf(meta.year, doc.year) ??
      titleYearOf(title) ??
      yearOf(meta.date, doc.date),
    mediatype: first(meta.mediatype) ?? doc.mediatype,
    collections: list(meta.collection ?? doc.collection),
    licence: first(meta.licenseurl ?? doc.licenseurl),
    rights: first(meta.rights)?.slice(0, 300),
  };
};

/* ------------------------------ queries -------------------------------- */

const quoted = (text: string) =>
  `"${text.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim()}"`;

const SKIP_COLLECTIONS = `NOT collection:(${[...NOT_DOWNLOADABLE].join(' OR ')})`;

/** Advanced Search queries for a film: by its names, IMDb and TMDB ids. */
export const movieQuery = (
  names: string[],
  imdbId?: string,
  tmdbId?: number
): string => {
  const titles = names
    .slice(0, 3)
    .map((n) => `title:(${quoted(n)})`)
    .join(' OR ');
  const ids = [
    imdbId ? `urn:imdb:${imdbId}` : '',
    tmdbId ? `urn:themoviedb:${tmdbId}` : '',
  ]
    .filter(Boolean)
    .map((id) => ` OR external-identifier:(${quoted(id)})`)
    .join('');
  return `(${titles}${ids}) AND mediatype:(movies) AND ${SKIP_COLLECTIONS}`;
};

export const seriesQuery = (names: string[]): string =>
  `(${names
    .slice(0, 3)
    .map((n) => `title:(${quoted(n)})`)
    .join(' OR ')}) AND mediatype:(movies) AND ${SKIP_COLLECTIONS}`;

export const albumQuery = (artist: string, album: string): string =>
  `creator:(${quoted(artist)}) AND title:(${quoted(album)}) AND mediatype:(audio OR etree) AND ${SKIP_COLLECTIONS}`;

/* ------------------------------ checking -------------------------------- */

/** A file chosen from an item, and the name the *arr judges it by. */
export interface ArchivePick {
  file: ArchiveFile;
  /** For a series: the episode it is. */
  episode?: SonarrEpisode;
  judgedAs: string;
}

export type ArchiveCheck =
  | {
      ok: true;
      picks: ArchivePick[];
      find: ArchiveFind;
    }
  | {
      ok: false;
      problem: string;
      /** Not this title at all (another name or artist): not worth showing. */
      unrelated?: true;
    };

/** The film's title without a year or bracketed note. */
const bareTitle = (title: string) =>
  title
    .replace(/\s*[[(][^\])]*[\])]\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const minutes = (secs: number) => `${Math.round(secs / 60)} min`;

/** Whether a running time is the film's: within 5 minutes or 8%. */
export const sameRuntime = (fileSeconds: number, runtimeMinutes: number) =>
  Math.abs(fileSeconds / 60 - runtimeMinutes) <=
  Math.max(5, runtimeMinutes * 0.08);

/** The ids an item or search result carries for a film. */
const filmIdsOf = (doc: ArchiveDoc, item?: ArchiveItem) => ({
  imdb: imdbIdsOf(
    doc['external-identifier'],
    doc.imdb,
    item?.metadata?.['external-identifier'],
    item?.metadata?.imdb
  ),
  tmdb: tmdbIdsOf(
    doc['external-identifier'],
    item?.metadata?.['external-identifier']
  ),
});

/** How a film's ids compare with an item's: agree, disagree or say nothing. */
const compareIds = (
  movie: MovieContext['movie'],
  ids: { imdb: string[]; tmdb: number[] }
): { imdbHit: boolean; tmdbHit: boolean; conflict?: string } => {
  if (movie.imdbId && ids.imdb.length && !ids.imdb.includes(movie.imdbId)) {
    return {
      imdbHit: false,
      tmdbHit: false,
      conflict: `Another film by its IMDb id (${ids.imdb[0]})`,
    };
  }
  if (movie.tmdbId && ids.tmdb.length && !ids.tmdb.includes(movie.tmdbId)) {
    return {
      imdbHit: false,
      tmdbHit: false,
      conflict: `Another film by its TMDB id (${ids.tmdb[0]})`,
    };
  }
  return {
    imdbHit: !!movie.imdbId && ids.imdb.includes(movie.imdbId),
    tmdbHit: !!movie.tmdbId && ids.tmdb.includes(movie.tmdbId),
  };
};

/**
 * Checks an item against a film, from its metadata alone. Its title, its
 * year and its running time must all agree; an IMDb or TMDB id the
 * uploader gave can stand in for one of them at most, as trailers, clips
 * and reviews carry the film's id too.
 */
export const checkMovie = (
  identifier: string,
  doc: ArchiveDoc,
  item: ArchiveItem,
  ctx: MovieContext,
  itemUrl: string
): ArchiveCheck => {
  const find = findOf(identifier, doc, item, itemUrl);
  const { movie } = ctx;
  const reasons: string[] = [];
  const { imdbHit, tmdbHit, conflict } = compareIds(
    movie,
    filmIdsOf(doc, item)
  );
  if (conflict) return { ok: false, unrelated: true, problem: conflict };
  const idMatch = imdbHit || tmdbHit;
  const titleOk = sameShow(bareTitle(find.title), ctx.names);
  if (!titleOk && !idMatch) {
    return {
      ok: false,
      unrelated: true,
      problem: `Titled "${find.title}", not this film`,
    };
  }
  if (titleOk) reasons.push(`Title matches "${movie.title}"`);
  if (imdbHit) reasons.push(`IMDb id matches (${movie.imdbId})`);
  if (tmdbHit) reasons.push(`TMDB id matches (${movie.tmdbId})`);
  // A year field or a year in the title is the film's; a year only from
  // the item's date is often when it was uploaded, so one that disagrees
  // counts as no year at all.
  const meta = item.metadata ?? {};
  const said = yearOf(meta.year, doc.year) ?? titleYearOf(find.title);
  if (said === undefined && find.year !== undefined) {
    if (Math.abs(find.year - movie.year) > 1) {
      reasons.push(
        `Dated ${find.year}, likely when it was uploaded: not taken as its year`
      );
      find.year = undefined;
    }
  }
  if (find.year !== undefined) {
    if (Math.abs(find.year - movie.year) > 1) {
      return { ok: false, problem: `From ${find.year}, not ${movie.year}` };
    }
    reasons.push(
      find.year === movie.year
        ? `Year matches (${movie.year})`
        : `Year ${find.year}, within a year of ${movie.year}`
    );
  }

  const blocked = restriction(identifier, item);
  if (blocked) return { ok: false, problem: blocked };
  const videos = creditOriginals(videosOf(item, ctx.names), item).sort(
    videoRank
  );
  if (!videos.length) return { ok: false, problem: 'No video file in it' };
  // A film in parts can't be imported as one file.
  const originals = videos.filter((v) => v.source === 'original');
  if (originals.length > 1) {
    const lengths = originals.map((v) => seconds(v.length) ?? 0);
    const whole =
      !!movie.runtime &&
      lengths.some((l) => l && sameRuntime(l, movie.runtime!));
    if (!whole) {
      return {
        ok: false,
        problem: `${originals.length} video files, none the whole film`,
      };
    }
  }
  // A file that runs the film's length first.
  let chosen: ArchiveFile | undefined;
  if (movie.runtime) {
    const timed = videos.filter((v) => seconds(v.length));
    chosen = timed.find((v) => sameRuntime(seconds(v.length)!, movie.runtime!));
    if (!chosen && timed.length) {
      return {
        ok: false,
        problem: `Runs ${minutes(seconds(timed[0].length)!)}, not ${movie.runtime} min`,
      };
    }
    if (chosen) {
      reasons.push(
        `Runs ${minutes(seconds(chosen.length)!)} (Radarr: ${movie.runtime} min)`
      );
    }
  }
  const timeChecked = !!chosen;
  chosen ??= videos[0];
  // What could not be checked; an id may stand in for one of these only.
  const unchecked = [
    ...(titleOk ? [] : ['its title']),
    ...(find.year === undefined ? ['its year'] : []),
    ...(timeChecked ? [] : ['its running time']),
  ];
  // No year, but the exact title and a running time within 3 minutes.
  const closeRun =
    timeChecked &&
    Math.abs((seconds(chosen.length) ?? 0) / 60 - movie.runtime!) <= 3;
  if (
    !idMatch &&
    unchecked.length === 1 &&
    unchecked[0] === 'its year' &&
    closeRun
  ) {
    reasons.push(
      'No year given: taken on its exact title and a running time within 3 minutes'
    );
    unchecked.length = 0;
  }
  if (unchecked.length && !idMatch) {
    return {
      ok: false,
      problem:
        find.year === undefined
          ? 'The item gives no year'
          : 'Its running time could not be checked against the film’s',
    };
  }
  if (unchecked.length > 1) {
    return {
      ok: false,
      problem: `Only its id agrees; ${unchecked.join(' and ')} could not be checked`,
    };
  }
  if (unchecked.length) {
    reasons.push(`${unchecked[0]} not checked: taken on the id's word`);
  }
  if (chosen.source !== 'original') {
    reasons.push('A copy archive.org made (derivative), not the uploaded file');
  }
  const words = qualityWords(chosen, 'movie');
  reasons.push(qualityReason(chosen, words));
  const exact =
    timeChecked &&
    titleOk &&
    (idMatch ||
      (find.year === movie.year &&
        Math.abs((seconds(chosen.length) ?? 0) / 60 - movie.runtime!) <= 3));
  return {
    ok: true,
    picks: [
      {
        file: chosen,
        judgedAs: `${movie.title} (${movie.year}) ${words}`.trim(),
      },
    ],
    find: {
      ...find,
      confidence: exact ? 'high' : 'medium',
      reasons,
      resolution: resolutionOf(chosen),
      format: chosen.format,
    },
  };
};

const pad = (n: number) => String(n).padStart(2, '0');

const sameDay = (a: string, airDateUtc?: string) => {
  if (!airDateUtc) return false;
  const day = Date.parse(`${a}T12:00:00Z`);
  const aired = Date.parse(airDateUtc);
  return Math.abs(day - aired) <= 36 * 3_600_000;
};

/** The episode a name gives, and how it was told. */
const episodeIn = (
  name: string,
  ctx: SeriesContext
): { episode: SonarrEpisode; by: string; numbered?: true } | undefined => {
  const sxe =
    name.match(/\bS(\d{1,2})[ ._-]?E(\d{1,3})(?![\d]|[ ._-]?E\d)/i) ??
    name.match(/\b(\d{1,2})x(\d{2,3})\b/i);
  if (sxe) {
    const season = Number(sxe[1]);
    const number = Number(sxe[2]);
    const ep = ctx.episodes.find(
      (e) => e.seasonNumber === season && e.episodeNumber === number
    );
    return ep
      ? {
          episode: ep,
          by: `S${pad(season)}E${pad(number)} in the name`,
          numbered: true,
        }
      : undefined;
  }
  const date = name.match(/\b((?:19|20)\d{2})[-._ ](\d{2})[-._ ](\d{2})\b/);
  if (date) {
    const day = `${date[1]}-${date[2]}-${date[3]}`;
    const aired = ctx.episodes.filter((e) => sameDay(day, e.airDateUtc));
    return aired.length === 1
      ? { episode: aired[0], by: `Aired ${day}` }
      : undefined;
  }
  const titled =
    episodeTitled(name, ctx.episodes) ??
    episodeNamedIn(name, ctx.episodes, ctx.names) ??
    exactlyTitled(name, ctx);
  return titled
    ? { episode: titled, by: `Episode title "${titled.title}" in the name` }
    : undefined;
};

/**
 * The one episode whose whole title follows the series' name and nothing
 * else: "Harbour Lights Fog Bell".
 */
const exactlyTitled = (
  name: string,
  ctx: SeriesContext
): SonarrEpisode | undefined => {
  const rest = afterName(baseName(name), ctx.names)?.join(' ');
  if (!rest) return undefined;
  const found = ctx.episodes.filter(
    (e) => !!e.title && wordsOf(e.title).join(' ') === rest
  );
  return found.length === 1 ? found[0] : undefined;
};

/** Several episodes in one name: S01E01E02, S01E01-02, 1x01-02. */
const MULTI_EPISODE =
  /\bS\d{1,2}[ ._-]?E\d{1,3}(?:[ ._-]?E\d{1,3}|-\d{1,3})\b|\b\d{1,2}x\d{2,3}(?:[ ._-]?x\d{2,3}|-\d{2,3})\b/i;

/** Where a name's season, episode or air date starts. */
const EPISODE_MARK =
  /\bS\d{1,2}[ ._-]?E\d{1,3}|\b\d{1,2}x\d{2,3}\b|\bseasons?[ ._-]*\d|\bseries[ ._-]*\d|\bepisodes?[ ._-]*\d|\bep\.?[ ._-]*\d|\b(?:19|20)\d{2}[-._ ]\d{2}[-._ ]\d{2}\b/i;

/**
 * The series a name gives: what comes before its season, episode or air
 * date, without bracketed notes, a year or trailing separators.
 * "Harbour Lights (1987) - S01E02 - Fog" is "Harbour Lights".
 */
export const seriesNameOf = (name: string): string => {
  // Brackets first: "(TV Series 2004)" holds no episode.
  const plain = bareTitle(name.replace(/[._]+/g, ' '));
  const mark = plain.match(EPISODE_MARK);
  const head = mark ? plain.slice(0, mark.index) : plain;
  return head
    .replace(/\b(19|20)\d{2}\s*$/, '')
    .replace(/[\s\-–—:|,#]+$/, '')
    .trim();
};

/** Words of a name, for telling whole words apart. */
const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Words that may follow a series' name and still mean the series. */
const GENERIC = new Set([
  'the',
  'a',
  'complete',
  'series',
  'season',
  'seasons',
  'collection',
  'tv',
  'show',
  'shows',
  'episode',
  'episodes',
  'dvd',
  'box',
  'set',
  'full',
  'all',
  'of',
  'and',
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
]);

const genericWord = (w: string) =>
  GENERIC.has(w) || /^\d+(st|nd|rd|th)?$/.test(w);

/**
 * How a name stands to the series' names: the name itself, the name and
 * only general words ("Lost: The Complete First Season", "Lost TV Show
 * Episodes"), or another, longer name that starts with it ("Lost in
 * Space").
 */
const nameFit = (
  name: string,
  names: string[]
): 'same' | 'general' | 'longer' | undefined => {
  if (sameShow(name, names)) return 'same';
  const words = wordsOf(name);
  let fit: 'general' | 'longer' | undefined;
  for (const n of names) {
    const own = wordsOf(n);
    if (!own.length || words.length <= own.length) continue;
    if (!own.every((w, i) => words[i] === w)) continue;
    if (words.slice(own.length).every(genericWord)) return 'general';
    fit = 'longer';
  }
  return fit;
};

/** The words of a name after the series' name, if it starts with it. */
const afterName = (name: string, names: string[]): string[] | undefined => {
  const words = wordsOf(name);
  for (const n of [...names].sort((a, b) => b.length - a.length)) {
    const own = wordsOf(n);
    if (own.length && own.every((w, i) => words[i] === w)) {
      return words.slice(own.length);
    }
  }
  return undefined;
};

/** Whether an episode's file runs about an episode's length. */
export const episodeLength = (fileSeconds: number, runtimeMinutes: number) =>
  Math.abs(fileSeconds / 60 - runtimeMinutes) <=
  Math.max(5, runtimeMinutes * 0.25);

/**
 * How an item's title names the series: as the whole series name before
 * any episode ("Harbour Lights S01" or "Harbour Lights"), or as the name
 * and then one episode's exact title ("Harbour Lights - Fog").
 */
const seriesNamed = (
  title: string,
  ctx: SeriesContext
): 'name' | 'episode' | undefined => {
  const fit = nameFit(seriesNameOf(title), ctx.names);
  if (fit === 'same' || fit === 'general') return 'name';
  const lower = title.toLowerCase();
  const startsWithName = ctx.names.some((n) => {
    const own = n.toLowerCase().trim();
    return (
      own.length >= 3 &&
      lower.startsWith(own) &&
      /^\s*[-–—:|]\s*\S/.test(title.slice(own.length))
    );
  });
  return startsWithName && episodeNamedIn(title, ctx.episodes, ctx.names)
    ? 'episode'
    : undefined;
};

/** Checks an item for missing episodes of a series, from its metadata. */
export const checkSeries = (
  identifier: string,
  doc: ArchiveDoc,
  item: ArchiveItem,
  ctx: SeriesContext,
  missing: SonarrEpisode[],
  itemUrl: string
): ArchiveCheck => {
  const find = findOf(identifier, doc, item, itemUrl);
  const named = seriesNamed(find.title, ctx);
  if (!named) {
    return {
      ok: false,
      unrelated: true,
      problem: `Titled "${find.title}", not this series`,
    };
  }
  const blocked = restriction(identifier, item);
  if (blocked) return { ok: false, problem: blocked };
  const wanted = new Set(missing.map((e) => e.id));
  const videos = creditOriginals(
    videosOf(item, [
      ...ctx.names,
      ...ctx.episodes.map((e) => e.title ?? '').filter(Boolean),
    ]),
    item
  ).sort(videoRank);
  if (!videos.length) return { ok: false, problem: 'No video file in it' };
  const runtime = ctx.series.runtime;
  const best = new Map<
    number,
    { pick: ArchivePick; by: string; numbered: boolean; timed: boolean }
  >();
  const lone = videos.filter((v) => v.source === 'original').length <= 1;
  let wrongLength = 0;
  let otherSeries = 0;
  for (const file of videos) {
    const own = baseName(file.name);
    const fileTitle = String(file.title ?? '');
    // A file numbered for another series ("Lost in Space S01E02" for
    // "Lost"). A name without a number is left to the episode titles.
    if (
      [own, fileTitle].some(
        (name) =>
          EPISODE_MARK.test(name) &&
          nameFit(seriesNameOf(name), ctx.names) === 'longer'
      )
    ) {
      otherSeries += 1;
      continue;
    }
    // An item holding one episode may name it only in its title.
    const fromItem = lone && !episodeIn(own, ctx) && !fileTitle;
    const found =
      episodeIn(own, ctx) ??
      (fileTitle ? episodeIn(fileTitle, ctx) : undefined) ??
      (lone ? episodeIn(find.title, ctx) : undefined);
    if (!found || !wanted.has(found.episode.id)) continue;
    // Several episodes in one file are left out, wherever they are named.
    if (
      [own, fileTitle, ...(fromItem ? [find.title] : [])].some((name) =>
        MULTI_EPISODE.test(name)
      )
    ) {
      continue;
    }
    const length = seconds(file.length);
    if (length && runtime && !episodeLength(length, runtime)) {
      wrongLength += 1;
      continue;
    }
    if (best.has(found.episode.id)) continue;
    const words = qualityWords(file, 'series');
    best.set(found.episode.id, {
      by: found.by,
      numbered: !!found.numbered,
      timed: !!(length && runtime),
      pick: {
        file,
        episode: found.episode,
        judgedAs: `${titleForParse(ctx.series.title)} - S${pad(
          found.episode.seasonNumber
        )}E${pad(found.episode.episodeNumber)} ${words}`.trim(),
      },
    });
  }
  if (!best.size) {
    return {
      ok: false,
      problem: wrongLength
        ? 'Its files don’t run an episode’s length'
        : otherSeries
          ? 'Its files are named for another series'
          : 'No missing episode is named in it',
    };
  }
  const picks = [...best.values()];
  const top = picks.map((p) => p.pick.file).sort(videoRank)[0];
  const untimed = picks.filter((p) => !p.timed).length;
  const reasons = [
    named === 'name'
      ? `Item titled "${find.title}"`
      : `Item titled "${find.title}": the series and an episode’s title`,
    ...picks
      .slice(0, 6)
      .map(
        ({ pick, by }) =>
          `S${pad(pick.episode!.seasonNumber)}E${pad(pick.episode!.episodeNumber)}: ${by}${
            seconds(pick.file.length)
              ? `, runs ${minutes(seconds(pick.file.length)!)}`
              : ''
          }`
      ),
    ...(picks.length > 6 ? [`and ${picks.length - 6} more`] : []),
    ...(untimed
      ? [
          untimed === picks.length
            ? 'Running time not checked'
            : `Running time not checked for ${untimed} of ${picks.length} files`,
        ]
      : []),
    qualityReason(top, qualityWords(top, 'series')),
  ];
  return {
    ok: true,
    picks: picks.map((p) => p.pick),
    find: {
      ...find,
      // Never sure without a number in each name and each length checked.
      confidence:
        named === 'name' && picks.every((p) => p.numbered && p.timed)
          ? 'high'
          : 'medium',
      reasons,
      resolution: resolutionOf(top),
      format: top.format,
    },
  };
};

/* --------------------------- screening results --------------------------- */

/** A search result's own year: its year field, or a year in its title. */
const docYear = (doc: ArchiveDoc): number | undefined =>
  yearOf(doc.year) ?? titleYearOf(doc.title);

const downloadsOf = (doc: ArchiveDoc) => numberOf(first(doc.downloads));

/** What a search result is for: the film, the series or the album. */
export type ArchiveScreen =
  | { kind: 'movie'; ctx: MovieContext }
  | { kind: 'series'; ctx: SeriesContext }
  | { kind: 'album'; ctx: AlbumContext };

/**
 * Search results worth opening, best first, from what the search answer
 * already says (title, year, ids, creator): results plainly about
 * something else are dropped before any item is opened, so the right item
 * is reached even far down the results. Then those that agree on most,
 * then the most downloaded.
 */
export const screenDocs = (
  docs: ArchiveDoc[],
  screen: ArchiveScreen
): ArchiveDoc[] => {
  const scored: { doc: ArchiveDoc; score: number }[] = [];
  for (const doc of docs) {
    const title = first(doc.title) ?? '';
    if (screen.kind === 'movie') {
      const { movie } = screen.ctx;
      const ids = compareIds(movie, filmIdsOf(doc));
      if (ids.conflict) continue;
      const idMatch = ids.imdbHit || ids.tmdbHit;
      const titleOk = sameShow(bareTitle(title), screen.ctx.names);
      if (!titleOk && !idMatch) continue;
      // A year only from its date (often the upload's) drops nothing.
      const own = docYear(doc);
      if (own !== undefined && Math.abs(own - movie.year) > 1) continue;
      const year = own ?? yearOf(doc.date);
      scored.push({
        doc,
        score:
          (idMatch ? 4 : 0) + (titleOk ? 2 : 0) + (year === movie.year ? 1 : 0),
      });
    } else if (screen.kind === 'series') {
      const named = seriesNamed(title, screen.ctx);
      if (!named) continue;
      scored.push({ doc, score: named === 'name' ? 1 : 0 });
    } else {
      const artist = screen.ctx.artist.artistName;
      const album = screen.ctx.album.title;
      if (!list(doc.creator).some((c) => sameShow(c, [artist]))) continue;
      if (!namesAlbum(title, album, artist) && !sameShow(title, [album])) {
        continue;
      }
      scored.push({ doc, score: sameShow(title, [album]) ? 1 : 0 });
    }
  }
  return scored
    .sort(
      (a, b) => b.score - a.score || downloadsOf(b.doc) - downloadsOf(a.doc)
    )
    .map((s) => s.doc);
};

/**
 * An audio file's kind, best first, from its file name and archive.org's
 * format ("24bit Flac", "Flac", "VBR MP3", "320Kbps MP3", "64Kbps MP3"…).
 * Other audio (Ogg Vorbis) and side files ("Flac FingerPrint") are left out.
 */
export const audioKind = (
  file: Pick<ArchiveFile, 'name' | 'format'>
): { rank: number; label: string } | undefined => {
  const format = String(file.format ?? '').toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'flac') {
    return /24\s*bit/.test(format)
      ? { rank: 0, label: 'FLAC 24bit' }
      : { rank: 1, label: 'FLAC' };
  }
  if (ext === 'mp3') {
    const kbps = Number(format.match(/(\d+)\s*kbps/)?.[1] ?? 0);
    if (kbps >= 256) return { rank: 2, label: `MP3-${kbps}` };
    // archive.org's VBR MP3s are high quality; an MP3 of unknown bitrate is
    // taken for one too.
    if (/vbr/.test(format) || !kbps) return { rank: 3, label: 'MP3-VBR-V0' };
    return { rank: 4 + (320 - kbps) / 1000, label: `MP3-${kbps}` };
  }
  return undefined;
};

/** Checks an item against an album: the artist, and the album's name. */
export const checkAlbum = (
  identifier: string,
  doc: ArchiveDoc,
  item: ArchiveItem,
  ctx: AlbumContext,
  itemUrl: string
): ArchiveCheck => {
  const find = findOf(identifier, doc, item, itemUrl);
  const artist = ctx.artist.artistName;
  const creators = list(item.metadata?.creator ?? doc.creator);
  if (!creators.some((c) => sameShow(c, [artist]))) {
    return {
      ok: false,
      unrelated: true,
      problem: `By ${creators[0] ?? 'someone unnamed'}, not ${artist}`,
    };
  }
  if (
    !namesAlbum(find.title, ctx.album.title, artist) &&
    !sameShow(find.title, [ctx.album.title])
  ) {
    return {
      ok: false,
      unrelated: true,
      problem: `Titled "${find.title}", not this album`,
    };
  }
  const blocked = restriction(identifier, item);
  if (blocked) return { ok: false, problem: blocked };
  // One format: the best with as many files as any.
  const byKind = new Map<string, { rank: number; files: ArchiveFile[] }>();
  for (const file of item.files ?? []) {
    if (isPrivate(file)) continue;
    const kind = audioKind(file);
    if (!kind) continue;
    const held = byKind.get(kind.label) ?? { rank: kind.rank, files: [] };
    held.files.push(file);
    byKind.set(kind.label, held);
  }
  const most = Math.max(0, ...[...byKind.values()].map((k) => k.files.length));
  const choice = [...byKind.entries()]
    .filter(([, k]) => k.files.length === most)
    .sort((a, b) => a[1].rank - b[1].rank)[0];
  if (!choice) return { ok: false, problem: 'No FLAC or MP3 files in it' };
  const [label, { files }] = choice;
  return {
    ok: true,
    picks: files.map((file) => ({ file, judgedAs: baseName(file.name) })),
    find: {
      ...find,
      confidence: 'medium',
      reasons: [`By ${artist}`, `Titled "${find.title}"`],
      format: label,
    },
  };
};

/* ------------------------------- planning ------------------------------- */

/**
 * The torrent's file for an item file. The torrent names files under the
 * item's folder; one missing (added after the torrent was made) isn't in it.
 */
const inTorrent = (
  file: ArchiveFile,
  torrent: PackFile[]
): PackFile | undefined => {
  const want = file.name.replace(/\\/g, '/');
  return torrent.find((t) => {
    const inside = t.path.replace(/\\/g, '/').split('/').slice(1).join('/');
    return inside === want;
  });
};

const reject = (
  entry: Omit<PlanEntry, 'action' | 'reason' | 'replaces'>,
  reason: string
): PlanEntry => ({ ...entry, action: 'reject', reason, replaces: 0 });

/** The plan for a film found on archive.org. */
export const planMovie = async (
  picks: ArchivePick[],
  torrent: PackFile[],
  ctx: MovieContext
): Promise<{ plan: PlanEntry[]; summary: PlanSummary }> => {
  const { episodes, files } = movieAsEpisodes(ctx);
  const plan: PlanEntry[] = [];
  for (const pick of picks) {
    const t = inTorrent(pick.file, torrent);
    const base = {
      index: t?.index ?? -1,
      path: t?.path ?? pick.file.name,
      size: t?.size ?? numberOf(pick.file.size),
      judgedAs: pick.judgedAs,
      episodeIds: [] as number[],
      score: 0,
    };
    if (!t) {
      plan.push(reject(base, 'Not in the item’s torrent'));
      continue;
    }
    const parsed = await ctx.radarr.parse(pick.judgedAs);
    if (parsed.movie?.id !== ctx.movie.id) {
      plan.push(reject(base, 'Radarr could not match it to this movie'));
      continue;
    }
    plan.push(
      decide(
        {
          ...base,
          episodeIds: [ctx.movie.id],
          quality: parsed.parsedMovieInfo?.quality,
          languages: parsed.languages,
          score: parsed.customFormatScore ?? 0,
        },
        ctx.profile,
        episodes,
        files
      )
    );
  }
  const sorted = dedupe(plan, ctx.profile);
  return { plan: sorted, summary: summarize(sorted) };
};

/** The plan for episodes found on archive.org. */
export const planSeries = async (
  picks: ArchivePick[],
  torrent: PackFile[],
  ctx: SeriesContext
): Promise<{ plan: PlanEntry[]; summary: PlanSummary }> => {
  const episodes = new Map(ctx.episodes.map((ep) => [ep.id, ep]));
  const onDisk = new Map(ctx.files.map((file) => [file.id, file]));
  const plan: PlanEntry[] = [];
  for (const pick of picks) {
    const t = inTorrent(pick.file, torrent);
    const ep = pick.episode!;
    const base = {
      index: t?.index ?? -1,
      path: t?.path ?? pick.file.name,
      size: t?.size ?? numberOf(pick.file.size),
      judgedAs: pick.judgedAs,
      episodeIds: [] as number[],
      season: ep.seasonNumber,
      episode: ep.episodeNumber,
      score: 0,
    };
    if (!t) {
      plan.push(reject(base, 'Not in the item’s torrent'));
      continue;
    }
    const parsed = await ctx.sonarr.parse(pick.judgedAs);
    const ids = (parsed.episodes ?? []).map((e) => e.id);
    if (parsed.series?.id !== ctx.series.id || !ids.includes(ep.id)) {
      plan.push(reject(base, 'Sonarr could not match it to this episode'));
      continue;
    }
    plan.push(
      decide(
        {
          ...base,
          episodeIds: [ep.id],
          quality: parsed.parsedEpisodeInfo?.quality,
          languages: parsed.languages,
          score: parsed.customFormatScore ?? 0,
        },
        ctx.profile,
        episodes,
        onDisk
      )
    );
  }
  const sorted = dedupe(plan, ctx.profile).sort(
    (a, b) =>
      (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0)
  );
  return { plan: sorted, summary: summarize(sorted) };
};

const clock = (secs: number) =>
  `${Math.floor(secs / 60)}:${String(Math.round(secs % 60)).padStart(2, '0')}`;

/** Whether a file's length is the track's: within 10 s or 5%. */
export const sameTrackLength = (fileSeconds: number, trackMs: number) =>
  Math.abs(fileSeconds - trackMs / 1000) <=
  Math.max(10, (trackMs / 1000) * 0.05);

/**
 * The plan for an album found on archive.org: Backfill's album judging, on
 * names made from each file's own track title and number where the item
 * gives them (archive.org names live recordings "gd77-05-08d1t01.flac"),
 * then each track's length checked against Lidarr's.
 */
export const planAlbum = async (
  picks: ArchivePick[],
  torrent: PackFile[],
  ctx: AlbumContext,
  format: string,
  find: ArchiveFind
): Promise<{ plan: PlanEntry[]; summary: PlanSummary; reasons: string[] }> => {
  const ext = (name: string) => name.split('.').pop() ?? '';
  const byIndex = new Map<number, { real: PackFile; file: ArchiveFile }>();
  const named: PackFile[] = [];
  for (const pick of picks) {
    const t = inTorrent(pick.file, torrent);
    if (!t) continue;
    byIndex.set(t.index, { real: t, file: pick.file });
    const track = String(pick.file.track ?? '').match(/\d+/)?.[0];
    const title = String(pick.file.title ?? '').trim();
    named.push({
      index: t.index,
      size: t.size,
      path:
        title && track
          ? `${pad(Number(track))} - ${title.replace(/[\\/]/g, ' ')}.${ext(pick.file.name)}`
          : title
            ? `${title.replace(/[\\/]/g, ' ')}.${ext(pick.file.name)}`
            : baseName(t.path),
    });
  }
  const packTitle = `${ctx.artist.artistName} - ${ctx.album.title}${
    find.year ? ` (${find.year})` : ''
  } ${format}`;
  const judged = await judgeAlbumPack(named, packTitle, ctx);
  const tracksOf = new Map<number, number | undefined>();
  const editions = new Set(
    judged.plan.map((e) => e.releaseId).filter((id) => id != null)
  );
  for (const releaseId of editions) {
    const monitored = ctx.album.releases?.find((r) => r.monitored)?.id;
    const tracks =
      releaseId === monitored
        ? ctx.tracks
        : await ctx.editionTracks(releaseId!);
    for (const track of tracks) tracksOf.set(track.id, track.duration);
  }
  let placed = 0;
  let checked = 0;
  let differ = 0;
  const plan = judged.plan.map((entry) => {
    const own = byIndex.get(entry.index);
    // Back to the torrent's own path, which the download goes by.
    const real = { ...entry, path: own?.real.path ?? entry.path };
    if (!entry.episodeIds.length || !own) return real;
    placed += 1;
    const duration = tracksOf.get(entry.episodeIds[0]);
    const length = seconds(own.file.length);
    if (!duration || !length) return real;
    checked += 1;
    if (sameTrackLength(length, duration)) return real;
    differ += 1;
    return {
      ...real,
      action: 'reject' as const,
      reason: `Runs ${clock(length)}, the track ${clock(duration / 1000)}`,
      override: undefined,
    };
  });
  const reasons: string[] = [];
  const tracks = ctx.tracks.length;
  reasons.push(`${placed} of ${tracks} tracks matched by title or number`);
  // Mostly the wrong lengths: another recording; nothing is taken.
  const final =
    placed && differ * 2 > placed
      ? plan.map((e) =>
          e.episodeIds.length && e.action !== 'reject'
            ? {
                ...e,
                action: 'reject' as const,
                reason: 'Most track lengths differ: another recording',
                override: undefined,
              }
            : e
        )
      : plan;
  if (differ) {
    reasons.push(`${differ} track lengths differ from Lidarr’s`);
  } else if (placed && checked === placed) {
    reasons.push('Every matched track’s length agrees with Lidarr’s');
  } else if (checked) {
    reasons.push(
      `Lengths agree for the ${checked} of ${placed} matched tracks that could be compared`
    );
  } else if (placed) {
    reasons.push('No track lengths could be compared with Lidarr’s');
  }
  // Sure only with every track placed and every length compared.
  find.confidence =
    placed === tracks && checked === placed && !differ ? 'high' : 'medium';
  return { plan: final, summary: summarize(final), reasons };
};
