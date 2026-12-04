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
import { normalize, sameShow } from '@server/lib/backfill/matcher';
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

/** The item a candidate came from, if it is an archive.org find. */
export const archiveIdOf = (candidate: {
  guid?: string | null;
}): string | null =>
  candidate.guid?.startsWith(GUID_PREFIX)
    ? candidate.guid.slice(GUID_PREFIX.length)
    : null;

export const isArchiveFind = (candidate: { guid?: string | null }): boolean =>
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

/** Resolution words as the *arrs parse them. */
const resolutionTag = (height: number): string | undefined =>
  !height
    ? undefined
    : height >= 2000
      ? '2160p'
      : height >= 1000
        ? '1080p'
        : height >= 700
          ? '720p'
          : height >= 560
            ? '576p'
            : '480p';

const resolutionOf = (file: ArchiveFile): string | undefined => {
  const w = numberOf(file.width);
  const h = numberOf(file.height);
  return w && h ? `${w}×${h}` : h ? `${h}p` : undefined;
};

/** Better video first: an original, then taller, then larger. */
const videoRank = (a: ArchiveFile, b: ArchiveFile): number =>
  Number(b.source === 'original') - Number(a.source === 'original') ||
  numberOf(b.height) - numberOf(a.height) ||
  numberOf(b.size) - numberOf(a.size);

/** Public video files that are not samples or previews. */
const videosOf = (item: ArchiveItem): ArchiveFile[] =>
  (item.files ?? []).filter(
    (f) =>
      VIDEO.test(f.name) &&
      !isPrivate(f) &&
      f.source !== 'metadata' &&
      !/(^|[._ -])(sample|trailer|preview)([._ -]|$)/i.test(f.name) &&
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
    // Many feature films give no year or date, only "Title (1940)".
    year:
      yearOf(meta.year, meta.date, doc.year, doc.date) ?? titleYearOf(title),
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

/** Checks an item against a film, from its metadata alone. */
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
  const ids = imdbIdsOf(
    doc['external-identifier'],
    item.metadata?.['external-identifier'],
    item.metadata?.imdb
  );
  const tmdbIds = tmdbIdsOf(
    doc['external-identifier'],
    item.metadata?.['external-identifier']
  );
  if (movie.imdbId && ids.length && !ids.includes(movie.imdbId)) {
    return {
      ok: false,
      unrelated: true,
      problem: `Another film by its IMDb id (${ids[0]})`,
    };
  }
  if (movie.tmdbId && tmdbIds.length && !tmdbIds.includes(movie.tmdbId)) {
    return {
      ok: false,
      unrelated: true,
      problem: `Another film by its TMDB id (${tmdbIds[0]})`,
    };
  }
  const imdbHit = !!movie.imdbId && ids.includes(movie.imdbId);
  const tmdbHit = !!movie.tmdbId && tmdbIds.includes(movie.tmdbId);
  // Either id agreeing is as good as both.
  const imdbMatch = imdbHit || tmdbHit;
  if (!sameShow(bareTitle(find.title), ctx.names)) {
    if (!imdbMatch) {
      return {
        ok: false,
        unrelated: true,
        problem: `Titled "${find.title}", not this film`,
      };
    }
  } else {
    reasons.push(`Title matches "${movie.title}"`);
  }
  if (imdbHit) reasons.push(`IMDb id matches (${movie.imdbId})`);
  if (tmdbHit) reasons.push(`TMDB id matches (${movie.tmdbId})`);
  if (find.year === undefined) {
    if (!imdbMatch) return { ok: false, problem: 'The item gives no year' };
  } else if (Math.abs(find.year - movie.year) > 1) {
    return { ok: false, problem: `From ${find.year}, not ${movie.year}` };
  } else {
    reasons.push(
      find.year === movie.year
        ? `Year matches (${movie.year})`
        : `Year ${find.year}, within a year of ${movie.year}`
    );
  }

  const blocked = restriction(identifier, item);
  if (blocked) return { ok: false, problem: blocked };
  const videos = videosOf(item).sort(videoRank);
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
  if (!chosen) {
    // No running time to check against: only on an id's word.
    if (!imdbMatch) {
      return {
        ok: false,
        problem: 'Its running time could not be checked against the film’s',
      };
    }
    chosen = videos[0];
    reasons.push('Running time not checked');
  }
  if (chosen.source !== 'original') {
    reasons.push('A copy archive.org made (derivative), not the uploaded file');
  }
  const tag = resolutionTag(numberOf(chosen.height));
  const exact =
    imdbMatch ||
    (find.year === movie.year &&
      !!movie.runtime &&
      Math.abs((seconds(chosen.length) ?? 0) / 60 - movie.runtime) <= 3);
  return {
    ok: true,
    picks: [
      {
        file: chosen,
        judgedAs: `${movie.title} (${movie.year}) ${tag ?? ''} WEBRip`
          .replace(/\s+/g, ' ')
          .trim(),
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
): { episode: SonarrEpisode; by: string } | undefined => {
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
      ? { episode: ep, by: `S${pad(season)}E${pad(number)} in the name` }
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
    episodeNamedIn(name, ctx.episodes, ctx.names);
  return titled
    ? { episode: titled, by: `Episode title "${titled.title}" in the name` }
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
  const named = (text: string) => {
    const t = ` ${normalize(text)}`;
    return ctx.names.some((n) => {
      const k = normalize(n);
      return k.length >= 3 && t.includes(k);
    });
  };
  if (!named(find.title)) {
    return {
      ok: false,
      unrelated: true,
      problem: `Titled "${find.title}", not this series`,
    };
  }
  const blocked = restriction(identifier, item);
  if (blocked) return { ok: false, problem: blocked };
  const wanted = new Set(missing.map((e) => e.id));
  const videos = videosOf(item).sort(videoRank);
  if (!videos.length) return { ok: false, problem: 'No video file in it' };
  const runtime = ctx.series.runtime;
  const best = new Map<number, { pick: ArchivePick; by: string }>();
  const lone = videos.filter((v) => v.source === 'original').length <= 1;
  let tooLong = 0;
  for (const file of videos) {
    const own = baseName(file.name);
    // An item holding one episode may name it only in its title.
    const found =
      episodeIn(own, ctx) ??
      (file.title ? episodeIn(file.title, ctx) : undefined) ??
      (lone ? episodeIn(find.title, ctx) : undefined);
    if (!found || !wanted.has(found.episode.id)) continue;
    // S01E01E02 or S01E01-02: several episodes in one file are left out.
    if (/\bS\d{1,2}[ ._-]?E\d{1,3}(?:[ ._-]?E\d{1,3}|-\d{1,3})\b/i.test(own)) {
      continue;
    }
    const length = seconds(file.length);
    if (
      length &&
      runtime &&
      (length < runtime * 60 * 0.6 || length > runtime * 60 * 1.5)
    ) {
      tooLong += 1;
      continue;
    }
    if (best.has(found.episode.id)) continue;
    const tag = resolutionTag(numberOf(file.height));
    best.set(found.episode.id, {
      by: found.by,
      pick: {
        file,
        episode: found.episode,
        judgedAs: `${titleForParse(ctx.series.title)} - S${pad(
          found.episode.seasonNumber
        )}E${pad(found.episode.episodeNumber)} ${tag ?? ''} WEBRip`
          .replace(/\s+/g, ' ')
          .trim(),
      },
    });
  }
  if (!best.size) {
    return {
      ok: false,
      problem: tooLong
        ? 'Its files don’t run an episode’s length'
        : 'No missing episode is named in it',
    };
  }
  const picks = [...best.values()];
  const reasons = [
    `Item titled "${find.title}"`,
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
  ];
  const top = picks.map((p) => p.pick.file).sort(videoRank)[0];
  return {
    ok: true,
    picks: picks.map((p) => p.pick),
    find: {
      ...find,
      confidence: picks.every((p) => / in the name$/.test(p.by))
        ? 'high'
        : 'medium',
      reasons,
      resolution: resolutionOf(top),
      format: top.format,
    },
  };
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
  if (placed && !differ) {
    reasons.push('Every matched track’s length agrees with Lidarr’s');
  } else if (differ) {
    reasons.push(`${differ} track lengths differ from Lidarr’s`);
  }
  if (placed === tracks && !differ) find.confidence = 'high';
  return { plan: final, summary: summarize(final), reasons };
};
