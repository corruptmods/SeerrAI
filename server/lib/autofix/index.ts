import type {
  BazarrEpisode,
  BazarrJobEnd,
  BazarrSearchResult,
} from '@server/api/bazarr';
import { WHISPER_PROVIDER } from '@server/api/bazarr';
import { IssueStatus, IssueType } from '@server/constants/issue';
import { MediaStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import AutoFixMark from '@server/entity/AutoFixMark';
import type { BackfillKind } from '@server/entity/BackfillSeries';
import Issue from '@server/entity/Issue';
import IssueComment from '@server/entity/IssueComment';
import type Media from '@server/entity/Media';
import type MusicAlbum from '@server/entity/MusicAlbum';
import type { User } from '@server/entity/User';
import agent from '@server/lib/agent';
import type { ArrEpisode, ArrRelease } from '@server/lib/autofix/arr';
import { FixRadarr, FixSonarr } from '@server/lib/autofix/arr';
import {
  grabbedFrom,
  originOf,
  pickReplacement,
} from '@server/lib/autofix/releases';
import {
  EVERY_SEASON,
  canAnswer,
  complaintIn,
  leavesOut,
  namesOnlySome,
  namesSpecials,
  plainRequest,
  requestIn,
  saysAll,
  saysYes,
  seasonNames,
  seasonsIn,
} from '@server/lib/autofix/scope';
import type { SeasonPlan } from '@server/lib/autofix/season';
import {
  approvedOf,
  carryOutSeason,
  planDetails,
  planHeadline,
  planSeason,
  seasonsWithFiles,
} from '@server/lib/autofix/season';
import type { ReadReport } from '@server/lib/autofix/understand';
import { REPLACES_FILES, askAboutReport } from '@server/lib/autofix/understand';
import backfill from '@server/lib/backfill/engine';
import { RelinkError, moveEpisodeFile } from '@server/lib/backfill/relink';
import BackfillSonarr from '@server/lib/backfill/sonarr';
import { blockedGroupOf } from '@server/lib/blockedGroups';
import { featureEnabled } from '@server/lib/features';
import { lidarrApi, musicReady } from '@server/lib/music/access';
import { owner } from '@server/lib/owner';
import { Permission } from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import {
  bazarr,
  bazarrIdOf,
  choiceOf,
  findEpisode,
  forgetEpisodeHistory,
  queueEpisodesTranscription,
  queueMovieTranscription,
  queueSeriesTranscription,
  searchMissingSeriesOrTranscribe,
  subtitlesReady,
  transcriptionScope,
} from '@server/lib/subtitles';
import transcriber from '@server/lib/transcriber';
import logger from '@server/logger';
import { LessThan } from 'typeorm';

/*
 * Auto-fix for reported problems: subtitles (or transcription), missing
 * episodes, broken files, mixed-up seasons, whole-season replacement.
 * Triggered from AI Search, an issue, or a reply on one; on an issue each
 * step is a comment.
 *
 * A file is removed only once a replacement release is found (for a season,
 * grabbed). Files that are right but numbered wrong are re-numbered in
 * place instead, removing and downloading nothing. A title is replaced at most once a day, except an admin's season
 * replace. Non-admin season replacements wait for admin approval.
 */

const LABEL = 'Auto-fix';
/** Suffix for when the admin agent will follow up if nothing turns up. */
const agentAfter = (req: { issueId?: number }) =>
  req.issueId
    ? ' If nothing turns up, the admin agent looks further and answers here.'
    : ' If nothing turns up, the admin agent looks further.';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** Max episodes one "wrong episode" report replaces. */
const MAX_REPLACED = 6;
/** Daily file replacements per non-admin. */
const MAX_REPLACED_PER_DAY = 10;
const TOO_MANY =
  'You have had as many files replaced today as allowed. An admin can replace more, or try again tomorrow.';
/** Daily fixes of any kind per non-admin. */
const MAX_FIXES_PER_DAY = 30;
/** Max episodes per season checked against their source release. */
const MAX_CHECKED = 60;

export type FixKind =
  | 'subtitles'
  | 'transcribe'
  | 'missing'
  | 'broken'
  | 'wrongEpisode'
  | 'replaceSeason';

export const FIX_KINDS: FixKind[] = [
  'subtitles',
  'transcribe',
  'missing',
  'broken',
  'wrongEpisode',
  'replaceSeason',
];

export interface FixRequest {
  kind: FixKind;
  /** The film or series; for music, the artist. */
  media: Media;
  /** Music only: the album; omitted means all the artist's albums. */
  album?: MusicAlbum;
  seasonNumber?: number;
  episodeNumber?: number;
  /** Replacing: several seasons, or every season that has files. */
  seasons?: number[] | 'all';
  /** Two-letter subtitle language code. */
  language?: string;
  /** Subtitles present are wrong, not just missing. */
  replace?: boolean;
  /**
   * Subtitles or transcription for everything in scope, even where subtitles
   * exist: a whole series or season has each episode's subtitles replaced
   * (or transcribed) rather than only what is missing.
   */
  all?: boolean;
  /** Transcription: episodes transcribed before are transcribed again. */
  redo?: boolean;
  /** Requester: their limits and visibility apply. */
  user: User;
  /** Issue to reply on. */
  issueId?: number;
  /**
   * Read by the AI model and confirmed by no one: only what the checks find
   * wrong is changed.
   */
  unconfirmed?: boolean;
  /** Says how it is going, for work that takes minutes. */
  progress?: (message: string) => Promise<void>;
}

export interface FixResult {
  kind: FixKind;
  ok: boolean;
  message: string;
  /** Seerr page tracking what was started. */
  link?: string;
  /** Not applicable (title not on the server); stay silent. */
  skipped?: boolean;
}

/** `searched`: nothing came of it, but the indexers were asked. */
type Outcome = Omit<FixResult, 'kind'> & { searched?: boolean };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** An error whose message is safe to show the requester. */
class Shown extends Error {}
const pad = (n: number) => String(n).padStart(2, '0');
const label = (s?: number, e?: number) =>
  s === undefined
    ? ''
    : e === undefined
      ? `season ${s}`
      : `S${pad(s)}E${pad(e)}`;

const LANGUAGES: Record<string, string> = {
  english: 'en',
  spanish: 'es',
  french: 'fr',
  german: 'de',
  italian: 'it',
  portuguese: 'pt',
  brazilian: 'pt',
  dutch: 'nl',
  swedish: 'sv',
  norwegian: 'no',
  danish: 'da',
  finnish: 'fi',
  polish: 'pl',
  russian: 'ru',
  ukrainian: 'uk',
  turkish: 'tr',
  greek: 'el',
  arabic: 'ar',
  hebrew: 'he',
  hindi: 'hi',
  japanese: 'ja',
  korean: 'ko',
  chinese: 'zh',
  vietnamese: 'vi',
  thai: 'th',
  indonesian: 'id',
};

/** First language named in the text, as a two-letter code. */
const languageIn = (text: string): string | undefined => {
  const lower = text.toLowerCase();
  let first: { at: number; code: string } | undefined;
  for (const [name, code] of Object.entries(LANGUAGES)) {
    const at = lower.search(new RegExp(`\\b${name}\\b`));
    if (at !== -1 && (!first || at < first.at)) first = { at, code };
  }
  return first?.code;
};

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};
const NUMBER = `(\\d{1,3}|${Object.keys(NUMBER_WORDS).join('|')})`;
const numberOf = (word: string) =>
  NUMBER_WORDS[word.toLowerCase()] ?? Number(word);

/**
 * Season/episode named in text: "S06E03", "6x03", "season 6", "s6",
 * "season six episode two", "episode 3 of season 6". Unnamed parts are omitted.
 */
export const seasonEpisodeIn = (
  text: string
): { season?: number; episode?: number } => {
  const both =
    text.match(/\bs(\d{1,2})\s*e(\d{1,3})\b/i) ??
    text.match(/\b(\d{1,2})x(\d{2,3})\b/i);
  if (both) return { season: Number(both[1]), episode: Number(both[2]) };
  const season =
    text.match(new RegExp(`\\bseason\\s+${NUMBER}\\b`, 'i'))?.[1] ??
    text.match(/\bs(\d{1,2})\b/i)?.[1];
  const episode = text.match(
    new RegExp(`\\b(?:episode|ep)\\.?\\s*${NUMBER}\\b`, 'i')
  )?.[1];
  return {
    ...(season !== undefined ? { season: numberOf(season) } : {}),
    ...(episode !== undefined ? { episode: numberOf(episode) } : {}),
  };
};

/**
 * "Whole season" phrasing. The number is an optional group, not `\s*\d*\s+`,
 * which is quadratic on long runs of spaces.
 */
const WHOLE_SEASON =
  /\b(whole|entire|full|complete)\s+(season|series)\b|\ball\s+(of\s+)?(the\s+)?season\b|\bseason(?:\s*\d+)?\s+(is\s+)?(all|completely|totally|entirely)\b/i;
/** "All episodes/files" phrasing. */
const WHOLE_OTHERWISE =
  /\b(every|all( of)?( the)?) (episodes?|files?)\b|\b(replace|redownload|re-download)\s+(it|them)\s+all\b/i;
const REPLACE_WORDS =
  /\b(replac\w*|re-?download\w*|download\w* (it |them )?again|re-?grab\w*)\b/i;
const BAD_WORDS =
  /\b(bad|messed[ -]?up|a mess|wrong|broken|corrupt\w*|garbage|trash|screwed( up)?|ruined|unwatchable|mixed[ -]?up)\b/i;

/**
 * A whole season called bad, or a season (no single episode) to replace or
 * redownload; or several seasons, or all of them.
 */
const wholeSeason = (text: string) => {
  const named = seasonEpisodeIn(text);
  return (
    (WHOLE_SEASON.test(text) &&
      (BAD_WORDS.test(text) || REPLACE_WORDS.test(text))) ||
    (WHOLE_OTHERWISE.test(text) &&
      REPLACE_WORDS.test(text) &&
      named.episode === undefined) ||
    (REPLACE_WORDS.test(text) &&
      /\bseason\b|\bs\d{1,2}\b/i.test(text) &&
      named.episode === undefined) ||
    ((EVERY_SEASON.test(text) || seasonsIn(text).length > 0) &&
      (BAD_WORDS.test(text) || REPLACE_WORDS.test(text)) &&
      named.episode === undefined)
  );
};

/** Wrong episode or film, named explicitly; bare "wrong" doesn't match. */
const WRONG_EPISODE =
  /\b(wrong|different|incorrect)\s+(episode|ep|movie|film)\b|\bnot the (right|correct|same) (episode|ep|movie|film)\b|\b(episodes?|eps?)\b[^.]{0,30}\b(mislabel+ed|mixed[ -]?up|out of order|swapped)\b|\b(mislabel+ed|mixed[ -]?up|swapped)\b[^.]{0,30}\b(episodes?|eps?)\b|\bis actually (episode|ep)\b|\bplays (episode|ep)\b/i;
const MISSING =
  /\b(missing|lost|absent)\s+episodes?\b|\bepisodes?\s+(are\s+|is\s+)?(missing|lost|gone|not (there|available))\b/i;
const TRANSCRIBE = /\b(transcri\w*|whisper)\b/i;
const SUBTITLE = /\b(sub(title)?s|subtitle|captions?|cc)\b/i;
const SUBTITLE_WRONG =
  /\b(sync|timing|off|late|early|wrong|bad|garbled|another language|different language|don'?t match)\b/i;
const BROKEN =
  /\b(broken|corrupt\w*|won'?t (play|load|start)|doesn'?t (play|load|work)|can'?t (play|watch)|no (sound|audio|picture|video)|black screen|green screen|stutter\w*|freez\w*|glitch\w*|pixelat\w*|artifact\w*|cuts? (out|off)|audio (is )?(out of sync|missing|wrong)|bad (quality|file|copy|encode))\b/i;

/** A transcription asked to be made again, in so many words. */
const REDO_TRANSCRIPTION =
  /\bre-?transcrib\w*|\bre-?do(ne|ing)?\s+(the\s+|its\s+|their\s+|a\s+)?transcri\w*|\btranscribe\b[^.]{0,40}\b(again|from scratch)\b/i;
/**
 * Every episode in scope, in so many words: "all episodes", "every
 * episode", "the whole season/series/show", "the entire season/series",
 * "all of season 2", "all of it".
 */
const SCOPE_ALL =
  /\b(all|every)\s+(of\s+)?(the\s+|its\s+|their\s+)?(\d{1,3}\s+)?(episodes?|seasons)\b|\bevery\s+season\b|\b(whole|entire)\s+(season|series|show)\b|\ball\s+of\s+(it|season\b|the\s+(season|series|show)\b)/i;
/** "All of" a title, by its capitalised name: "all of Glasswing". */
const ALL_OF_TITLE = /\b[Aa]ll\s+of\s+(?!a\s+sudden\b|I\b)(the\s+)?[A-Z0-9]/;
/** "All the subtitles". */
const ALL_SUBTITLES =
  /\ball\s+(of\s+)?(the\s+|its\s+|their\s+)?(sub(title)?s|captions)\b/i;
/**
 * Subtitles there already, in so many words: "even if they exist", "even
 * where there are some", "episodes that already have subtitles".
 */
const EVEN_EXISTING =
  /\beven\b[^.]{0,40}\b(exists?|existing|there are (some|subtitles|subs)|already\s+(ha(ve|s|d)|there))\b|\balready\s+ha(ve|s)\s+(subtitles|subs|captions)\b/i;

/**
 * Whether these words name every episode in scope ("every episode", "the
 * whole season", "all of Glasswing") rather than one.
 */
export const asksForEveryEpisode = (text: string): boolean =>
  SCOPE_ALL.test(text) || ALL_OF_TITLE.test(text);

/**
 * Whether these words ask, in so many words, for subtitles or a
 * transcription of all of it, even where subtitles exist. Loose words (a
 * bare "all", "whole", "already", "again", or asking to replace) don't.
 */
export const asksForAll = (text: string): boolean =>
  EVEN_EXISTING.test(text) ||
  REDO_TRANSCRIPTION.test(text) ||
  ((asksForEveryEpisode(text) || ALL_SUBTITLES.test(text)) &&
    !/\bmissing\b/i.test(text) &&
    seasonEpisodeIn(text).episode === undefined);

/** Whether these words ask for a transcription made again. */
export const asksForRedo = (text: string): boolean =>
  REDO_TRANSCRIPTION.test(text);

/** How to ask for all of it, said after a search for what is missing. */
export const HOW_TO_ASK_ALL =
  'Say “replace the subtitles of every episode” to replace existing ones too.';

/** What a report asks for. */
type Reading = ReadReport;

/**
 * The fix a report asks for, from its text and issue type. Subtitle issues
 * are always subtitles; video/audio issues are the file unless they name the
 * wrong episode. Undefined when unclear.
 */
export const classify = (
  text: string,
  issueType?: IssueType
): Reading | undefined => {
  const language = languageIn(text);
  const subtitles = (): Reading => {
    const transcribe = TRANSCRIBE.test(text);
    const redo = transcribe && asksForRedo(text);
    // Everything in scope, existing subtitles too: only when asked for in
    // so many words.
    const all = asksForAll(text);
    return transcribe
      ? {
          kind: 'transcribe',
          language,
          ...(all && { all: true }),
          ...(redo && { redo: true }),
        }
      : {
          kind: 'subtitles',
          language,
          replace:
            issueType === IssueType.SUBTITLES ||
            SUBTITLE_WRONG.test(text) ||
            REPLACE_WORDS.test(text) ||
            /\bre-?do\w*\b/i.test(text)
              ? true
              : undefined,
          ...(all && { all: true }),
        };
  };
  if (issueType === IssueType.SUBTITLES) return subtitles();
  if (wholeSeason(text) && !SUBTITLE.test(text)) {
    return { kind: 'replaceSeason' };
  }
  if (WRONG_EPISODE.test(text)) return { kind: 'wrongEpisode' };
  if (issueType === IssueType.VIDEO || issueType === IssueType.AUDIO) {
    return { kind: 'broken' };
  }
  if (MISSING.test(text) && !SUBTITLE.test(text)) return { kind: 'missing' };
  if (TRANSCRIBE.test(text) || SUBTITLE.test(text)) return subtitles();
  if (BROKEN.test(text)) return { kind: 'broken' };
  return undefined;
};

/** Phrase for each fix kind: "this reads as …". */
export const KIND_SAID: Record<FixKind, string> = {
  subtitles: 'a subtitle problem',
  transcribe: 'a request for subtitles from the audio',
  missing: 'something missing',
  broken: 'a bad or broken file',
  wrongEpisode: 'the wrong episode',
  replaceSeason: 'a whole bad season',
};

/**
 * Reads a report by rules, then the AI model if unclear and "Understand
 * Reports" is on. `by` matters: an AI reading is only a suggestion for
 * file-replacing fixes.
 */
export const readReport = async (
  text: string,
  { user, episode }: { user: User; episode: boolean }
): Promise<(ReadReport & { by: 'rules' | 'ai' }) | undefined> => {
  const rule = classify(text);
  if (rule) return { ...rule, by: 'rules' };
  const read = await askAboutReport(text, { user, episode });
  return read ? { ...allInTheirWords(read, text), by: 'ai' } : undefined;
};

/**
 * The model's reading with all of it, and a redo, kept only when the words
 * ask for them in so many words.
 */
const allInTheirWords = (read: ReadReport, text: string): ReadReport => {
  const subtitles = read.kind === 'subtitles' || read.kind === 'transcribe';
  return {
    kind: read.kind,
    language: read.language,
    replace: read.replace,
    ...(subtitles && asksForAll(text) && { all: true }),
    ...(read.kind === 'transcribe' && asksForRedo(text) && { redo: true }),
  };
};

/** The title's server and id; 4K only when it's the only one. */
const serviceOf = (media: Media) =>
  !media.externalServiceId && media.externalServiceId4k
    ? { serverId: media.serviceId4k, id: media.externalServiceId4k }
    : { serverId: media.serviceId, id: media.externalServiceId };

const sonarrFor = (media: Media) => {
  if (media.mediaType !== MediaType.TV) return undefined;
  const { serverId, id } = serviceOf(media);
  const server = getSettings().sonarr.find((s) => s.id === serverId);
  return server && id
    ? { api: FixSonarr.forServer(server), id, serverId: server.id, server }
    : undefined;
};

const radarrFor = (media: Media) => {
  if (media.mediaType !== MediaType.MOVIE) return undefined;
  const { serverId, id } = serviceOf(media);
  const server = getSettings().radarr.find((s) => s.id === serverId);
  return server && id
    ? { api: FixRadarr.forServer(server), id, serverId: server.id }
    : undefined;
};

const isAdmin = (user: User) => user.hasPermission(Permission.ADMIN);

/**
 * Who takes what a Backfill search started for this fix finds: for an
 * admin, Backfill itself when its auto-approve is on.
 */
const whoApproves = (req: FixRequest, what: 'anything' | 'any pack') =>
  isAdmin(req.user) && getSettings().backfill.autoApprove.enabled
    ? `Backfill starts ${what === 'any pack' ? 'a pack' : 'a release'} its auto-approve rules allow at once; anything else waits for an admin to approve it.`
    : `An admin approves ${what} it finds.`;

const NOT_ON_SERVER: Omit<FixResult, 'kind'> = {
  ok: false,
  skipped: true,
  message:
    'This title is not in Sonarr or Radarr yet, so there is nothing on the server to fix.',
};

const NOT_IN_BAZARR: Omit<FixResult, 'kind'> = {
  ok: false,
  skipped: true,
  message:
    'This title is on a Radarr or Sonarr that Bazarr does not follow, so its subtitles cannot be fixed here.',
};

const NO_BAZARR = (what: string): Omit<FixResult, 'kind'> => ({
  ok: false,
  skipped: true,
  message: `Bazarr is not set up, so ${what}.`,
});

/** Music is on Lidarr: only its missing tracks and albums are searched for. */
const MUSIC_ONLY_MISSING: Omit<FixResult, 'kind'> = {
  ok: false,
  skipped: true,
  message:
    'For music, only missing tracks or albums can be searched for again here. For anything else, ask an admin.',
};

/** Which episode is broken, when none is named. A reply answers it. */
const askEpisode = (season?: number): Omit<FixResult, 'kind'> => ({
  ok: false,
  message: `Which episode is broken? Reply with it (for example S${pad(season ?? 2)}E05) and it will be replaced, or reply “replace them all” for every episode${
    season === undefined ? '' : ` of season ${season}`
  }.`,
});

const ASK_SEASON: Omit<FixResult, 'kind'> = {
  ok: false,
  message: 'Which season is that episode in?',
};

const needsSeason = (req: FixRequest) =>
  req.media.mediaType === MediaType.TV &&
  req.episodeNumber !== undefined &&
  req.seasonNumber === undefined;

/**
 * Subtitles or transcription asked for all of a series: an episode number
 * with no season (often a count, "all 10 episodes") is dropped rather than
 * asked about.
 */
const wholeScope = (req: FixRequest): FixRequest =>
  (req.all || req.redo) && needsSeason(req)
    ? { ...req, episodeNumber: undefined }
    : req;

/** Most episodes one subtitle or transcription request covers. */
const MAX_SUBTITLE_EPISODES = 60;

const LANGUAGE_NAMES = new Intl.DisplayNames(['en'], { type: 'language' });
const languageName = (code: string) => {
  try {
    return LANGUAGE_NAMES.of(code) ?? code;
  } catch {
    return code;
  }
};

const isTrue = (v: unknown) => String(v).toLowerCase() === 'true';

/**
 * Languages to get: the one asked for; when replacing, those present;
 * otherwise those missing, those present, or English.
 */
const wantedLanguages = (
  item: Pick<BazarrEpisode, 'subtitles' | 'missing_subtitles'>,
  language: string | undefined,
  replace: boolean
): string[] => {
  const present = [
    ...new Set(
      (item.subtitles ?? []).filter((s) => !s.forced).map((s) => s.code2)
    ),
  ];
  const missing = (item.missing_subtitles ?? []).map((m) => m.code2);
  return language
    ? [language]
    : replace && present.length
      ? present
      : missing.length
        ? missing
        : present.length
          ? present
          : ['en'];
};

/**
 * The best provider result in the wanted languages: when replacing, from
 * another provider than the last one first; then not SDH; then by score.
 */
const bestSubtitle = (
  results: BazarrSearchResult[],
  wanted: string[],
  replace: boolean,
  lastProvider: string | null | undefined
): BazarrSearchResult | undefined =>
  results
    .filter(
      (r) =>
        r.provider !== WHISPER_PROVIDER &&
        !isTrue(r.forced) &&
        wanted.some((code) => r.language?.toLowerCase().startsWith(code))
    )
    .sort(
      (a, b) =>
        Number(replace && a.provider === lastProvider) -
          Number(replace && b.provider === lastProvider) ||
        Number(isTrue(a.hearing_impaired)) -
          Number(isTrue(b.hearing_impaired)) ||
        Number(b.score) - Number(a.score)
    )[0];

/** "1 episode", "24 episodes". */
const episodeCount = (n: number) => `${n} episode${n === 1 ? '' : 's'}`;

/** Tally of a whole-title subtitle replacement. */
type Replaced = Record<
  'downloaded' | 'transcribing' | 'none' | 'failed',
  number
>;

/** Swapping one file for another release via Sonarr or Radarr. */
interface Swap {
  /** "S01E02"; unset for a movie. */
  name?: string;
  app: 'Sonarr' | 'Radarr';
  episodeId?: number;
  current: () => Promise<{ title?: string; group?: string | null }>;
  releases: () => Promise<ArrRelease[]>;
  remove: () => Promise<void>;
  grab: (release: ArrRelease) => Promise<void>;
  search: () => Promise<void>;
}

/** "S05E17 (202)": episode number with the absolute number in brackets. */
const BRACKETED_ABSOLUTE = /S\d{1,2}E\d{1,3}\b.*?\((\d{2,4})\)/i;

/** Parses "22:55" or "1:02:03" to minutes. */
export const minutesOf = (runTime?: string): number | undefined => {
  if (!runTime) return undefined;
  const parts = runTime.split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return undefined;
  const [h, m, s] =
    parts.length === 3
      ? parts
      : parts.length === 2
        ? [0, ...parts]
        : [0, parts[0], 0];
  return h * 60 + m + s / 60;
};

/** Whether a file's length is far off the expected runtime. */
export const wrongLength = (expected?: number, actual?: number): boolean =>
  !!expected &&
  actual !== undefined &&
  Math.abs(actual - expected) > Math.max(5, expected * 0.35);

/** A file that looks wrong; `to` when it is another episode's, to re-number. */
interface Finding {
  episode: ArrEpisode;
  why: string;
  to?: ArrEpisode;
  /** The checked file's path in the series folder. */
  relativePath?: string;
}

/**
 * A file to move from the episode it is linked to onto the one it is: the
 * file checked, by its id and path, so another found there at move time is
 * left alone.
 */
interface Move {
  from: ArrEpisode;
  to: ArrEpisode;
  fileId: number;
  relativePath?: string;
}

const nameOf = (ep: ArrEpisode) => label(ep.seasonNumber, ep.episodeNumber);

/** "A", "A and B", "A, B and C". */
const listOf = (names: string[]) =>
  names.length > 1
    ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
    : (names[0] ?? '');

/** Most names listed in one sentence. */
const MAX_LISTED = 6;
const clipped = (names: string[]) =>
  names.length > MAX_LISTED
    ? listOf([
        ...names.slice(0, MAX_LISTED),
        `${names.length - MAX_LISTED} more`,
      ])
    : listOf(names);

const renumbered = (changed: string[], season?: number) =>
  `Re-numbered ${changed.length} file${changed.length === 1 ? '' : 's'} of season ${season} to match Sonarr: ${clipped(changed)}.`;

const leftAlone = (moves: Move[], why: string) => {
  const names = moves.map((m) => nameOf(m.from));
  return `Left ${clipped(names)} as ${names.length === 1 ? 'it is' : 'they are'}: ${why}`;
};

/**
 * Orders re-numbering so no file is ever imported onto an episode that has
 * one (Sonarr would replace it): each chain of moves runs from its end,
 * which must be an episode with no file. Swapped files, chains ending on an
 * episode whose file is not moving, and files claiming the same episode are
 * left, each with a sentence why.
 */
const planMoves = (
  moves: Move[],
  all: ArrEpisode[]
): { ready: Move[][]; left: string[] } => {
  const claims = new Map<number, Move[]>();
  for (const move of moves) {
    claims.set(move.to.id, [...(claims.get(move.to.id) ?? []), move]);
  }
  const left: string[] = [];
  const usable: Move[] = [];
  for (const [, claiming] of claims) {
    if (claiming.length === 1) {
      usable.push(claiming[0]);
    } else {
      left.push(
        leftAlone(
          claiming,
          `their files all came from ${nameOf(claiming[0].to)}’s release, so it is not clear which one it is.`
        )
      );
    }
  }
  const byFrom = new Map(usable.map((m) => [m.from.id, m]));
  const targets = new Set(usable.map((m) => m.to.id));
  const seen = new Set<number>();
  const ready: Move[][] = [];
  for (const start of usable.filter((m) => !targets.has(m.from.id))) {
    const chain: Move[] = [];
    for (let m: Move | undefined = start; m; m = byFrom.get(m.to.id)) {
      chain.push(m);
      seen.add(m.from.id);
    }
    const end = chain[chain.length - 1].to;
    const now = all.find((ep) => ep.id === end.id) ?? end;
    if (now.episodeFileId) {
      left.push(
        leftAlone(
          chain,
          `${nameOf(end)} already has a file that is not being moved, and re-numbering never replaces a file.`
        )
      );
    } else {
      ready.push([...chain].reverse());
    }
  }
  // What no chain reached goes round in a cycle: files swapped.
  const cycles = new Set<number>();
  for (const move of usable) {
    if (seen.has(move.from.id) || cycles.has(move.from.id)) continue;
    const cycle: Move[] = [];
    for (
      let m: Move | undefined = move;
      m && !cycles.has(m.from.id);
      m = byFrom.get(m.to.id)
    ) {
      cycle.push(m);
      cycles.add(m.from.id);
    }
    left.push(
      leftAlone(
        cycle,
        `their files are swapped with each other, which cannot be undone without a file being replaced. An admin can swap them in Sonarr.`
      )
    );
  }
  return { ready, left };
};

interface IssueFixOptions {
  /**
   * Who acts: the person who filed it in Seerr, never someone it was filed
   * on behalf of. Their permissions and limits apply.
   */
  actor?: User;
  /** AI Search's reading, used instead of re-reading the report. */
  asked?: Pick<
    FixRequest,
    'kind' | 'seasons' | 'language' | 'replace' | 'all' | 'redo'
  >;
}

/** A season's replacement, as an admin is asked to approve it. */
const seasonChange = (
  plan: SeasonPlan,
  title: { kind: 'series'; serverId: number; arrId: number }
) => ({
  kind: 'replaceSeason' as const,
  headline: planHeadline(plan),
  title,
  details: planDetails(plan),
  params: { season: plan.seasonNumber, ...approvedOf(plan) },
});

/** Said while whole seasons wait for an admin's approval. */
const WAITS = (req: FixRequest) =>
  `${
    isAdmin(req.user)
      ? 'The AI model read this from the report, so it is waiting for your approval'
      : 'Replacing a whole season needs an admin’s approval, so it is waiting for an admin'
  }${
    req.issueId ? ' (replying “yes” here approves it)' : ''
  }. Once approved, the new files are downloaded first and the current ones removed after. Nothing changes until then.`;

/** What this writes on an issue starts with this. */
const AUTO = 'Automatic fix: ';
const AGENT = 'Admin agent: ';
/** A question of its own that a reply can answer. */
const QUESTION = /\b(?:which|say which) (?:seasons?|episodes?)\b/i;

/** Asked when the words don't say plainly what to replace. */
const ASK_WHICH =
  'which seasons or episodes should be replaced? Reply with just that, for example “replace season 2”, “replace seasons 1 and 3”, “S02E05” or “replace them all”.';

type ReplyReading = Pick<
  FixRequest,
  | 'kind'
  | 'seasonNumber'
  | 'episodeNumber'
  | 'seasons'
  | 'language'
  | 'replace'
  | 'all'
  | 'redo'
> & {
  /** Their words name the season or seasons. */
  namesSeason?: boolean;
  /** Their words are "every season". */
  everySeason?: boolean;
};

/** The seasons a report is about, when its words name them. */
const seasonsReported = (words: string): number[] => {
  const several = seasonsIn(words);
  const one = seasonEpisodeIn(words).season;
  const named = several.length ? several : one !== undefined ? [one] : [];
  return namesSpecials(words)
    ? [...new Set([0, ...named])].sort((a, b) => a - b)
    : named;
};

/**
 * What a reply on an issue asks for: a request ("replace them all", "please
 * redownload season 2"), or the answer to a question this asked ("S02E05",
 * "all of them"). What it leaves out comes from the issue. Undefined for
 * anything else, 'unclear' for a request that doesn't say plainly what to
 * replace.
 *
 * Files are only replaced for a plain request, and on someone else's issue
 * only for one that says "replace": "please try again" is then said to them.
 */
const readReply = (
  text: string,
  issue: Issue,
  {
    report,
    question,
    own,
  }: {
    report: string;
    /** The last thing written automatically, if it was a question. */
    question?: string;
    /** The one replying reported it. */
    own: boolean;
  }
): ReplyReading | 'unclear' | undefined => {
  const tv = issue.media.mediaType === MediaType.TV;
  const said = tv ? seasonEpisodeIn(text) : {};
  const several = tv ? seasonsIn(text) : [];
  // "5", to "Which episode?" or "Which season?".
  const bare = question
    ? text.match(/^\s*(\d{1,3})\s*\.?\s*$/)?.[1]
    : undefined;
  if (tv && bare) {
    if (/which season/i.test(question ?? '')) said.season = Number(bare);
    else said.episode = Number(bare);
  }
  const specials = tv && said.episode === undefined && namesSpecials(text);
  if (specials) said.season ??= 0;
  const every = saysAll(text) && said.episode === undefined;
  const request = requestIn(text);
  const plain = plainRequest(text);
  const answers =
    !!question &&
    !leavesOut(text) &&
    canAnswer(text, said.episode === undefined) &&
    (every ||
      several.length > 0 ||
      said.season !== undefined ||
      said.episode !== undefined);
  if (!request && !plain && !answers) return undefined;

  const first = classify(report, issue.issueType);
  const replace = !!(plain ?? request)?.replace;
  const read = replace
    ? classify(text, issue.issueType)
    : (classify(text) ?? first);
  const kind =
    read?.kind ?? (replace || answers ? ('broken' as const) : undefined);
  if (!kind) return undefined;
  if (REPLACES_FILES.includes(kind) && !answers) {
    const names =
      every ||
      several.length > 0 ||
      said.season !== undefined ||
      !!said.episode;
    if (!plain || leavesOut(text)) {
      return tv && request?.replace && names ? 'unclear' : undefined;
    }
    if (!plain.replace && !own) return undefined;
  }

  const namesSeason = several.length > 0 || said.season !== undefined;
  // The season their report named, when this asked which one it was.
  const seasonNumber = said.season ?? (issue.problemSeason || undefined);
  const episodeNumber =
    said.episode ??
    (every || namesSeason
      ? answers && !every && !several.length
        ? seasonEpisodeIn(report).episode
        : undefined
      : issue.problemEpisode || undefined);
  const where = { seasonNumber, episodeNumber, namesSeason };
  if (kind === 'subtitles' || kind === 'transcribe') {
    return {
      ...read,
      kind,
      ...where,
      ...(every && { all: true }),
    };
  }
  if (!tv || (kind !== 'broken' && kind !== 'replaceSeason')) {
    return { kind: tv || kind !== 'replaceSeason' ? kind : 'broken', ...where };
  }
  if (episodeNumber !== undefined) return { kind: 'broken', ...where };
  if (namesOnlySome(text) && !every) return { kind: 'broken', ...where };
  if (several.length) {
    return { kind: 'replaceSeason', ...where, seasons: several };
  }
  // Every season only when they say so, or when nothing says which: "all" on
  // an issue about some seasons is those.
  const everySeason = said.season === undefined && EVERY_SEASON.test(text);
  if (seasonNumber !== undefined && !everySeason) {
    return { kind: 'replaceSeason', ...where };
  }
  const complaint = complaintIn(report).words;
  const reported = seasonsReported(complaint);
  if (!everySeason && leavesOut(report)) return 'unclear';
  return {
    kind: 'replaceSeason',
    ...where,
    everySeason,
    seasons: everySeason || !reported.length ? 'all' : reported,
  };
};

const today = () => new Date().toISOString().slice(0, 10);

/** Kept marks: allowances in use, and fixes holding a title. */
const USE = 'use:';
const HELD = 'held:';

class AutoFix {
  /** Last fix time per title and kind, to prevent repeats. */
  private recent = new Map<string, number>();
  /** Daily usage by "kind:user:day". */
  private used = new Map<string, number>();
  /** Reading back what the last day used, once. */
  private loading?: Promise<void>;
  /** Writes of marks, in order. */
  private writes: Promise<void> = Promise.resolve();
  private purgedAt = 0;

  /**
   * Reads back the last day's allowances and fixes, so a restart does not
   * reset them. Tried again on the next fix if the database fails.
   */
  private loaded(): Promise<void> {
    this.loading ??= (async () => {
      const marks = getRepository(AutoFixMark);
      await marks.delete({ at: LessThan(new Date(Date.now() - DAY)) });
      for (const mark of await marks.find()) {
        if (mark.key.startsWith(USE)) {
          const key = mark.key.slice(USE.length);
          this.used.set(key, Math.max(this.used.get(key) ?? 0, mark.count));
        } else if (mark.key.startsWith(HELD)) {
          const key = mark.key.slice(HELD.length);
          const at = new Date(mark.at).getTime();
          this.recent.set(key, Math.max(this.recent.get(key) ?? 0, at));
        }
      }
    })().catch((e) => {
      this.loading = undefined;
      logger.warn('Could not read back auto-fix limits', {
        label: LABEL,
        errorMessage: message(e),
      });
    });
    return this.loading;
  }

  /** Keeps a mark, or with no count removes it. Never throws. */
  private keep(key: string, count?: number): Promise<void> {
    const now = Date.now();
    const purge = now - this.purgedAt > HOUR;
    if (purge) this.purgedAt = now;
    this.writes = this.writes
      .then(async () => {
        const marks = getRepository(AutoFixMark);
        if (purge) {
          await marks.delete({ at: LessThan(new Date(now - DAY)) });
        }
        if (count === undefined) {
          await marks.delete({ key });
        } else {
          await marks.upsert({ key, count, at: new Date(now) }, ['key']);
        }
      })
      .catch((e) => {
        logger.warn('Could not keep auto-fix limits', {
          label: LABEL,
          errorMessage: message(e),
        });
      });
    return this.writes;
  }

  /**
   * Claims a key; undefined if claimed within `within`, else a callback that
   * releases it.
   */
  private async claim(
    key: string,
    within: number
  ): Promise<(() => void) | undefined> {
    await this.loaded();
    const now = Date.now();
    if (this.recent.size > 5000) {
      for (const [k, at] of this.recent) {
        if (now - at > DAY) this.recent.delete(k);
      }
    }
    const at = this.recent.get(key);
    if (at && now - at < within) return undefined;
    this.recent.set(key, now);
    await this.keep(`${HELD}${key}`, 0);
    return () => {
      if (this.recent.get(key) === now) {
        this.recent.delete(key);
        void this.keep(`${HELD}${key}`);
      }
    };
  }

  /**
   * Takes one daily allowance before the work, so simultaneous reports can't
   * all pass. Admins are unlimited. Returns a refund, or undefined if none
   * left.
   */
  private async take(
    what: 'fix' | 'replace',
    user: User,
    limit: number
  ): Promise<(() => void) | undefined> {
    if (isAdmin(user)) return () => undefined;
    await this.loaded();
    const key = `${what}:${user.id}:${today()}`;
    if (this.used.size > 5000) {
      for (const k of this.used.keys()) {
        if (!k.endsWith(today())) this.used.delete(k);
      }
    }
    const count = this.used.get(key) ?? 0;
    if (count >= limit) return undefined;
    this.used.set(key, count + 1);
    await this.keep(`${USE}${key}`, count + 1);
    return () => {
      const left = Math.max(0, (this.used.get(key) ?? 1) - 1);
      this.used.set(key, left);
      void this.keep(`${USE}${key}`, left);
    };
  }

  /** Clears state, for tests; what was kept is read back again. */
  public reset() {
    this.recent.clear();
    this.used.clear();
    this.loading = undefined;
  }

  /** Running issue fixes. */
  private pending = new Set<Promise<unknown>>();

  public enabledFor(user?: User | null): boolean {
    return featureEnabled('autoFix', user);
  }

  public async run(req: FixRequest): Promise<FixResult> {
    if (req.media.mediaType === MediaType.MUSIC && req.kind !== 'missing') {
      return { kind: req.kind, ...MUSIC_ONLY_MISSING };
    }
    const refund = await this.take('fix', req.user, MAX_FIXES_PER_DAY);
    if (!refund) {
      return {
        kind: req.kind,
        ok: false,
        message:
          'You have asked for as many fixes today as allowed. Try again tomorrow, or ask an admin.',
      };
    }
    const result = await this.dispatch(req).catch((e): Outcome => {
      logger.warn('Automatic fix failed', {
        label: LABEL,
        kind: req.kind,
        mediaId: req.media.id,
        errorMessage: message(e),
      });
      // Only Shown errors reach the user; others may name internal hosts.
      return {
        ok: false,
        message:
          e instanceof Shown
            ? e.message
            : 'That could not be fixed right now. An admin can see why in the logs.',
      };
    });
    // Asked again and again with nothing found, a search still counts.
    const { searched, ...answer } = result;
    if (!result.ok && !searched) refund();
    logger.info('Automatic fix', {
      label: LABEL,
      kind: req.kind,
      mediaId: req.media.id,
      ok: result.ok,
      userId: req.user.id,
    });
    return { kind: req.kind, ...answer };
  }

  private dispatch(req: FixRequest): Promise<Outcome> {
    switch (req.kind) {
      case 'subtitles':
        return this.subtitles(req);
      case 'transcribe':
        return this.transcribe(req);
      case 'missing':
        return this.missing(req);
      case 'broken':
        return this.broken(req);
      case 'wrongEpisode':
        return this.wrongEpisode(req);
      case 'replaceSeason':
        return this.replaceSeason(req);
    }
  }

  /** Runs `work` holding `key`; gives the key back if nothing came of it. */
  private async holding(
    key: string,
    within: number,
    busy: string,
    work: () => Promise<Outcome>
  ): Promise<Outcome> {
    const release = await this.claim(key, within);
    if (!release) return { ok: false, message: busy };
    try {
      const outcome = await work();
      if (!outcome.ok) release();
      return outcome;
    } catch (e) {
      release();
      throw e;
    }
  }

  private async subtitles(req: FixRequest): Promise<Outcome> {
    if (!subtitlesReady()) return NO_BAZARR('subtitles cannot be fetched');
    if (!req.media.externalServiceId) return NOT_ON_SERVER;
    // Bazarr follows one Radarr and one Sonarr; other servers' ids don't apply.
    const arrId = bazarrIdOf(req.media);
    if (!arrId) return NOT_IN_BAZARR;
    req = wholeScope(req);
    if (needsSeason(req)) return ASK_SEASON;
    const isMovie = req.media.mediaType === MediaType.MOVIE;
    const key = `subs:${req.media.id}:${req.seasonNumber ?? ''}:${req.episodeNumber ?? ''}:${req.language ?? ''}`;
    if (!isMovie && req.episodeNumber === undefined && req.all) {
      // Every episode's subtitles, one at a time: held for a day.
      const whole = req;
      return this.holding(
        `${key}:all`,
        DAY,
        'The subtitles of these episodes were already set to be replaced today.',
        () => this.replaceAllSubtitles(whole, arrId)
      );
    }
    const asked = req.all ? { ...req, replace: true } : req;
    return this.holding(
      key,
      HOUR,
      'Subtitles for this were looked for in the last hour.',
      () => this.findSubtitles(asked, arrId, isMovie)
    );
  }

  /** Bulk subtitle work, one episode at a time across requests. */
  private subtitleWork: Promise<void> = Promise.resolve();

  /**
   * Episodes of a series with a file in Sonarr, as "SxE"; undefined when
   * Sonarr can't say.
   */
  private async withFiles(media: Media): Promise<Set<string> | undefined> {
    const sonarr = sonarrFor(media);
    if (!sonarr) return undefined;
    try {
      return new Set(
        (await sonarr.api.episodes(sonarr.id))
          .filter((e) => e.hasFile)
          .map((e) => `${e.seasonNumber}x${e.episodeNumber}`)
      );
    } catch {
      return undefined;
    }
  }

  /**
   * Replaces the subtitles of every episode in scope (a season, or the whole
   * series but its specials), even where they exist: each is searched for
   * with the providers and the best result downloaded, from another
   * provider than last time first. One with nothing found is transcribed
   * when Bazarr has Whisper. Runs in the background, one episode at a time.
   */
  private async replaceAllSubtitles(
    req: FixRequest,
    arrId: number
  ): Promise<Outcome> {
    const [all, files] = await Promise.all([
      bazarr().getEpisodes(arrId),
      this.withFiles(req.media),
    ]);
    const where =
      req.seasonNumber === undefined
        ? 'the series'
        : `season ${req.seasonNumber}`;
    const inScope = all
      .filter(
        (e) =>
          (req.seasonNumber === undefined
            ? e.season > 0
            : e.season === req.seasonNumber) &&
          (!files || files.has(`${e.season}x${e.episode}`))
      )
      .sort((a, b) => a.season - b.season || a.episode - b.episode);
    if (!inScope.length) {
      return {
        ok: false,
        message: `No episode of ${where} has a file, so there are no subtitles to replace.`,
      };
    }
    const chosen = inScope.slice(0, MAX_SUBTITLE_EPISODES);
    const titleKey = `tv:${req.media.tmdbId}`;
    const work = this.subtitleWork.then(() =>
      transcriber.searching(titleKey, async () => {
        const tally: Replaced = {
          downloaded: 0,
          transcribing: 0,
          none: 0,
          failed: 0,
        };
        for (const episode of chosen) {
          const done = await this.replaceEpisodeSubtitles(
            req,
            arrId,
            titleKey,
            episode
          ).catch((e): keyof Replaced => {
            logger.warn('Could not replace an episode’s subtitles', {
              label: LABEL,
              mediaId: req.media.id,
              episode: label(episode.season, episode.episode),
              errorMessage: message(e),
            });
            return 'failed';
          });
          tally[done]++;
        }
        logger.info('Replaced the subtitles of a series', {
          label: LABEL,
          mediaId: req.media.id,
          ...tally,
        });
        if (req.issueId) await this.replacedOnIssue(req.issueId, tally);
      })
    );
    this.subtitleWork = work.catch(() => undefined);
    this.pending.add(work);
    void work.catch(() => undefined).finally(() => this.pending.delete(work));
    const language = req.language ? `${languageName(req.language)} ` : '';
    return {
      ok: true,
      message:
        `Replacing the ${language}subtitles of ${episodeCount(chosen.length)} of ${where}, one at a time. Each shows on the title's page once it is in, and an episode no provider has subtitles for is transcribed from the audio when Bazarr has Whisper.` +
        (inScope.length > chosen.length
          ? ` One request covers at most ${MAX_SUBTITLE_EPISODES} episodes, so the other ${inScope.length - chosen.length} are left out: ask for them a season at a time.`
          : ''),
      link: `/tv/${req.media.tmdbId}`,
    };
  }

  /** One episode of a whole-title replacement; what came of it. */
  private async replaceEpisodeSubtitles(
    req: FixRequest,
    arrId: number,
    titleKey: string,
    episode: BazarrEpisode
  ): Promise<keyof Replaced> {
    const api = bazarr();
    const id = episode.sonarrEpisodeId;
    const lastProvider = (await api.getEpisodeHistory(id))[0]?.provider;
    const results = await api.searchEpisode(id);
    const best = bestSubtitle(
      results,
      wantedLanguages(episode, req.language, true),
      true,
      lastProvider
    );
    if (best) {
      try {
        const end = await api.downloadEpisode(arrId, id, choiceOf(best));
        return end === 'failed' || end === 'gone' ? 'failed' : 'downloaded';
      } finally {
        forgetEpisodeHistory(id);
      }
    }
    if (results.some((r) => r.provider === WHISPER_PROVIDER)) {
      queueEpisodesTranscription(titleKey, arrId, [episode]);
      return 'transcribing';
    }
    return 'none';
  }

  /** Says on the issue how a whole-title replacement went. */
  private async replacedOnIssue(
    issueId: number,
    tally: Replaced
  ): Promise<void> {
    const parts = [
      tally.downloaded && `${episodeCount(tally.downloaded)} got new subtitles`,
      tally.transcribing &&
        `${episodeCount(tally.transcribing)} had none from the providers and ${tally.transcribing === 1 ? 'is' : 'are'} being transcribed`,
      tally.none &&
        `${episodeCount(tally.none)} had none from the providers, and Bazarr has no Whisper to transcribe them`,
      tally.failed &&
        `${episodeCount(tally.failed)} could not be done, which an admin can see in the logs`,
    ].filter((part): part is string => !!part);
    if (!parts.length) return;
    try {
      const issue = await getRepository(Issue).findOne({
        where: { id: issueId },
        relations: { createdBy: true },
      });
      if (!issue) return;
      const text = parts.join('; ');
      await getRepository(IssueComment).save(
        new IssueComment({
          issue,
          user: (await owner()) ?? issue.createdBy,
          message: `Automatic fix: the subtitles are done. ${text.charAt(0).toUpperCase()}${text.slice(1)}.`,
        })
      );
    } catch (e) {
      logger.warn('Could not say on an issue how its subtitles went', {
        label: LABEL,
        issueId,
        errorMessage: message(e),
      });
    }
  }

  private async findSubtitles(
    req: FixRequest,
    arrId: number,
    isMovie: boolean
  ): Promise<Outcome> {
    const api = bazarr();
    // Whole series/season: Bazarr's (slow) missing search, then Whisper for the
    // rest.
    if (!isMovie && req.episodeNumber === undefined) {
      searchMissingSeriesOrTranscribe(`tv:${req.media.tmdbId}`, arrId).catch(
        (e) =>
          logger.warn('Bazarr could not search for a series’ subtitles', {
            label: LABEL,
            errorMessage: e instanceof Error ? e.message : String(e),
          })
      );
      return {
        ok: true,
        message: `Asked Bazarr to search for every subtitle this series is missing. Episodes it finds nothing for are then transcribed from the audio, when Bazarr has Whisper. ${HOW_TO_ASK_ALL}`,
        link: `/tv/${req.media.tmdbId}`,
      };
    }

    let item: Pick<BazarrEpisode, 'subtitles' | 'missing_subtitles'>;
    let lastProvider: string | null | undefined;
    let results: BazarrSearchResult[];
    let download: (r: BazarrSearchResult) => Promise<BazarrJobEnd>;
    if (isMovie) {
      const movie = await api.getMovie(arrId);
      if (!movie) return NOT_ON_SERVER;
      item = movie;
      lastProvider = (await api.getMovieHistory(arrId))[0]?.provider;
      results = await api.searchMovie(arrId);
      download = (r) => api.downloadMovie(arrId, choiceOf(r));
    } else {
      const episode = await findEpisode(
        arrId,
        req.seasonNumber!,
        req.episodeNumber!
      );
      if (!episode) {
        return {
          ok: false,
          message: `Bazarr does not have ${label(req.seasonNumber, req.episodeNumber)}.`,
        };
      }
      item = episode;
      lastProvider = (await api.getEpisodeHistory(episode.sonarrEpisodeId))[0]
        ?.provider;
      results = await api.searchEpisode(episode.sonarrEpisodeId);
      download = async (r) => {
        try {
          return await api.downloadEpisode(
            arrId,
            episode.sonarrEpisodeId,
            choiceOf(r)
          );
        } finally {
          forgetEpisodeHistory(episode.sonarrEpisodeId);
        }
      };
    }

    // Replace: the present languages; otherwise the missing ones; default
    // English.
    const wanted = wantedLanguages(item, req.language, !!req.replace);
    const best = bestSubtitle(results, wanted, !!req.replace, lastProvider);
    if (best) {
      const end = await download(best);
      if (end === 'failed' || end === 'gone') {
        return {
          ok: false,
          message: `Bazarr could not download the ${best.language} subtitles from ${best.provider}.`,
        };
      }
      const match = Math.round(Number(best.score));
      return {
        ok: true,
        message:
          end === 'timedOut'
            ? `Asked Bazarr for ${best.language} subtitles from ${best.provider} (match ${match}%); it is still getting them.`
            : `Downloaded ${best.language} subtitles from ${best.provider} (match ${match}%).`,
        link: isMovie
          ? `/movie/${req.media.tmdbId}`
          : `/tv/${req.media.tmdbId}`,
      };
    }
    if (results.some((r) => r.provider === WHISPER_PROVIDER)) {
      const transcribed = await this.queueTranscription(req, arrId);
      return {
        ...transcribed,
        message: `No ${wanted.join('/')} subtitles were found. ${transcribed.message}`,
      };
    }
    return {
      ok: false,
      message: `No ${wanted.join('/')} subtitles were found, and Bazarr has no Whisper set up to transcribe them.`,
    };
  }

  private async transcribe(req: FixRequest): Promise<Outcome> {
    if (!subtitlesReady()) return NO_BAZARR('nothing can be transcribed');
    if (!req.media.externalServiceId) return NOT_ON_SERVER;
    const arrId = bazarrIdOf(req.media);
    if (!arrId) return NOT_IN_BAZARR;
    const asked = wholeScope(req);
    if (needsSeason(asked)) return ASK_SEASON;
    return this.holding(
      `transcribe:${asked.media.id}:${asked.seasonNumber ?? ''}:${asked.episodeNumber ?? ''}${asked.redo ? ':redo' : asked.all ? ':all' : ''}`,
      HOUR,
      'This was queued for transcription in the last hour.',
      () => this.queueTranscription(asked, arrId)
    );
  }

  private async queueTranscription(
    req: FixRequest,
    arrId: number
  ): Promise<Outcome> {
    if (req.media.mediaType === MediaType.MOVIE) {
      const added = queueMovieTranscription(`movie:${req.media.tmdbId}`, arrId);
      return {
        ok: true,
        message: added
          ? 'Transcribing the audio with Whisper. It runs one title at a time, so it can take a while.'
          : 'It is already being transcribed.',
        link: `/movie/${req.media.tmdbId}`,
      };
    }
    if (req.all || req.redo) return this.transcribeAll(req, arrId);
    const scope =
      req.episodeNumber !== undefined
        ? 'episode'
        : req.seasonNumber !== undefined
          ? 'season'
          : 'missing';
    const added = await queueSeriesTranscription(
      `tv:${req.media.tmdbId}`,
      arrId,
      scope,
      req.seasonNumber,
      req.episodeNumber
    );
    return {
      ok: added > 0,
      message: added
        ? `Transcribing ${added} episode${added === 1 ? '' : 's'} with Whisper, one at a time.`
        : scope === 'missing'
          ? 'No episode is missing subtitles that has not been transcribed already. Say “transcribe every episode” to have episodes with subtitles transcribed too.'
          : 'Those episodes are already transcribed or queued.',
      link: `/tv/${req.media.tmdbId}`,
    };
  }

  /**
   * Transcribes what was asked for (an episode, a season, or the whole
   * series but its specials) even where subtitles exist; with `redo`, also
   * episodes transcribed before.
   */
  private async transcribeAll(
    req: FixRequest,
    arrId: number
  ): Promise<Outcome> {
    const scope =
      req.episodeNumber !== undefined
        ? 'episode'
        : req.seasonNumber !== undefined
          ? 'season'
          : 'notTranscribed';
    const inScope = (
      await transcriptionScope(
        arrId,
        scope,
        req.seasonNumber,
        req.episodeNumber,
        { redo: req.redo }
      )
    )
      .filter((e) => scope !== 'notTranscribed' || e.season > 0)
      .sort((a, b) => a.season - b.season || a.episode - b.episode);
    const chosen = inScope.slice(0, MAX_SUBTITLE_EPISODES);
    const added = queueEpisodesTranscription(
      `tv:${req.media.tmdbId}`,
      arrId,
      chosen
    );
    return {
      ok: added > 0,
      message: added
        ? `Transcribing ${episodeCount(added)} with Whisper, one at a time, whether or not they have subtitles.` +
          (inScope.length > chosen.length
            ? ` One request covers at most ${MAX_SUBTITLE_EPISODES} episodes, so the other ${inScope.length - chosen.length} are left out: ask for them a season at a time.`
            : '')
        : req.redo
          ? 'Those episodes are already queued for transcription.'
          : 'Those episodes are already transcribed or queued. To have them transcribed again, ask to redo the transcription.',
      link: `/tv/${req.media.tmdbId}`,
    };
  }

  private async missing(req: FixRequest): Promise<Outcome> {
    if (req.media.mediaType === MediaType.MUSIC) {
      return this.missingMusic(req);
    }
    if (req.media.mediaType === MediaType.MOVIE) {
      const radarr = radarrFor(req.media);
      if (!radarr) return NOT_ON_SERVER;
      return this.holding(
        `missing:${req.media.id}`,
        HOUR,
        'This was searched for in the last hour.',
        async () => {
          await radarr.api.searchMovie(radarr.id);
          const handedOn = getSettings().backfill.includeMovies
            ? await this.handOn(req, 'movie', radarr.serverId, radarr.id)
            : false;
          const looking = getSettings().backfill.includeMovies
            ? await this.backfillSearch(
                req,
                'movie',
                radarr.serverId,
                radarr.id
              )
            : undefined;
          return looking
            ? {
                ok: true,
                link: looking.link,
                message: `Searching for it: Radarr is looking, and Backfill is checking indexers for releases Radarr cannot see. ${whoApproves(req, 'anything')}${
                  handedOn ? agentAfter(req) : ''
                }`,
              }
            : { ok: true, message: 'Asked Radarr to search for it again.' };
        }
      );
    }
    const sonarr = sonarrFor(req.media);
    if (!sonarr) return NOT_ON_SERVER;
    return this.holding(
      `missing:${req.media.id}`,
      HOUR,
      'Missing episodes were searched for in the last hour.',
      () => this.searchMissing(req, sonarr)
    );
  }

  /**
   * Lidarr re-searches the album, and Backfill (with Music on) looks for
   * releases Lidarr can't see. Without an album, all the artist's missing ones.
   */
  private async missingMusic(req: FixRequest): Promise<Outcome> {
    const lidarrs = getSettings().lidarr;
    const server =
      lidarrs.find((s) => s.id === req.media.serviceId) ??
      lidarrs.find((s) => s.isDefault);
    if (!server) return NOT_ON_SERVER;
    const api = lidarrApi(server);
    const album = req.album;
    if (!album) {
      const artistId = req.media.externalServiceId;
      if (!artistId) return NOT_ON_SERVER;
      return this.holding(
        `missing:artist:${req.media.id}`,
        HOUR,
        'Their missing albums were searched for in the last hour.',
        async () => {
          await api.searchArtist(artistId);
          return {
            ok: true,
            message: `Asked Lidarr to search for every missing album of ${
              req.media.foreignTitle ?? 'theirs'
            }.`,
          };
        }
      );
    }
    const link = album.mbId ? `/music/album/${album.mbId}` : undefined;
    if (!album.lidarrAlbumId) {
      return {
        ok: false,
        message: `${album.title} isn’t in Lidarr, so there is nothing to search for. It can be requested instead.`,
        ...(link && { link }),
      };
    }
    if (
      album.status === MediaStatus.AVAILABLE &&
      !!album.trackCount &&
      (album.trackFileCount ?? 0) >= album.trackCount
    ) {
      return {
        ok: false,
        message: `Lidarr has every track of ${album.title}, so nothing is missing. If some won't play, ask an admin.`,
        ...(link && { link }),
      };
    }
    const lidarrAlbumId = album.lidarrAlbumId;
    return this.holding(
      `missing:album:${album.id}`,
      HOUR,
      'This album was searched for in the last hour.',
      async () => {
        await api.searchAlbums([lidarrAlbumId]);
        const looking =
          getSettings().backfill.includeMusic && musicReady()
            ? await this.backfillSearch(req, 'album', server.id, lidarrAlbumId)
            : undefined;
        return looking
          ? {
              ok: true,
              link: looking.link ?? link,
              message: `Searching for ${album.title}: Lidarr is looking, and Backfill is checking indexers for releases Lidarr cannot see. ${whoApproves(req, 'anything')}`,
            }
          : {
              ok: true,
              ...(link && { link }),
              message: `Asked Lidarr to search for ${album.title} again.`,
            };
      }
    );
  }

  private async searchMissing(
    req: FixRequest,
    sonarr: NonNullable<ReturnType<typeof sonarrFor>>
  ): Promise<Outcome> {
    const episodes = await sonarr.api.episodes(sonarr.id);
    const now = Date.now();
    const missing = episodes.filter(
      (ep) =>
        ep.monitored &&
        !ep.hasFile &&
        ep.seasonNumber > 0 &&
        (req.seasonNumber === undefined ||
          ep.seasonNumber === req.seasonNumber) &&
        !!ep.airDateUtc &&
        new Date(ep.airDateUtc).getTime() < now
    );
    if (!missing.length) {
      // Nothing missing: ask what's actually wrong.
      return {
        ok: false,
        message:
          req.seasonNumber !== undefined
            ? `Sonarr has every aired episode of season ${req.seasonNumber}, so nothing is missing. What is wrong with it: should I replace the whole season, check it for mixed-up episodes, or fix its subtitles?`
            : 'Sonarr has every aired episode, so nothing is missing. What is wrong with it: seasons to replace (say which, or all of them), mixed-up episodes, or subtitles?',
      };
    }
    const count = `${missing.length} missing episode${missing.length === 1 ? '' : 's'}`;
    // Sonarr search first; Backfill for packs Sonarr can't see.
    await sonarr.api.searchEpisodes(missing.map((ep) => ep.id));
    const handedOn = await this.handOn(
      req,
      'series',
      sonarr.serverId,
      sonarr.id
    );
    const looking = await this.backfillSearch(
      req,
      'series',
      sonarr.serverId,
      sonarr.id
    );
    return looking
      ? {
          ok: true,
          link: looking.link,
          message: `Searching for the ${count}: Sonarr is looking, and Backfill is checking indexers for packs Sonarr cannot see. ${whoApproves(req, 'any pack')}${
            handedOn ? agentAfter(req) : ''
          }`,
        }
      : { ok: true, message: `Asked Sonarr to search for the ${count}.` };
  }

  /**
   * Queues an admin agent follow-up if the searches find nothing; not for
   * titles ignored in Backfill.
   */
  private async handOn(
    req: FixRequest,
    kind: 'series' | 'movie',
    serverId: number,
    arrId: number,
    replace?: boolean
  ): Promise<boolean> {
    try {
      if (!backfill.readiness().ready) return false;
      const row = await backfill.track(kind, serverId, arrId);
      if (row.status === 'ignored') return false;
      const run = await agent.afterReport({
        kind,
        serverId,
        arrId,
        title: row.title,
        reporter: req.user,
        issueId: req.issueId,
        seasonNumber: req.seasonNumber,
        ...(Array.isArray(req.seasons) ? { seasons: req.seasons } : {}),
        ...(replace ? { replace: true } : {}),
      });
      return !!run;
    } catch (e) {
      logger.warn('Could not hand a report on to the admin agent', {
        label: LABEL,
        errorMessage: message(e),
      });
      return false;
    }
  }

  /**
   * Starts a Backfill search unless unconfigured, ignored or done. Admins get
   * its page link.
   */
  private async backfillSearch(
    req: FixRequest,
    kind: BackfillKind,
    serverId: number,
    arrId: number
  ): Promise<{ link?: string } | undefined> {
    if (!backfill.readiness().ready) return undefined;
    const row = await backfill.track(kind, serverId, arrId);
    if (row.status === 'ignored' || row.status === 'done') return undefined;
    backfill.startSearch(row.id, (await owner()) ?? undefined, {
      autoApprove: isAdmin(req.user),
    });
    return isAdmin(req.user) ? { link: `/backfill/series/${row.id}` } : {};
  }

  private async broken(req: FixRequest): Promise<Outcome> {
    if (req.media.mediaType === MediaType.MOVIE) {
      return this.replaceMovie(req);
    }
    if (req.episodeNumber === undefined) return askEpisode(req.seasonNumber);
    if (req.seasonNumber === undefined) return ASK_SEASON;
    const sonarr = sonarrFor(req.media);
    if (!sonarr) return NOT_ON_SERVER;
    const all = await sonarr.api.episodes(sonarr.id);
    const episode = all.find(
      (ep) =>
        ep.seasonNumber === req.seasonNumber &&
        ep.episodeNumber === req.episodeNumber
    );
    if (!episode) {
      return {
        ok: false,
        message: `Sonarr has no ${label(req.seasonNumber, req.episodeNumber)}.`,
      };
    }
    return this.replaceEpisode(sonarr.api, episode, all, req.user);
  }

  private async replaceEpisode(
    api: FixSonarr,
    episode: ArrEpisode,
    all: ArrEpisode[],
    user: User
  ): Promise<Outcome> {
    const name = label(episode.seasonNumber, episode.episodeNumber);
    if (!episode.hasFile || !episode.episodeFileId) {
      await api.searchEpisodes([episode.id]);
      return {
        ok: true,
        message: `${name} has no file, so Sonarr was asked to search for it.`,
      };
    }
    // A multi-episode file is left to an admin: removing it removes the others.
    const sharing = all.filter(
      (ep) => ep.id !== episode.id && ep.episodeFileId === episode.episodeFileId
    );
    if (sharing.length) {
      return {
        ok: false,
        message: `${name} shares its file with ${sharing
          .map((ep) => label(ep.seasonNumber, ep.episodeNumber))
          .join(', ')}, so it was left for an admin.`,
      };
    }
    return this.holding(
      `replace:episode:${episode.id}`,
      DAY,
      `${name} was already replaced in the last day.`,
      () =>
        this.swap(user, {
          name,
          app: 'Sonarr',
          episodeId: episode.id,
          current: async () => {
            const [file, history] = await Promise.all([
              api.episodeFile(episode.episodeFileId),
              api.history(episode.id),
            ]);
            return {
              title: originOf(file, history),
              group: file?.releaseGroup,
            };
          },
          releases: () => api.releases(episode.id),
          remove: () => api.deleteEpisodeFile(episode.episodeFileId),
          grab: (release) => api.grab(release),
          search: () => api.searchEpisodes([episode.id]),
        })
    );
  }

  private async replaceMovie(req: FixRequest): Promise<Outcome> {
    const radarr = radarrFor(req.media);
    if (!radarr) return NOT_ON_SERVER;
    const movie = await radarr.api.movieDetail(radarr.id);
    if (!movie.hasFile || !movie.movieFile) {
      await radarr.api.searchMovie(radarr.id);
      return {
        ok: true,
        message: 'It has no file, so Radarr was asked to search for it.',
      };
    }
    const file = movie.movieFile;
    return this.holding(
      `replace:movie:${radarr.id}`,
      DAY,
      'It was already replaced in the last day.',
      () =>
        this.swap(req.user, {
          app: 'Radarr',
          current: async () => ({
            title: originOf(file, await radarr.api.history(radarr.id)),
            group: file.releaseGroup,
          }),
          releases: () => radarr.api.releases(radarr.id),
          remove: () => radarr.api.deleteMovieFile(file.id),
          grab: (release) => radarr.api.grab(release),
          search: () => radarr.api.searchMovie(radarr.id),
        })
    );
  }

  /**
   * Removes the file only once a replacement is found (the *arrs won't import
   * same quality over it), then grabs it. Counts toward the daily limit
   * unless nothing was removed.
   */
  private async swap(user: User, swap: Swap): Promise<Outcome> {
    const refund = await this.take('replace', user, MAX_REPLACED_PER_DAY);
    if (!refund) return { ok: false, message: TOO_MANY };
    const of = swap.name ? ` of ${swap.name}` : '';
    try {
      const current = await swap.current();
      const release = pickReplacement(
        (await swap.releases()).filter(
          (r) => !blockedGroupOf(r.title, r.releaseGroup)
        ),
        current,
        swap.episodeId
      );
      if (!release) {
        refund();
        return {
          ok: false,
          message: `No other release${of} was found, so the file was left in place.`,
        };
      }
      await swap.remove();
      try {
        await swap.grab(release);
      } catch {
        await swap.search().catch(() => undefined);
        throw new Shown(
          `The broken file${of} was removed, but the other release could not be grabbed, so ${swap.app} is searching for one instead.`
        );
      }
      return {
        ok: true,
        message: `Replacing ${swap.name ?? 'it'}: removed ${
          current.title ?? 'the old file'
        } and grabbed ${grabbedFrom(release)}.`,
      };
    } catch (e) {
      if (!(e instanceof Shown)) refund();
      throw e;
    }
  }

  /**
   * Replaces every file of a season (season.ts): immediately for admins
   * (repeatable the same day); others need admin approval, once a day per
   * season. Several seasons are done one after another and answered
   * together. For a movie, replaces its one file.
   */
  private async replaceSeason(req: FixRequest): Promise<Outcome> {
    if (req.media.mediaType === MediaType.MOVIE) {
      return this.replaceMovie(req);
    }
    if (req.seasonNumber === undefined && !req.seasons?.length) {
      return {
        ok: false,
        message:
          'Which season should be replaced? Say its number, for example “replace season 2”.',
      };
    }
    const sonarr = sonarrFor(req.media);
    if (!sonarr) return NOT_ON_SERVER;
    if (req.seasons) {
      const seasons =
        req.seasons === 'all'
          ? await seasonsWithFiles(sonarr.api, sonarr.id)
          : req.seasons;
      // Nothing to replace: what is monitored is searched for instead.
      if (!seasons.length) {
        return this.missing({ ...req, kind: 'missing', seasons: undefined });
      }
      return seasons.length === 1
        ? this.replaceSeason({
            ...req,
            seasonNumber: seasons[0],
            seasons: undefined,
          })
        : this.replaceSeasons(req, sonarr, seasons);
    }
    const season = req.seasonNumber as number;
    const admin = isAdmin(req.user);
    const release = admin
      ? () => undefined
      : await this.claim(`replace:season:${req.media.id}:${season}`, DAY);
    if (!release) {
      return {
        ok: false,
        message: `Season ${season} was already asked to be replaced today. An admin can see where that stands, or ask again tomorrow.`,
      };
    }
    const refund = await this.take('replace', req.user, MAX_REPLACED_PER_DAY);
    if (!refund) {
      release();
      return { ok: false, message: TOO_MANY };
    }
    try {
      const outcome = await this.seasonWork(req, sonarr, season);
      if (!outcome.ok) {
        if (!outcome.searched) release();
        refund();
      }
      return outcome;
    } catch (e) {
      release();
      refund();
      throw e;
    }
  }

  /** Several seasons in one go: one allowance, one approval, one answer. */
  private async replaceSeasons(
    req: FixRequest,
    sonarr: NonNullable<ReturnType<typeof sonarrFor>>,
    seasons: number[]
  ): Promise<Outcome> {
    const claims = new Map<number, () => void>();
    for (const season of seasons) {
      const release = isAdmin(req.user)
        ? () => undefined
        : await this.claim(`replace:season:${req.media.id}:${season}`, DAY);
      if (release) claims.set(season, release);
    }
    const giveBack = (of = [...claims.keys()]) =>
      of.forEach((season) => claims.get(season)?.());
    if (!claims.size) {
      return {
        ok: false,
        message:
          'These seasons were already asked to be replaced today. An admin can see where that stands, or ask again tomorrow.',
      };
    }
    const refund = await this.take('replace', req.user, MAX_REPLACED_PER_DAY);
    if (!refund) {
      giveBack();
      return { ok: false, message: TOO_MANY };
    }
    try {
      const { outcome, without } = await this.seasonsWork(req, sonarr, [
        ...claims.keys(),
      ]);
      giveBack(without);
      if (!outcome.ok) refund();
      return outcome;
    } catch (e) {
      giveBack();
      refund();
      throw e;
    }
  }

  /**
   * Works through seasons one at a time, so Sonarr and the indexers are not
   * asked for all of them at once. One that fails doesn't stop the others.
   * `without` lists those that can be asked for again the same day.
   */
  private async seasonsWork(
    req: FixRequest,
    sonarr: NonNullable<ReturnType<typeof sonarrFor>>,
    seasons: number[]
  ): Promise<{ outcome: Outcome; without: number[] }> {
    await req.progress?.(
      `Looking for other releases of ${seasonNames(seasons)}, one season at a time. This can take a few minutes; what comes of it is written here.`
    );
    const ask = !isAdmin(req.user) || !!req.unconfirmed;
    const title = {
      kind: 'series' as const,
      serverId: sonarr.serverId,
      arrId: sonarr.id,
    };
    const plans: SeasonPlan[] = [];
    const replaced: { season: number; brief: string }[] = [];
    const episodeIds: number[] = [];
    const nothing: number[] = [];
    const notGrabbed: number[] = [];
    const failed: number[] = [];
    let name = 'the series';
    for (const season of seasons) {
      try {
        const plan = await planSeason(sonarr.api, sonarr.id, season);
        if ('nothing' in plan) {
          nothing.push(season);
          continue;
        }
        name = plan.name;
        if (ask) {
          plans.push(plan);
          continue;
        }
        const done = await carryOutSeason(sonarr.api, plan);
        if (done.ok) {
          replaced.push({ season, brief: done.brief ?? done.message });
          episodeIds.push(...done.episodeIds);
        } else {
          notGrabbed.push(season);
        }
      } catch (e) {
        failed.push(season);
        logger.warn('Could not replace a season', {
          label: LABEL,
          mediaId: req.media.id,
          season,
          errorMessage: message(e),
        });
      }
    }
    const without = [...notGrabbed, ...failed];
    const looking = [...nothing, ...notGrabbed];
    const handedOn =
      looking.length > 0 &&
      (await this.handOn(
        {
          ...req,
          seasonNumber: looking.length === 1 ? looking[0] : undefined,
          seasons: looking,
        },
        'series',
        sonarr.serverId,
        sonarr.id,
        true
      ));
    const rest = [
      nothing.length
        ? `No other release was found for ${seasonNames(nothing)}, so nothing changes there.`
        : '',
      notGrabbed.length
        ? `What was found for ${seasonNames(notGrabbed)} could not be grabbed, so nothing changes there.`
        : '',
      handedOn
        ? `The admin agent looks further for ${seasonNames(looking)}${req.issueId ? ' and answers here' : ''}.`
        : '',
      failed.length
        ? `${seasonNames(failed).replace(/^s/, 'S')} could not be looked at right now. Ask again later.`
        : '',
    ].filter(Boolean);

    if (ask && plans.length) {
      const run = await agent.awaitApproval({
        title,
        name,
        changes: plans.map((plan) => seasonChange(plan, title)),
        reporter: req.user,
        issueId: req.issueId,
        ask: `Asked to replace all of ${seasonNames(seasons)}`,
      });
      if (!run) {
        return {
          outcome: {
            ok: false,
            message: `Replacing whole seasons needs an admin’s approval, and the admin agent that asks for it is not set up. An admin can ask for ${seasonNames(seasons)} to be replaced themselves.`,
          },
          without: seasons,
        };
      }
      return {
        outcome: {
          ok: true,
          message: [
            `Found other releases for ${seasonNames(plans.map((p) => p.seasonNumber))}. ${WAITS(req)}`,
            ...rest,
          ].join(' '),
        },
        without,
      };
    }
    if (!replaced.length) {
      return {
        outcome: {
          ok: false,
          message: rest.join(' ') || 'There was nothing to replace.',
          searched: nothing.length > 0,
        },
        without,
      };
    }
    if (req.issueId) {
      await this.followSeasons(req, title, name, episodeIds, {
        seasons: replaced.map((r) => r.season),
      });
    }
    return {
      outcome: {
        ok: true,
        message: [
          `Replacing ${seasonNames(replaced.map((r) => r.season))} of ${name}:`,
          replaced.map((r) => `- Season ${r.season}: ${r.brief}.`).join('\n'),
          [
            'The old files of what was grabbed are removed, so the new ones can import.',
            ...rest,
            ...(req.issueId
              ? ['You will be told here when they are back.']
              : []),
          ].join(' '),
        ].join('\n\n'),
      },
      without,
    };
  }

  /** Has the reporter told when replaced seasons are back. Never throws. */
  private async followSeasons(
    req: FixRequest,
    title: { kind: 'series'; serverId: number; arrId: number },
    name: string,
    episodeIds: number[],
    { seasons }: { seasons: number[] }
  ): Promise<void> {
    await agent
      .follow({
        title,
        name,
        reporter: req.user,
        issueId: req.issueId,
        seasons,
        episodeIds,
      })
      .catch((e) =>
        logger.warn('Could not follow a replaced season', {
          label: LABEL,
          mediaId: req.media.id,
          errorMessage: message(e),
        })
      );
  }

  private async seasonWork(
    req: FixRequest,
    sonarr: NonNullable<ReturnType<typeof sonarrFor>>,
    season: number
  ): Promise<Outcome> {
    const plan = await planSeason(sonarr.api, sonarr.id, season);
    if ('nothing' in plan) {
      if (plan.noFiles) {
        // No files: search for the monitored ones instead.
        const wanted = plan.noFiles.filter((ep) => ep.monitored);
        if (wanted.length) {
          await sonarr.api.searchEpisodes(wanted.map((ep) => ep.id));
          return {
            ok: true,
            message: `Season ${season} has no files yet, so Sonarr was asked to search for it.`,
          };
        }
        return { ok: false, message: plan.nothing };
      }
      const handedOn = await this.handOn(
        req,
        'series',
        sonarr.serverId,
        sonarr.id,
        true
      );
      return {
        ok: false,
        message: `${plan.nothing}${
          handedOn
            ? req.issueId
              ? ' The admin agent looks further, and answers here.'
              : ' The admin agent looks further.'
            : ''
        }`,
        searched: true,
      };
    }
    const title = {
      kind: 'series' as const,
      serverId: sonarr.serverId,
      arrId: sonarr.id,
    };
    if (!isAdmin(req.user) || req.unconfirmed) {
      // Queued for approval in the admin agent.
      const run = await agent.awaitApproval({
        title,
        name: plan.name,
        changes: [seasonChange(plan, title)],
        reporter: req.user,
        issueId: req.issueId,
        seasonNumber: season,
        ask: `Asked to replace all of season ${season}`,
      });
      if (!run) {
        return {
          ok: false,
          message: `Replacing a whole season needs an admin’s approval, and the admin agent that asks for it is not set up. An admin can replace season ${season} themselves.`,
        };
      }
      return {
        ok: true,
        message: `Found ${
          plan.pack
            ? `the season pack ${grabbedFrom(plan.pack)}`
            : `${plan.singles.length === 1 ? 'a release' : `${plan.singles.length} releases`} to replace season ${season} with`
        }. ${WAITS(req)}`,
      };
    }
    const outcome = await carryOutSeason(sonarr.api, plan);
    if (outcome.ok && req.issueId) {
      await this.followSeasons(req, title, plan.name, outcome.episodeIds, {
        seasons: [season],
      });
    }
    return {
      ok: outcome.ok,
      message:
        outcome.ok && req.issueId
          ? `${outcome.message} You will be told here when it is back.`
          : outcome.message,
    };
  }

  /**
   * Checks each file in the season against its source release and length.
   * Files that are right but numbered wrong (their release is another
   * episode) are re-numbered in place first, downloading and removing
   * nothing; then the reported episode and any others that look wrong are
   * replaced. Unconfirmed (an AI reading of an issue), only what the checks
   * find wrong is changed.
   */
  private async wrongEpisode(req: FixRequest): Promise<Outcome> {
    if (req.media.mediaType === MediaType.MOVIE) {
      return this.replaceMovie(req);
    }
    if (req.seasonNumber === undefined) {
      return {
        ok: false,
        message:
          'Say which season (or episode) is mixed up and it will be checked.',
      };
    }
    const sonarr = sonarrFor(req.media);
    if (!sonarr) return NOT_ON_SERVER;
    const all = await sonarr.api.episodes(sonarr.id);
    const season = all
      .filter((ep) => ep.seasonNumber === req.seasonNumber && ep.hasFile)
      .slice(0, MAX_CHECKED);
    const byAbsolute = new Map(
      all
        .filter((ep) => ep.absoluteEpisodeNumber !== undefined)
        .map((ep) => [ep.absoluteEpisodeNumber!, ep])
    );
    const shared = (ep: ArrEpisode) =>
      all.some(
        (other) =>
          other.id !== ep.id && other.episodeFileId === ep.episodeFileId
      );

    const findings: Finding[] = [];
    for (const episode of season) {
      const [file, history] = await Promise.all([
        sonarr.api.episodeFile(episode.episodeFileId),
        sonarr.api.history(episode.id),
      ]);
      const origin = originOf(file, history);
      let mappedTo: ArrEpisode[] = [];
      if (origin) {
        // "S05E17 (202)" means the bracketed absolute number; otherwise
        // Sonarr parses it with its scene mappings.
        const bracketed = origin.match(BRACKETED_ABSOLUTE)?.[1];
        const absolute = bracketed
          ? byAbsolute.get(Number(bracketed))
          : undefined;
        if (absolute) {
          mappedTo = [absolute];
        } else {
          const parsed = await sonarr.api.parse(origin).catch(() => undefined);
          if (parsed?.series?.id === sonarr.id) {
            mappedTo = (parsed.episodes ?? [])
              .map((p) => all.find((ep) => ep.id === p.id))
              .filter((ep): ep is ArrEpisode => !!ep);
          }
        }
      }
      if (mappedTo.length && !mappedTo.some((ep) => ep.id === episode.id)) {
        const to = mappedTo[0];
        findings.push({
          episode,
          why: `came from “${origin}”, which is ${label(to.seasonNumber, to.episodeNumber)}`,
          // One episode's file, named for one other episode: re-numbered.
          to: mappedTo.length === 1 && !shared(episode) ? to : undefined,
          relativePath: file?.relativePath,
        });
        continue;
      }
      // Multi-episode files are long by design.
      const minutes = minutesOf(file?.mediaInfo?.runTime);
      if (
        mappedTo.length <= 1 &&
        !shared(episode) &&
        wrongLength(episode.runtime, minutes)
      ) {
        findings.push({
          episode,
          why: `runs ${Math.round(minutes!)} minutes where the episode is ${episode.runtime}`,
        });
      }
    }

    const moves: Move[] = findings
      .filter((f): f is Finding & { to: ArrEpisode } => !!f.to)
      .map((f) => ({
        from: f.episode,
        to: f.to,
        fileId: f.episode.episodeFileId,
        relativePath: f.relativePath,
      }));
    // Into another season only for an admin's confirmed report.
    const acrossSeasons =
      !isAdmin(req.user) || req.unconfirmed
        ? moves.filter((m) => m.to.seasonNumber !== req.seasonNumber)
        : [];
    const plan = planMoves(
      moves.filter((m) => !acrossSeasons.includes(m)),
      all
    );
    const parts: string[] = [];
    if (acrossSeasons.length) {
      parts.push(
        leftAlone(
          acrossSeasons,
          `${acrossSeasons.length === 1 ? 'its file came' : 'their files came'} from a release of another season, and only an admin can have files moved between seasons.`
        )
      );
    }
    let moved = false;
    if (plan.ready.length) {
      const remap = await this.renumber(req, sonarr, plan.ready);
      moved = remap.ok;
      parts.push(remap.message);
      if (remap.stopped) {
        return { ok: moved, message: [...parts, ...plan.left].join('\n') };
      }
    }
    parts.push(...plan.left);

    // Episodes being re-numbered, or left for it, are not replaced.
    const inMoves = new Set(moves.flatMap((m) => [m.from.id, m.to.id]));
    const wrong = findings.filter((f) => !f.to && !inMoves.has(f.episode.id));
    const reported = season.find(
      (ep) =>
        ep.episodeNumber === req.episodeNumber &&
        !inMoves.has(ep.id) &&
        (!req.unconfirmed || wrong.some((f) => f.episode.id === ep.id))
    );
    const toReplace = [
      ...(reported ? [reported] : []),
      ...wrong.map((f) => f.episode).filter((ep) => ep.id !== reported?.id),
    ].slice(0, MAX_REPLACED);
    if (!toReplace.length) {
      if (moves.length) {
        return { ok: moved, message: parts.join('\n') };
      }
      return {
        ok: false,
        message: req.unconfirmed
          ? `Every file in season ${req.seasonNumber} matches its episode by name and length, so nothing was changed. An admin can look at it if it is still wrong.`
          : `Every file in season ${req.seasonNumber} matches its episode by name and length. Say which episode is wrong and it will be replaced.`,
      };
    }
    const lines = wrong
      .slice(0, 12)
      .map(
        (f) =>
          `${label(f.episode.seasonNumber, f.episode.episodeNumber)} ${f.why}`
      );
    const done: Outcome[] = [];
    for (const episode of toReplace) {
      done.push(
        await this.replaceEpisode(sonarr.api, episode, all, req.user).catch(
          (e): Outcome => ({
            ok: false,
            message:
              e instanceof Shown
                ? e.message
                : `${label(episode.seasonNumber, episode.episodeNumber)} could not be replaced right now.`,
          })
        )
      );
    }
    return {
      ok: moved || done.some((d) => d.ok),
      message: [
        ...parts,
        wrong.length
          ? `Checked season ${req.seasonNumber}; ${wrong.length} file${wrong.length === 1 ? '' : 's'} looked wrong:\n${lines.join('\n')}`
          : `Checked season ${req.seasonNumber}; only the reported episode looked wrong.`,
        ...done.map((d) => d.message),
      ].join('\n'),
    };
  }

  /**
   * Re-numbers files in place, each chain from its empty end, verifying
   * each move. Stops at the first failure. Held a day per season.
   */
  private async renumber(
    req: FixRequest,
    sonarr: NonNullable<ReturnType<typeof sonarrFor>>,
    chains: Move[][]
  ): Promise<Outcome & { stopped?: boolean }> {
    const season = req.seasonNumber;
    let stopped = false;
    const outcome = await this.holding(
      `renumber:season:${req.media.id}:${season}`,
      DAY,
      `Season ${season} was already re-numbered in the last day, so it was not re-numbered again. An admin can look at it in Sonarr.`,
      async () => {
        const api = BackfillSonarr.forServer(sonarr.server);
        const ordered = chains.flat();
        const changed: string[] = [];
        let notRenamed = 0;
        for (const [i, move] of ordered.entries()) {
          try {
            const result = await moveEpisodeFile(
              api,
              sonarr.id,
              move.from.id,
              move.to.id,
              { episodeFileId: move.fileId, relativePath: move.relativePath }
            );
            changed.push(`${nameOf(move.from)} is now ${nameOf(move.to)}`);
            if (!result.renamed) notRenamed++;
          } catch (e) {
            stopped = true;
            logger.warn('Could not re-number an episode file', {
              label: LABEL,
              mediaId: req.media.id,
              errorMessage: message(e),
            });
            const why =
              e instanceof RelinkError
                ? e.message
                : 'Sonarr could not be asked to move it.';
            const left = ordered.slice(i).map((m) => nameOf(m.from));
            return {
              ok: changed.length > 0,
              message: `${
                changed.length
                  ? `${renumbered(changed, season)} `
                  : `Nothing in season ${season} was re-numbered. `
              }Moving ${nameOf(move.from)} to ${nameOf(move.to)} failed: ${why} Stopped there, so ${listOf(left)} ${left.length === 1 ? 'keeps its' : 'keep their'} old number${left.length === 1 ? '' : 's'}, and nothing else was changed.`,
            };
          }
        }
        const emptied = chains.map((chain) => chain[chain.length - 1].from);
        return {
          ok: true,
          message: `${renumbered(changed, season)} ${listOf(emptied.map(nameOf))} ${emptied.length === 1 ? 'has' : 'have'} no file now.${
            notRenamed
              ? ` Sonarr could not rename ${notRenamed === 1 ? 'one of them' : `${notRenamed} of them`}, so ${notRenamed === 1 ? 'its' : 'their'} file name${notRenamed === 1 ? ' is' : 's are'} unchanged.`
              : ''
          }`,
        };
      }
    );
    return { ...outcome, stopped };
  }

  /**
   * Tries to fix a new issue and comments the outcome on it. `actor` is the
   * user who filed it (their switch, permissions and limits apply), or by
   * default its creator; `asked` is AI Search's reading. Runs in the
   * background; never throws.
   */
  public fromIssue(
    issueId: number,
    options: IssueFixOptions = {}
  ): Promise<FixResult | undefined> {
    const work = this.fixIssue(issueId, options);
    this.pending.add(work);
    void work.finally(() => this.pending.delete(work));
    return work;
  }

  /** Resolves when background fixes, and keeping their limits, finish. */
  public async idle(): Promise<void> {
    await Promise.all([...this.pending]);
    await this.writes;
  }

  /**
   * Acts on a reply to an issue, and comments the outcome like the first
   * time. Only when it asks for something ("replace them all", "S02E05 too")
   * or answers what this asked; anything else is conversation and is left
   * alone. An admin's yes approves what waits on them. `actor` wrote it:
   * their switch, permissions and limits apply. Runs in the background;
   * never throws.
   */
  public fromReply(
    issueId: number,
    commentId: number,
    actor: User
  ): Promise<FixResult | undefined> {
    const work = this.fixReply(issueId, commentId, actor);
    this.pending.add(work);
    void work.finally(() => this.pending.delete(work));
    return work;
  }

  /** Writes on an issue, as the owner. */
  private async writeOn(issue: Issue, text: string): Promise<void> {
    await getRepository(IssueComment).save(
      new IssueComment({
        issue,
        user: (await owner()) ?? issue.createdBy,
        message: `${AUTO}${text}`,
      })
    );
  }

  /** Issues being worked on, so a reply meanwhile doesn't start it twice. */
  private working = new Set<number>();

  /** Runs a fix for an issue and comments the outcome on it. */
  private async runOn(
    issue: Issue,
    req: Omit<FixRequest, 'media' | 'issueId' | 'progress'>
  ): Promise<FixResult> {
    this.working.add(issue.id);
    try {
      const result = await this.run({
        ...req,
        media: issue.media,
        issueId: issue.id,
        progress: (text) => this.writeOn(issue, text),
      });
      if (!result.skipped) await this.writeOn(issue, result.message);
      return result;
    } finally {
      this.working.delete(issue.id);
    }
  }

  private async fixIssue(
    issueId: number,
    options: IssueFixOptions
  ): Promise<FixResult | undefined> {
    try {
      const issue = await getRepository(Issue).findOne({
        where: { id: issueId },
        relations: { media: true, createdBy: true, comments: true },
      });
      if (!issue) return undefined;
      const actor = options.actor ?? issue.createdBy;
      if (!this.enabledFor(actor)) return undefined;
      const text = [...(issue.comments ?? [])]
        .sort((a, b) => a.id - b.id)
        .map((c) => c.message)
        .join('\n');
      const tv = issue.media.mediaType === MediaType.TV;
      let asked:
        | Pick<
            FixRequest,
            | 'kind'
            | 'seasons'
            | 'language'
            | 'replace'
            | 'all'
            | 'redo'
            | 'unconfirmed'
          >
        | undefined = options.asked ?? classify(text, issue.issueType);
      if (!asked) {
        // Rules unclear: ask the model. Nobody confirmed its reading, so
        // broken files are left to an admin, and whole seasons wait for one.
        // A wrong episode of a series goes ahead: the season is checked
        // first, and only what is found wrong is re-numbered or replaced.
        const read = await askAboutReport(text, { user: actor, episode: tv });
        if (!read) return undefined;
        const checked =
          read.kind === 'wrongEpisode' || read.kind === 'replaceSeason';
        if (REPLACES_FILES.includes(read.kind) && !(checked && tv)) {
          await this.writeOn(
            issue,
            `this reads as ${KIND_SAID[read.kind]}. That replaces files, so it is left for an admin.`
          );
          return undefined;
        }
        asked = { ...allInTheirWords(read, text), unconfirmed: true };
      }
      // Filed on All Seasons or All Episodes but the text names one: use it
      // and set it on the issue. An episode with no season is asked about.
      let seasonNumber = issue.problemSeason || undefined;
      let episodeNumber = issue.problemEpisode || undefined;
      // Only what they complain of, not a season they call fine.
      const { words, mixed } = complaintIn(text);
      const named = tv && !options.asked ? seasonsReported(words) : [];
      const several = named.length > 1 || named[0] === 0 ? named : [];
      if (tv && !asked.seasons && !several.length && !episodeNumber) {
        const said = seasonEpisodeIn(words);
        const episode =
          asked.kind !== 'replaceSeason' && !options.asked && !asked.all
            ? said.episode || undefined
            : undefined;
        if (seasonNumber === undefined) {
          seasonNumber = said.season || undefined;
          episodeNumber = seasonNumber ? said.episode || undefined : episode;
        } else if (said.season === undefined || said.season === seasonNumber) {
          episodeNumber = episode;
        }
        if (seasonNumber && (seasonNumber !== issue.problemSeason || episode)) {
          await getRepository(Issue).update(issue.id, {
            problemSeason: seasonNumber,
            problemEpisode: episodeNumber ?? 0,
          });
        }
      }
      // An episode the issue names is never widened to all of a season or
      // series: all of it then means only that episode's subtitles.
      if (
        issue.problemEpisode &&
        seasonNumber === undefined &&
        (asked.all || asked.redo)
      ) {
        asked = { ...asked, all: undefined, redo: undefined };
      }
      // A bad picture or sound on a whole season, or all of them: every file
      // of it is replaced, unless the words are about only some.
      if (
        tv &&
        !options.asked &&
        asked.kind === 'broken' &&
        episodeNumber === undefined &&
        (asksForEveryEpisode(text) ||
          several.length > 0 ||
          (issue.issueType !== IssueType.OTHER && !namesOnlySome(words)))
      ) {
        asked = { ...asked, kind: 'replaceSeason' };
      }
      if (tv && !options.asked && asked.kind === 'replaceSeason') {
        // "All except season 2", "the first one works, the others don't":
        // asked about, as which to replace isn't plain.
        if (
          leavesOut(text) ||
          (mixed && !named.length && !issue.problemSeason)
        ) {
          await this.writeOn(issue, ASK_WHICH);
          return undefined;
        }
        // Some of it called fine, or other seasons named than it was filed
        // on: what it covers is a guess, so an admin sees it first.
        if (
          mixed ||
          (issue.problemSeason > 0 &&
            named.some((season) => season !== issue.problemSeason))
        ) {
          asked = { ...asked, unconfirmed: true };
        }
      }
      if (
        tv &&
        asked.kind === 'replaceSeason' &&
        !asked.seasons &&
        (several.length || seasonNumber === undefined)
      ) {
        asked = { ...asked, seasons: several.length ? several : 'all' };
      }
      return await this.runOn(issue, {
        ...asked,
        seasonNumber,
        episodeNumber,
        user: actor,
      });
    } catch (e) {
      logger.error('Could not act on a reported issue', {
        label: LABEL,
        issueId,
        errorMessage: message(e),
      });
      return undefined;
    }
  }

  private async fixReply(
    issueId: number,
    commentId: number,
    actor: User
  ): Promise<FixResult | undefined> {
    try {
      if (!this.enabledFor(actor)) return undefined;
      const issue = await getRepository(Issue).findOne({
        where: { id: issueId },
        relations: { media: true, createdBy: true, comments: true },
      });
      if (!issue || issue.status !== IssueStatus.OPEN) return undefined;
      const comments = [...(issue.comments ?? [])].sort((a, b) => a.id - b.id);
      const text = comments.find((c) => c.id === commentId)?.message;
      if (!text) return undefined;
      const before = comments.filter((c) => c.id < commentId);
      // Written by the owner's account: anyone can type the words.
      const by = (await owner())?.id ?? issue.createdBy?.id;
      const automatic = (c: IssueComment) =>
        c.user?.id === by &&
        (c.message.startsWith(AUTO) || c.message.startsWith(AGENT));
      const last = before.filter(automatic).pop();
      const reading = readReply(text, issue, {
        report: before[0]?.message ?? '',
        question:
          last && last.message.startsWith(AUTO) && QUESTION.test(last.message)
            ? last.message
            : undefined,
        own: actor.id === issue.createdBy?.id,
      });
      if (reading === 'unclear') {
        await this.writeOn(issue, ASK_WHICH);
        return undefined;
      }
      // A yes after someone else wrote is as likely to be meant for them.
      const yes =
        saysYes(text) &&
        !!last &&
        !before.some((c) => c.id > last.id && c.user?.id !== actor.id);

      // A replacement waits for approval already: an admin's yes, or their
      // ask for the same, is that approval.
      const replacing =
        reading?.kind === 'replaceSeason' || reading?.kind === 'broken';
      const waiting =
        isAdmin(actor) && (reading ? replacing : yes)
          ? await agent.waitingOn(issue.id)
          : undefined;
      if (waiting) {
        const named = reading?.seasons ?? reading?.seasonNumber;
        const otherwise =
          reading?.kind === 'broken' ||
          // Every season, where it was reported about fewer.
          (reading?.everySeason &&
            (issue.problemSeason > 0 ||
              seasonsReported(before[0]?.message ?? '').length > 0)) ||
          (reading?.namesSeason && String(named) !== String(waiting.seasons));
        if (!otherwise && !waiting.expired) {
          try {
            await agent.approve(waiting.runId, waiting.proposalId, actor);
            await this.writeOn(
              issue,
              'approved. The new files are being grabbed now; what comes of it is written here.'
            );
          } catch (e) {
            await this.writeOn(
              issue,
              `that could not be approved: ${message(e)}`
            );
          }
          return undefined;
        }
        if (!reading) {
          await this.writeOn(
            issue,
            'what was waiting is over a week old, so it can no longer be approved. Reply “replace them all” to have it looked for again.'
          );
          return undefined;
        }
        // Asked for otherwise now, or too old to approve: the new ask takes
        // its place, never both.
        await agent.decline(waiting.runId, waiting.proposalId, actor);
      }
      if (!reading) return undefined;
      if (this.working.has(issue.id)) {
        await this.writeOn(
          issue,
          'still working on this report. What comes of it is written here; reply again then if something is left.'
        );
        return undefined;
      }
      const { namesSeason: _names, everySeason: _every, ...asked } = reading;
      void [_names, _every];
      return await this.runOn(issue, { ...asked, user: actor });
    } catch (e) {
      logger.error('Could not act on a reply to an issue', {
        label: LABEL,
        issueId,
        errorMessage: message(e),
      });
      return undefined;
    }
  }
}

export { pickReplacement };

const autofix = new AutoFix();
export default autofix;
