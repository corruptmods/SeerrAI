import type { AgentRun } from '@server/entity/AgentRun';
import type { KnownRelease } from '@server/lib/agent/tools/base';
import type { RadarrMovieDetail } from '@server/lib/backfill/radarr';
import type {
  SonarrEpisode,
  SonarrQuality,
  SonarrQualityProfile,
} from '@server/lib/backfill/sonarr';

/*
 * Releases below a title's quality profile, when nothing that meets it exists.
 *
 * On its own the agent takes only what the profile takes. For what came out
 * over a year ago that can mean never: an old show may only exist on DVD. With
 * Settings → Backfill's "Let it take lower quality for older titles" on, it
 * fills what is missing with those. With it off they are kept with the run and
 * offered to admins, who take them with one press.
 *
 * What is kept is each grab as it was checked, so starting it later (an admin's
 * Download all, or a day's limit freeing up) needs no AI: it is checked again
 * from scratch and started.
 */

/** Newer ones may still get a proper release: left to Sonarr and Radarr. */
const OLD_AFTER_MS = 365 * 24 * 60 * 60_000;
/** Releases found longer ago than this are likely gone. */
export const KEPT_FOR_MS = 14 * 24 * 60 * 60_000;

/** Below any profile, but never worth having: filmed off a screen and such. */
const NEVER = /^(?:unknown|workprint|cam|telesync|telecine|regional|dvdscr)$/i;

/** One checked grab, to be started later. */
export interface KeptGrab {
  /** The grab tool's input. */
  grab: Record<string, unknown>;
  release: KnownRelease;
  /** The episodes' ids, or the film's. */
  episodeIds: number[];
  /** "S01E01 Lantern Song", per file. */
  targets: string[];
  /** Its quality, when below the profile. */
  quality?: string;
}

interface LowerMemory {
  /** Waiting on an admin's word. */
  offer?: { at: string; grabs: KeptGrab[]; told?: boolean };
  /** To be started as the daily limit allows. */
  later?: { at: string; by: string; grabs: KeptGrab[] };
}

const memoryOf = (run: Pick<AgentRun, 'memory'>): LowerMemory =>
  (run.memory ?? {}) as LowerMemory;

export const offerOf = (run: Pick<AgentRun, 'memory'>) =>
  memoryOf(run).offer?.grabs.length ? memoryOf(run).offer : undefined;

export const laterOf = (run: Pick<AgentRun, 'memory'>) =>
  memoryOf(run).later?.grabs.length ? memoryOf(run).later : undefined;

/** What a list of kept grabs comes to. */
export const keptCount = (grabs: KeptGrab[]): number =>
  new Set(grabs.flatMap((kept) => kept.episodeIds)).size;

export const keptQualities = (grabs: KeptGrab[]): string[] => [
  ...new Set(grabs.flatMap((kept) => kept.quality ?? [])),
];

/** Sets or clears part of what a run keeps. */
export const setKept = <K extends keyof LowerMemory>(
  run: AgentRun,
  key: K,
  value: LowerMemory[K] | undefined
): void => {
  const { [key]: _old, ...rest } = memoryOf(run);
  void _old;
  run.memory = value ? { ...rest, [key]: value } : { ...rest };
};

/** Adds a grab; one for the same episodes takes the earlier one's place. */
export const withKept = (grabs: KeptGrab[], kept: KeptGrab): KeptGrab[] => [
  ...grabs.filter(
    (other) => !other.episodeIds.some((id) => kept.episodeIds.includes(id))
  ),
  kept,
];

/**
 * The quality's name when it is under everything the profile takes, and worth
 * having. Undefined for one the profile takes, one above it, one turned off
 * among those it takes, and one nobody wants.
 */
export const belowProfile = (
  profile: SonarrQualityProfile,
  quality: SonarrQuality | undefined
): string | undefined => {
  const { id, name } = quality?.quality ?? {};
  if (!id || !name || NEVER.test(name)) return undefined;
  // Listed worst first; a group counts as one.
  const at = profile.items.findIndex(
    (item) =>
      item.quality?.id === id ||
      (item.items ?? []).some((inner) => inner.quality?.id === id)
  );
  const lowest = profile.items.findIndex((item) => item.allowed);
  return at >= 0 && lowest >= 0 && at < lowest ? name : undefined;
};

const old = (date: string | undefined, now: number): boolean =>
  !!date && now - Date.parse(date) > OLD_AFTER_MS;

export const episodesAreOld = (
  episodes: Pick<SonarrEpisode, 'airDateUtc'>[],
  now = Date.now()
): boolean =>
  episodes.length > 0 && episodes.every((ep) => old(ep.airDateUtc, now));

/** By when it could first be had at home, else by its year. */
export const filmIsOld = (
  film: Pick<
    RadarrMovieDetail,
    'releaseDate' | 'digitalRelease' | 'physicalRelease' | 'year'
  >,
  now = Date.now()
): boolean => {
  const home = [film.releaseDate, film.digitalRelease, film.physicalRelease]
    .filter((date): date is string => !!date)
    .sort()[0];
  return home
    ? old(home, now)
    : film.year > 0 && film.year < new Date(now).getUTCFullYear() - 1;
};
