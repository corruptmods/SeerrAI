import type { ArchiveFind } from '@server/lib/backfill/archive';
import type {
  SonarrEpisode,
  SonarrEpisodeFile,
  SonarrProfileItem,
  SonarrQuality,
  SonarrQualityProfile,
} from '@server/lib/backfill/sonarr';
import { getSettings } from '@server/lib/settings';

/**
 * Hours a new episode or film is left to Sonarr or Radarr once it's out (a
 * Settings → Backfill setting). Backfill treats it as missing only after
 * this, so the *arr's own feeds get the first go, even for a title just
 * requested.
 */
export const newReleaseWaitHours = (): number =>
  getSettings().backfill.newReleaseWaitHours ?? 12;

const outAWhile = (date: string): boolean =>
  new Date(date).getTime() < Date.now() - newReleaseWaitHours() * 3_600_000;

/** Aired, and long enough ago that Backfill may fetch it. */
export const airedAWhile = (ep: { airDateUtc?: string }): boolean =>
  !!ep.airDateUtc && outAWhile(ep.airDateUtc);

/** "under 12 hours ago". */
export const underWait = (): string =>
  `under ${newReleaseWaitHours()} hour${newReleaseWaitHours() === 1 ? '' : 's'} ago`;

/** "Aired under 12 hours ago". */
export const airedUnder = (): string => `Aired ${underWait()}`;

/** A film's release dates, as Radarr gives them. */
export interface FilmRelease {
  /** 'announced', 'inCinemas' or 'released'. */
  minimumAvailability?: string;
  inCinemas?: string;
  /** The date Radarr counts as released (digital or physical). */
  releaseDate?: string;
  digitalRelease?: string;
  physicalRelease?: string;
}

/**
 * When a film became available to Radarr: the release its Minimum
 * Availability waits for. Undefined when Radarr has no such date, or takes it
 * as soon as it's announced.
 */
export const filmOutSince = (film: FilmRelease): string | undefined => {
  const released =
    film.releaseDate ??
    [film.digitalRelease, film.physicalRelease]
      .filter((d): d is string => !!d)
      .sort()[0];
  switch (film.minimumAvailability) {
    case 'inCinemas':
      return film.inCinemas ?? released;
    case 'released':
      return released;
    default:
      return undefined;
  }
};

/**
 * Out long enough that Backfill may fetch it. A film with no date to go by
 * has been Radarr's since it was added.
 */
export const filmOutAWhile = (film: FilmRelease): boolean => {
  const since = filmOutSince(film);
  return !since || outAWhile(since);
};

/**
 * Radarr counts the film as not out only because it has no date of the kind
 * its Minimum Availability waits for: no cinema, digital or physical release
 * at all, as for a film made for TV (TMDB gives those only a TV release).
 * Radarr then never counts it as available, and never searches for it.
 */
export const radarrHasNoDate = (
  film: FilmRelease & { isAvailable?: boolean }
): boolean =>
  !film.isAvailable &&
  film.minimumAvailability !== 'announced' &&
  film.minimumAvailability !== 'tba' &&
  !film.inCinemas &&
  !film.releaseDate &&
  !film.digitalRelease &&
  !film.physicalRelease;

/** A film's release date as TMDB has it, and which release it is. */
export interface TmdbFilmDate {
  date: string;
  /** A TV, digital or physical release, or TMDB's primary release date. */
  kind: 'tv' | 'digital' | 'physical' | 'primary';
}

/** TMDB's release types: 4 digital, 5 physical, 6 TV. */
const TMDB_RELEASE_KINDS: Record<number, TmdbFilmDate['kind']> = {
  4: 'digital',
  5: 'physical',
  6: 'tv',
};

/** TMDB's genre for a film made for TV. */
const TMDB_TV_MOVIE = 10770;
/** TMDB's release types: 1 premiere, 2 limited and 3 theatrical. */
const TMDB_PREMIERE = 1;
const TMDB_THEATRICAL = [2, 3];

/**
 * The date Backfill goes by for a film Radarr has no date for: TMDB's
 * earliest TV, digital or physical release in any country, else its primary
 * release date, but only for a film TMDB calls released that is made for TV
 * or has no typed release dates at all. A film with only a festival
 * premiere, or cinema dates still to come, has no date here.
 */
export const tmdbFilmDate = (details: {
  release_date?: string;
  status?: string;
  genres?: { id: number }[];
  release_dates?: {
    results?: { release_dates?: { release_date?: string; type: number }[] }[];
  };
}): TmdbFilmDate | undefined => {
  const rows = (details.release_dates?.results ?? []).flatMap(
    (country) => country.release_dates ?? []
  );
  const dated = rows
    .filter(
      (r) =>
        !!TMDB_RELEASE_KINDS[r.type] &&
        !!r.release_date &&
        !Number.isNaN(Date.parse(r.release_date))
    )
    .sort((a, b) => Date.parse(a.release_date!) - Date.parse(b.release_date!));
  if (dated[0]) {
    return {
      date: new Date(dated[0].release_date!).toISOString(),
      kind: TMDB_RELEASE_KINDS[dated[0].type],
    };
  }
  // Only premieres, or cinema dates still to come: not out anywhere yet.
  const notOutYet =
    rows.length > 0 &&
    rows.every(
      (r) =>
        r.type === TMDB_PREMIERE ||
        (TMDB_THEATRICAL.includes(r.type) &&
          (!r.release_date || !(Date.parse(r.release_date) <= Date.now())))
    );
  const tvMovie = (details.genres ?? []).some((g) => g.id === TMDB_TV_MOVIE);
  if (
    details.status === 'Released' &&
    (rows.length === 0 || (tvMovie && !notOutYet)) &&
    details.release_date &&
    !Number.isNaN(Date.parse(details.release_date))
  ) {
    return {
      date: new Date(details.release_date).toISOString(),
      kind: 'primary',
    };
  }
  return undefined;
};

/**
 * Whether Backfill counts a film as out long enough to fetch: Radarr's
 * verdict, counted with the new-release wait; or, when Radarr has no date
 * for it at all, TMDB's date, counted the same way.
 */
export const filmIsOut = (
  film: FilmRelease & { isAvailable?: boolean },
  tmdbDate?: string | null
): boolean => {
  if (film.isAvailable) return filmOutAWhile(film);
  return radarrHasNoDate(film) && !!tmdbDate && outAWhile(tmdbDate);
};

/*
 * A pack's effect on a series, file by file, judged as Sonarr does: profile
 * quality order, then revision (v2, v3), then custom format score. Never
 * replaces a file Sonarr would keep.
 */

export type PlanAction = 'fill' | 'upgrade' | 'skip' | 'reject';

export interface PlanEntry {
  /** Index in the torrent or NZB. */
  index: number;
  /** Path inside the pack. */
  path: string;
  size: number;
  /** The name Sonarr judged. */
  judgedAs: string;
  episodeIds: number[];
  absolute?: number;
  season?: number;
  episode?: number;
  quality?: SonarrQuality;
  languages?: { id: number; name: string }[];
  releaseGroup?: string;
  score: number;
  action: PlanAction;
  reason?: string;
  /** Existing files this one would replace. */
  replaces: number;
  /**
   * Placed by the AI second opinion, or by the episode title in its name
   * where its number points to another episode.
   */
  matchedBy?: 'ai' | 'title';
  /** What the model read in the name, for an AI match. */
  why?: string;
  /** The album edition (Lidarr release) imported into; track ids are its. */
  releaseId?: number;
  /**
   * The whole release: a Usenet post in archives or with scrambled names,
   * named as this one episode, a few in a row, or this movie. Its files are
   * unknown until downloaded; its one video is imported, or one for each
   * episode.
   */
  whole?: true;
  /**
   * Turned down only by the quality profile (its quality isn't in it, or it
   * scores under its minimum): what it would otherwise be, so an admin can
   * approve it anyway. Never set for any other rejection.
   */
  override?: { action: 'fill' | 'upgrade'; replaces: number };
  /** Taken despite the quality profile, by an admin's Approve anyway. */
  overridden?: true;
}

export interface PlanSummary {
  fill: number;
  upgrade: number;
  skip: number;
  reject: number;
  /** Distinct episodes the pack has a usable file for. */
  covered: number;
  /** Bytes the full plan (fill + upgrade) downloads. */
  bytes: number;
  /** Bytes for filling missing episodes only. */
  fillBytes: number;
  replaces: number;
  quality?: string;
  score: number;
  /**
   * Whether Sonarr matches the pack title to the series; if not, Sonarr's
   * own searches never see the pack.
   */
  sonarrSeesTitle?: boolean;
  /** Files the plan uses that only the AI second opinion placed. */
  aiMatched?: number;
  /**
   * Used files holding several episodes (S01E01-E02). Such packs rank last:
   * one file per episode is preferred.
   */
  multi?: number;
  /** Why the second opinion wasn't asked, if it wasn't. */
  aiNote?: string;
  /**
   * Files to take that are outside Sonarr's or Radarr's size limits: such a
   * pack is offered only when nothing within them is, and never taken
   * without an admin.
   */
  outsideSize?: number;
  /** The size-limit problem in words. */
  sizeNote?: string;
  /**
   * Files the quality profile alone turned down, which an admin can approve
   * anyway. Absent when none.
   */
  overridable?: number;
  /**
   * Found on archive.org, Backfill's fallback: the item, its licence and
   * collection, and why it is taken to be this title. Never taken without
   * an admin.
   */
  archive?: ArchiveFind;
}

/** Index of the matching top-level quality, lowest first; groups count once. */
const topLevelIndex = (
  items: SonarrProfileItem[],
  match: (item: SonarrProfileItem) => boolean
): number =>
  items.findIndex(
    (item) => match(item) || (item.items ?? []).some((inner) => match(inner))
  );

export const qualityRank = (
  profile: SonarrQualityProfile,
  qualityId: number
): number => topLevelIndex(profile.items, (i) => i.quality?.id === qualityId);

export const qualityAllowed = (
  profile: SonarrQualityProfile,
  qualityId: number
): boolean => {
  for (const item of profile.items) {
    if (item.quality?.id === qualityId) return item.allowed;
    const inner = (item.items ?? []).find((i) => i.quality?.id === qualityId);
    if (inner) return item.allowed && inner.allowed !== false;
  }
  return false;
};

const cutoffRank = (profile: SonarrQualityProfile): number =>
  topLevelIndex(
    profile.items,
    (item) => item.quality?.id === profile.cutoff || item.id === profile.cutoff
  );

export interface Judged {
  qualityId: number;
  revision: number;
  score: number;
}

/** Whether Sonarr would take `next` over the file it already has. */
export const upgradeVerdict = (
  profile: SonarrQualityProfile,
  current: Judged,
  next: Judged
): { upgrade: boolean; reason?: string } => {
  if (!profile.upgradeAllowed) {
    return { upgrade: false, reason: 'Upgrades are off in the profile' };
  }
  const have = qualityRank(profile, current.qualityId);
  const want = qualityRank(profile, next.qualityId);
  // As in Sonarr, a newer revision (v2, proper) upgrades even at the cutoff.
  if (want === have && next.revision > current.revision) {
    return { upgrade: true };
  }
  const cutoffMet =
    have >= cutoffRank(profile) && current.score >= profile.cutoffFormatScore;
  if (cutoffMet) {
    return { upgrade: false, reason: 'What is on disk meets the cutoff' };
  }
  if (want > have) return { upgrade: true };
  if (want < have) {
    return { upgrade: false, reason: 'Lower quality than what is on disk' };
  }
  if (next.revision > current.revision) return { upgrade: true };
  if (next.revision < current.revision) {
    return { upgrade: false, reason: 'Older revision than what is on disk' };
  }
  const step = Math.max(1, profile.minUpgradeFormatScore ?? 1);
  if (next.score - current.score >= step) return { upgrade: true };
  return { upgrade: false, reason: 'Not better than what is on disk' };
};

const judged = (
  quality: SonarrQuality | undefined,
  score: number | undefined
): Judged => ({
  qualityId: quality?.quality.id ?? 0,
  revision: quality?.revision.version ?? 1,
  score: score ?? 0,
});

/**
 * Decides one file's action. A file for a missing episode fills it; one for
 * an episode on disk upgrades only if Sonarr would take it over every file
 * it replaces. A file the quality profile turns down is rejected, with what
 * it would otherwise be, for an admin's Approve anyway.
 */
export const decide = (
  entry: Omit<PlanEntry, 'action' | 'reason' | 'replaces'>,
  profile: SonarrQualityProfile,
  episodes: Map<number, SonarrEpisode>,
  files: Map<number, SonarrEpisodeFile>
): PlanEntry => {
  const base = { ...entry, replaces: 0 };
  if (!entry.episodeIds.length) {
    return { ...base, action: 'reject', reason: 'No matching episode' };
  }
  const qualityId = entry.quality?.quality.id ?? 0;
  const profileReason =
    !qualityId || !qualityAllowed(profile, qualityId)
      ? `${entry.quality?.quality.name ?? 'Unknown quality'} is not in the profile`
      : entry.score < profile.minFormatScore
        ? `Scores ${entry.score}, below the profile's minimum of ${profile.minFormatScore}`
        : undefined;
  const judged = againstDisk(base, profile, episodes, files);
  if (!profileReason) return judged;
  return {
    ...base,
    action: 'reject',
    reason: profileReason,
    // An unknown quality can't be imported as anything, so never.
    ...(qualityId && (judged.action === 'fill' || judged.action === 'upgrade')
      ? { override: { action: judged.action, replaces: judged.replaces } }
      : {}),
  };
};

/** A file's action by what is on disk, the profile's own limits aside. */
const againstDisk = (
  base: Omit<PlanEntry, 'action' | 'reason'>,
  profile: SonarrQualityProfile,
  episodes: Map<number, SonarrEpisode>,
  files: Map<number, SonarrEpisodeFile>
): PlanEntry => {
  const entry = base;
  const existing = entry.episodeIds
    .map((id) => episodes.get(id))
    .filter((ep): ep is SonarrEpisode => !!ep && ep.hasFile);
  const missing = entry.episodeIds.length - existing.length;
  if (
    missing > 0 &&
    entry.episodeIds.every((id) => {
      const ep = episodes.get(id);
      return ep?.hasFile || (!!ep?.airDateUtc && !airedAWhile(ep));
    })
  ) {
    return {
      ...base,
      action: 'skip',
      reason: `${airedUnder()}: Sonarr gets new episodes first`,
    };
  }
  const next = judged(entry.quality, entry.score);
  const verdicts = [...new Set(existing.map((ep) => ep.episodeFileId))].map(
    (fileId) => {
      const file = files.get(fileId);
      return file
        ? upgradeVerdict(
            profile,
            judged(file.quality, file.customFormatScore),
            next
          )
        : { upgrade: true };
    }
  );
  const replaces = verdicts.length;
  if (missing > 0) {
    const blocked = verdicts.find((v) => !v.upgrade);
    if (blocked) {
      return {
        ...base,
        action: 'skip',
        reason: `Would replace a file Sonarr keeps: ${blocked.reason}`,
      };
    }
    return { ...base, action: 'fill', replaces };
  }
  const refused = verdicts.find((v) => !v.upgrade);
  if (refused) {
    return { ...base, action: 'skip', reason: refused.reason, replaces: 0 };
  }
  return { ...base, action: 'upgrade', replaces };
};

const better = (
  profile: SonarrQualityProfile,
  a: PlanEntry,
  b: PlanEntry
): boolean => {
  const aq = qualityRank(profile, a.quality?.quality.id ?? 0);
  const bq = qualityRank(profile, b.quality?.quality.id ?? 0);
  if (aq !== bq) return aq > bq;
  const av = a.quality?.revision.version ?? 1;
  const bv = b.quality?.revision.version ?? 1;
  if (av !== bv) return av > bv;
  return a.score > b.score;
};

/**
 * When a pack has two files for one episode (v1 and v2), keeps the better
 * and skips the other. Of the files only the profile turned down, one per
 * episode stays open to Approve anyway, and none for an episode a usable
 * file already covers.
 */
export const dedupe = (
  entries: PlanEntry[],
  profile: SonarrQualityProfile
): PlanEntry[] => {
  const keyOf = (entry: PlanEntry) => [...entry.episodeIds].sort().join(',');
  const best = new Map<string, PlanEntry>();
  for (const entry of entries) {
    if (entry.action !== 'fill' && entry.action !== 'upgrade') continue;
    const key = keyOf(entry);
    const held = best.get(key);
    if (!held || better(profile, entry, held)) best.set(key, entry);
  }
  const keep = new Set(best.values());
  const covered = new Set([...keep].flatMap((e) => e.episodeIds));
  const bestOverride = new Map<string, PlanEntry>();
  for (const entry of entries) {
    if (!entry.override || entry.episodeIds.some((id) => covered.has(id))) {
      continue;
    }
    const key = keyOf(entry);
    const held = bestOverride.get(key);
    if (!held || better(profile, entry, held)) bestOverride.set(key, entry);
  }
  const keepOverride = new Set(bestOverride.values());
  return entries.map((entry) => {
    if (
      (entry.action === 'fill' || entry.action === 'upgrade') &&
      !keep.has(entry)
    ) {
      return {
        ...entry,
        action: 'skip',
        reason: 'Another file in the pack is better',
        replaces: 0,
      };
    }
    if (entry.override && !keepOverride.has(entry)) {
      return { ...entry, override: undefined };
    }
    return entry;
  });
};

export const summarize = (entries: PlanEntry[]): PlanSummary => {
  const used = entries.filter(
    (e) => e.action === 'fill' || e.action === 'upgrade'
  );
  const covered = new Set(used.flatMap((e) => e.episodeIds)).size;
  const scores = used.map((e) => e.score).sort((a, b) => a - b);
  const qualities = new Map<string, number>();
  for (const e of used) {
    const name = e.quality?.quality.name;
    if (name) qualities.set(name, (qualities.get(name) ?? 0) + 1);
  }
  const quality = [...qualities.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const count = (action: PlanAction) =>
    entries.filter((e) => e.action === action).length;
  return {
    fill: count('fill'),
    upgrade: count('upgrade'),
    skip: count('skip'),
    reject: count('reject'),
    covered,
    bytes: used.reduce((n, e) => n + e.size, 0),
    fillBytes: entries
      .filter((e) => e.action === 'fill')
      .reduce((n, e) => n + e.size, 0),
    replaces: used.reduce((n, e) => n + e.replaces, 0),
    quality,
    score: scores.length ? scores[Math.floor(scores.length / 2)] : 0,
    aiMatched: used.filter((e) => e.matchedBy === 'ai').length,
    multi: used.filter((e) => e.episodeIds.length > 1).length,
    ...(overridable(entries) ? { overridable: overridable(entries) } : {}),
  };
};

/** Files only the quality profile turned down, open to Approve anyway. */
const overridable = (entries: PlanEntry[]): number =>
  entries.filter((e) => e.action === 'reject' && e.override).length;

/**
 * Why a turned-down pack can't be approved anyway, or undefined when it
 * can: only a pack the quality profile alone turned down (nothing in it
 * Backfill would take otherwise, and within the size limits) can be.
 */
export const whyNotApproveAnyway = (candidate: {
  plan: PlanEntry[];
  summary?: PlanSummary | null;
}): string | undefined => {
  if (!overridable(candidate.plan)) {
    return 'Nothing in this pack was turned down only by the quality profile, so it can’t be downloaded anyway.';
  }
  if (candidate.summary?.outsideSize) {
    return 'This pack is outside the size limits, so it can’t be downloaded anyway.';
  }
  if (
    candidate.plan.some((e) => e.action === 'fill' || e.action === 'upgrade')
  ) {
    return 'This pack was turned down for more than the quality profile, so it can’t be downloaded anyway.';
  }
  return undefined;
};

/**
 * The entries an approval imports, by mode, optionally without AI matches.
 * With `override` (an admin's Approve anyway), also the files only the
 * quality profile turned down, as what they would otherwise be: fills, and
 * in mode 'all' upgrades too.
 */
export const selectEntries = (
  entries: PlanEntry[],
  mode: 'missing' | 'all',
  includeAi = true,
  override = false
): PlanEntry[] =>
  entries.flatMap((e): PlanEntry[] => {
    if (!includeAi && e.matchedBy === 'ai') return [];
    if (e.action === 'fill' || (mode === 'all' && e.action === 'upgrade')) {
      return [e];
    }
    if (
      override &&
      e.action === 'reject' &&
      e.override &&
      (e.override.action === 'fill' || mode === 'all')
    ) {
      return [
        {
          ...e,
          action: e.override.action,
          replaces: e.override.replaces,
          overridden: true,
        },
      ];
    }
    return [];
  });

/**
 * Whether a multi-episode pack must wait because another pack fills
 * something with one file per episode. Multi-episode files are a last
 * resort, taken automatically only when nothing else will do.
 */
export const multiMustWait = (
  pack: { summary: PlanSummary },
  others: { summary: PlanSummary }[]
): boolean =>
  !!pack.summary.multi &&
  others.some((o) => o !== pack && o.summary.fill > 0 && !o.summary.multi);

/**
 * A torrent its indexer reports 0 seeders for. Counts are often stale, but
 * 0 is the likeliest never to finish.
 */
export const unseeded = (pack: {
  protocol?: string;
  seeders?: number | null;
}): boolean => pack.protocol === 'torrent' && pack.seeders === 0;

/**
 * Ranks candidates: fills first, seeded before unseeded, one file per
 * episode before multi-episode, then most fills, most upgrades, better
 * score, more seeders.
 */
export const rankCandidates = <
  T extends {
    summary: PlanSummary;
    seeders?: number | null;
    protocol?: string;
  },
>(
  candidates: T[]
): T[] =>
  [...candidates].sort(
    (a, b) =>
      Number(b.summary.fill > 0) - Number(a.summary.fill > 0) ||
      Number(unseeded(a)) - Number(unseeded(b)) ||
      Number(!!a.summary.multi) - Number(!!b.summary.multi) ||
      b.summary.fill - a.summary.fill ||
      b.summary.upgrade - a.summary.upgrade ||
      b.summary.score - a.summary.score ||
      (b.seeders ?? 0) - (a.seeders ?? 0)
  );
