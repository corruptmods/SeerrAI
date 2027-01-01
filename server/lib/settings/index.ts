import type { PersonalApiKeyAccess } from '@server/constants/apiKeys';
import type {
  AiEffort,
  AiFeature,
  ThinkingRoom,
} from '@server/constants/features';
import { DEFAULT_IMAGE_CACHE_MAX_MB } from '@server/constants/images';
import type { OidcClaimRule } from '@server/constants/oidc';
import { oidcApplicationUrl, requiredClaimsFrom } from '@server/constants/oidc';
import type { PushoverPriority } from '@server/constants/pushover';
import type { ProfileFolder } from '@server/constants/requestDefaults';
import type { MediaServerKind } from '@server/constants/server';
import {
  MEDIA_SERVER_KINDS,
  MediaServerType,
  kindOfType,
} from '@server/constants/server';
import type { ThemeDefaults } from '@server/constants/theme';
import {
  SERVER_THEME_DEFAULTS,
  cleanThemeDefaults,
} from '@server/constants/theme';
import { cssVersion } from '@server/lib/customCss';
import webpush from '@server/lib/notifications/pushService';
import { Permission } from '@server/lib/permissions';
import type { QualitySettings } from '@server/lib/quality/types';
import {
  ADJUSTMENT_DEFAULTS,
  QUALITY_DEFAULTS,
} from '@server/lib/quality/types';
import type { RemovedTitleRequests } from '@server/lib/removedTitles';
import type { SeasonCalendar, SeasonsSettings } from '@server/lib/seasons';
import { seasonCalendar, seasonSettings } from '@server/lib/seasons';
import {
  noteSecretsStatus,
  openSecret,
  sealSecret,
  secretKeys,
  secretsStatus,
} from '@server/lib/secrets';
import {
  runMigrations,
  writeSettingsFile,
} from '@server/lib/settings/migrator';
import type { SecretSlot } from '@server/lib/settings/secretFields';
import { secretSlots, settingsAad } from '@server/lib/settings/secretFields';
import type { AvailableLocale } from '@server/types/languages';
import { randomBytes, randomUUID } from 'crypto';
import fs from 'fs/promises';
import { mergeWith } from 'lodash';
import path from 'path';

// Replace arrays wholesale so shorter incoming arrays leave no stale entries.
const mergeSettings = <T>(current: T, incoming: Partial<T>): T =>
  mergeWith({}, current, incoming, (_objValue, srcValue) =>
    Array.isArray(srcValue) ? srcValue : undefined
  ) as T;

export interface Library {
  id: string;
  name: string;
  enabled: boolean;
  /** 'mixed' only on Silo: a library holding both films and series. */
  type: 'show' | 'movie' | 'mixed';
  lastScan?: number;
}

/**
 * A music library ('artist' on Plex, 'music' on Jellyfin/Emby). A separate
 * type so film/series code can't be handed one.
 */
export interface MusicLibrary extends Omit<Library, 'type'> {
  type: 'artist' | 'music';
}

export interface Region {
  iso_3166_1: string;
  english_name: string;
  name?: string;
}

export interface Language {
  iso_639_1: string;
  english_name: string;
  name: string;
}

export interface PlexSettings {
  name: string;
  machineId?: string;
  ip: string;
  port: number;
  useSsl?: boolean;
  libraries: Library[];
  /** Kept apart from `libraries` so film/series scans and history skip them. */
  musicLibraries: MusicLibrary[];
  webAppUrl?: string;
  /** Seerr is connected to this server (see lib/mediaServers). */
  connected?: boolean;
  /** People may sign in with their account on this server. */
  signIn?: boolean;
}

/** A Jellyfin or an Emby server: both are set up the same way. */
export interface JellyfinSettings {
  name: string;
  ip: string;
  port: number;
  useSsl?: boolean;
  urlBase?: string;
  externalHostname?: string;
  jellyfinForgotPasswordUrl?: string;
  libraries: Library[];
  /** Kept apart from `libraries`, as on Plex. */
  musicLibraries: MusicLibrary[];
  serverId: string;
  apiKey: string;
  /** Seerr is connected to this server (see lib/mediaServers). */
  connected?: boolean;
  /** People may sign in with their account on this server. */
  signIn?: boolean;
  /** Account Seerr reads libraries as; defaults to user 1's linked account. */
  adminUserId?: string;
}

/** API key scopes Seerr AI can use on Silo beyond the two it needs. */
export type SiloOptionalScope = 'admin:users' | 'admin:catalog:paths';

/** A Silo server, reached with an administrator's API key. */
export interface SiloSettings {
  name: string;
  ip: string;
  port: number;
  useSsl?: boolean;
  urlBase?: string;
  externalHostname?: string;
  forgotPasswordUrl?: string;
  libraries: Library[];
  /** Always empty: Silo has no music libraries. Kept for the shared shape. */
  musicLibraries: MusicLibrary[];
  /** Silo's stable deployment id (GET /system/identity). */
  serverId: string;
  apiKey: string;
  /** Seerr is connected to this server (see lib/mediaServers). */
  connected?: boolean;
  /** People may sign in with their account on this server. */
  signIn?: boolean;
  /** Silo's build, as it last reported it. */
  serverVersion?: string;
  /** Digest of the API contract Silo last reported; logged when it changes. */
  contractDigest?: string;
  /**
   * Silo's id for a key Seerr AI made by signing in, kept after removal so
   * the next sign-in can delete it (a key can't delete itself).
   */
  keyId?: string;
  /** Optional scopes the key was found to hold at connect. */
  optionalScopes?: SiloOptionalScope[];
  /**
   * Seerr AI's copy of Silo's play history holds every play that ended
   * before this (ISO time), less an overlap: moved on only when a read
   * finishes. Unset or empty: the next read copies everything.
   */
  historyCopiedTo?: string;
  /**
   * Set, in the same save as a different Silo's connection, until
   * everything of the old Silo is forgotten (lib/siloConnect's
   * finishSiloReset): meanwhile nobody signs in or links through Silo and
   * nothing is read from it, as old links would name the new Silo's
   * accounts. Finished at startup if Seerr AI stopped part-way.
   */
  resetPending?: SiloResetPending | null;
}

/** Who connected a different Silo, kept linked through its reset. */
export interface SiloResetPending {
  /** The Seerr AI user who connected it. */
  userId?: number;
  /** The new Silo's account they signed in as, linked to them. */
  accountId?: string;
  accountUsername?: string;
  /**
   * The users' part is done (links removed, the connecting admin linked):
   * trying the reset again doesn't redo it.
   */
  usersCleared?: boolean;
}

/** An unconfigured Silo server. */
export const siloDefaults = (): SiloSettings => ({
  name: '',
  ip: '',
  port: 8090,
  useSsl: false,
  urlBase: '',
  externalHostname: '',
  forgotPasswordUrl: '',
  libraries: [],
  musicLibraries: [],
  serverId: '',
  apiKey: '',
  connected: false,
  signIn: true,
  serverVersion: '',
  contractDigest: '',
  keyId: '',
  optionalScopes: [],
});

/** Default music settings. */
export const musicDefaults = (): MusicSettings => ({
  musicbrainzUrl: MUSICBRAINZ_URL,
  contactEmail: '',
  listenBrainz: true,
  deezer: true,
  theAudioDbApiKey: '',
  maxAlbumsPerRequest: 100,
  songRequests: true,
  songsFromAlbums: true,
  directSongs: false,
  songQuota: { quotaLimit: 0, quotaDays: 7 },
  playlists: { overLimit: 'wait', approveOver: 25, importing: true },
  soulseek: { url: '', apiKey: '', downloadsPath: '' },
  search: {},
});

/** An unconfigured Jellyfin or Emby server. */
export const jellyfinDefaults = (): JellyfinSettings => ({
  name: '',
  ip: '',
  port: 8096,
  useSsl: false,
  urlBase: '',
  externalHostname: '',
  jellyfinForgotPasswordUrl: '',
  libraries: [],
  musicLibraries: [],
  serverId: '',
  apiKey: '',
  connected: false,
  signIn: true,
});

/**
 * Connected media servers, primary (main.mediaServerType) first; the primary
 * always counts as connected. Helpers live in lib/mediaServers.
 */
export const connectedKindsOf = (
  settings: Pick<AllSettings, 'main' | 'plex' | 'jellyfin' | 'emby'> &
    Partial<Pick<AllSettings, 'silo'>>
): MediaServerKind[] => {
  const primary = kindOfType(settings.main.mediaServerType);
  return [
    ...(primary ? [primary] : []),
    ...MEDIA_SERVER_KINDS.filter(
      (kind) => kind !== primary && !!settings[kind]?.connected
    ),
  ];
};

/** Usenet clients, then torrent clients. */
export const DOWNLOAD_CLIENT_TYPES = [
  'sabnzbd',
  'nzbget',
  'qbittorrent',
  'transmission',
  'deluge',
  'rtorrent',
] as const;
export type DownloadClientType = (typeof DOWNLOAD_CLIENT_TYPES)[number];

/**
 * A download client read directly for per-second progress (Radarr/Sonarr
 * poll once a minute). Read-only; matched by the download id the *arr records.
 */
export interface DownloadClientSettings {
  id: number;
  name: string;
  type: DownloadClientType;
  hostname: string;
  port: number;
  useSsl: boolean;
  urlBase: string;
  /** SABnzbd's API key. */
  apiKey: string;
  /**
   * Login (qBittorrent Web UI, Transmission RPC, NZBGet/rTorrent basic auth);
   * empty when the client allows this address. Deluge uses only a password.
   */
  username: string;
  password: string;
}

/**
 * Backfill: searches Prowlarr for titles the *arrs couldn't find, judges
 * packs by their files, and imports through Sonarr/Radarr once an admin
 * approves. Downloads use the clients above, under their own category.
 */
export type DownloadCheckMode = 'off' | 'report' | 'on';

/**
 * Where Backfill searches: Prowlarr under every name a title goes by, the
 * title's own Sonarr, Radarr or Lidarr by its ids, or both.
 */
export type BackfillSearchWith = 'prowlarr' | 'arrs' | 'both';

/** Which shows Catch New Episodes follows, unless a show says otherwise. */
export type CatchNewShows = 'requested' | 'all' | 'ticked';

export interface BackfillSettings {
  enabled: boolean;
  /** Where to search; installs from before it get one by migration 0019. */
  searchWith: BackfillSearchWith;
  prowlarr: {
    hostname: string;
    port: number;
    useSsl: boolean;
    urlBase: string;
    apiKey: string;
  };
  /** Ids from `downloadClients`; null leaves that protocol out. */
  torrentClientId: number | null;
  usenetClientId: number | null;
  category: string;
  /** Also handle movies Radarr can't find. */
  includeMovies: boolean;
  /** Also handle albums Lidarr can't find. */
  includeMusic: boolean;
  /** Hours after the *arr's last search before a title counts as stuck. */
  stuckAfterHours: number;
  /**
   * Hours a new episode is left to Sonarr after it airs before Backfill may
   * fetch it, even for a show just requested. 0 doesn't wait.
   */
  newReleaseWaitHours: number;
  /**
   * Search new requests as soon as the *arr finds nothing, not after Stuck
   * After.
   */
  searchAfterArr: boolean;
  /** Treat episodes below the profile cutoff as gaps. */
  includeCutoffUnmet: boolean;
  includeSpecials: boolean;
  /** Titles searched per scan, to spare indexers. */
  searchesPerScan: number;
  /** Days before re-searching a title with no results. */
  researchAfterDays: number;
  autoApprove: {
    enabled: boolean;
    minScore: number;
    maxSizeGb: number;
  };
  /** Concurrent series downloads per client. */
  maxActiveJobs: number;
  /** Concurrent movie downloads per client. */
  maxMovieJobs: number;
  /** Concurrent music downloads per client. */
  maxMusicJobs: number;
  /** New downloads wait while the title's disk has less free than this. */
  minFreeSpaceGb: number;
  /** Give up on a torrent stalled this long; offer the next pack. 0 never. */
  stallHours: number;
  /**
   * Abandon a torrent whose pace (two consecutive 2-hour windows) projects a
   * finish beyond this, and offer the next pack. 0 never.
   */
  slowHours: number;
  /**
   * Replace a failed or stalled download with the next good pack for the same
   * episodes (auto-approve's score and size) until none remain.
   */
  replaceFailed: boolean;
  /**
   * Days nightly maintenance keeps finished downloads and leftover packs. 0
   * forever.
   */
  historyDays: number;
  /**
   * Blocked release groups: skipped by Backfill and the agent, rejected in
   * Radarr/Sonarr via a custom format (lib/blockedGroups.ts). Changed only
   * through their own route, never by saving these settings.
   */
  blockedGroups: string[];
  /**
   * Download Check (lib/downloadCheck): inspects Radarr/Sonarr grabs before
   * download and on stuck imports. Independent of Backfill; own route only.
   */
  downloadCheck: {
    /** report: log what it would do; on: do it. */
    mode: DownloadCheckMode;
  };
  /**
   * How many downloads of one title may fail in a day before the next is
   * left for an admin.
   */
  failedPerDay: number;
  /**
   * Catch New Episodes (lib/backfill/catchNew): a newly aired episode is
   * searched through Sonarr soon after it airs, and handed to the admin
   * agent when Sonarr refuses what it finds or nothing has come in time.
   * Off by default. Each show can be turned on or off on its page.
   */
  catchNew: {
    enabled: boolean;
    /** Shows it applies to unless a show says otherwise. */
    shows: CatchNewShows;
    /** Hours after airing of Sonarr's first search. */
    firstCheckHours: number;
    /** Hours after airing of further searches while nothing is out. */
    recheckHours: number[];
    /** Hours after airing when the admin agent takes over anyway. */
    aiAfterHours: number;
  };
  /** Admin agent: AI that digs further when Backfill finds nothing, or on ask. */
  agent: {
    /** Auto-start for requested titles Backfill found nothing for. */
    autoRun: boolean;
    /** Max auto-started runs per day. */
    maxAutoRunsPerDay: number;
    /** Max downloads per day, auto or asked. */
    maxGrabsPerDay: number;
    /**
     * Replacements of one failed download (same episodes) that may fail in a
     * day before it stops looking.
     */
    failedReplacementsPerDay: number;
    /**
     * On its own, fill what came out over a year ago with releases below the
     * quality profile when nothing it takes exists (lib/agent/lower).
     */
    lowerQuality: boolean;
    /** Max tool calls per run. */
    maxSteps: number;
    /**
     * Auto-continuations after a turn's step budget, while progressing, before
     * waiting for a reply.
     */
    autoContinue: number;
    /** Max download size, GB. */
    maxSizeGb: number;
    /** Standing admin instructions. */
    instructions: string;
    /** Days to keep finished conversations; 0 forever. */
    keepDays: number;
  };
  /**
   * A title on a quality preset with no grab in `days` moves to the next
   * looser preset, and back once something is grabbed (lib/quality/stepDown).
   * Off by default.
   */
  stepDown: {
    enabled: boolean;
    days: number;
  };
  /**
   * The Internet Archive as a fallback source (lib/backfill/archive): when
   * nothing usable is found for a title, archive.org is searched and what
   * it has is offered for approval, never taken on its own. Off by default.
   */
  archiveOrg: {
    enabled: boolean;
    movies: boolean;
    series: boolean;
    music: boolean;
  };
}

export const BACKFILL_DEFAULTS: BackfillSettings = {
  enabled: false,
  // A new install has no Prowlarr yet.
  searchWith: 'arrs',
  prowlarr: {
    hostname: '',
    port: 9696,
    useSsl: false,
    urlBase: '',
    apiKey: '',
  },
  torrentClientId: null,
  usenetClientId: null,
  category: 'backfill',
  includeMovies: true,
  includeMusic: true,
  stuckAfterHours: 24,
  newReleaseWaitHours: 12,
  searchAfterArr: false,
  includeCutoffUnmet: false,
  includeSpecials: false,
  searchesPerScan: 5,
  researchAfterDays: 7,
  autoApprove: { enabled: false, minScore: 700, maxSizeGb: 25 },
  maxActiveJobs: 2,
  maxMovieJobs: 2,
  maxMusicJobs: 2,
  minFreeSpaceGb: 200,
  stallHours: 12,
  slowHours: 72,
  replaceFailed: true,
  failedPerDay: 6,
  historyDays: 90,
  blockedGroups: [],
  downloadCheck: { mode: 'off' },
  catchNew: {
    enabled: false,
    shows: 'requested',
    firstCheckHours: 1,
    recheckHours: [3, 6],
    aiAfterHours: 12,
  },
  agent: {
    autoRun: true,
    maxAutoRunsPerDay: 12,
    maxGrabsPerDay: 10,
    failedReplacementsPerDay: 3,
    lowerQuality: false,
    maxSteps: 30,
    autoContinue: 3,
    maxSizeGb: 40,
    instructions: '',
    keepDays: 30,
  },
  stepDown: { enabled: false, days: 30 },
  archiveOrg: { enabled: false, movies: true, series: true, music: true },
};

/**
 * Bazarr, for on-disk subtitles and subtitle search/download/delete/transcribe.
 * One instance: Bazarr itself follows one Radarr and one Sonarr.
 */
export interface BazarrSettings {
  hostname: string;
  port: number;
  useSsl: boolean;
  urlBase: string;
  apiKey: string;
}

/**
 * An OpenID Connect sign-in provider (Authentik, Authelia, Keycloak, Pocket ID,
 * Google…).
 */
export interface OidcProviderSettings {
  /** Derived from the name on creation and never changed: links refer to it. */
  id: string;
  /** Button text: "Sign in with {name}". */
  name: string;
  issuerUrl: string;
  clientId: string;
  /** Never sent back to a browser. */
  clientSecret: string;
  /** Button image; blank for none. */
  logoUrl: string;
  scopes: string;
  enabled: boolean;
  /** Create an account on first sign-in. Off by default. */
  newUserSignUp: boolean;
  /**
   * All rules must match the provider's claims. Empty allows anyone with an
   * account there.
   */
  requiredClaims: OidcClaimRule[];
}

export interface OidcSettings {
  providers: OidcProviderSettings[];
}

/**
 * A Maintainerr server: Seerr reads pending deletions to warn users and can
 * postpone one. Feature switches are per server.
 */
export interface MaintainerrSettings {
  id: number;
  name: string;
  hostname: string;
  port: number;
  useSsl: boolean;
  urlBase: string;
  /** For a proxy in front; Maintainerr itself needs none. */
  apiKey: string;
  /** "Deleting soon" badge on posters and title pages. */
  showBadges: boolean;
  /** Include its titles in the home "Deleting Soon" row. */
  showDeletingSoon: boolean;
  /** Keep button for any signed-in user, postponing deletion. */
  allowKeep: boolean;
  /** Days a Keep adds. 0 restarts the rule's whole grace period. */
  keepDays: number;
  /** Days ahead a deletion counts as "soon". */
  soonDays: number;
}

export interface TautulliSettings {
  hostname?: string;
  port?: number;
  useSsl?: boolean;
  urlBase?: string;
  apiKey?: string;
  externalUrl?: string;
}

/**
 * Trakt public lists, watchlists and watch history, via the admin's app
 * Client ID only; no Trakt sign-in.
 */
export interface TraktSettings {
  clientId?: string;
  /**
   * What people watched on Trakt counts as watched, and helps AI Search.
   * Off unless an admin turns it on.
   */
  watchHistory?: boolean;
}

export interface DVRSettings {
  id: number;
  name: string;
  hostname: string;
  port: number;
  apiKey: string;
  useSsl: boolean;
  baseUrl?: string;
  activeProfileId: number;
  activeProfileName: string;
  activeDirectory: string;
  tags: number[];
  is4k: boolean;
  isDefault: boolean;
  externalUrl?: string;
  syncEnabled: boolean;
  preventSearch: boolean;
  tagRequests: boolean;
  overrideRule: number[];
}

export interface RadarrSettings extends DVRSettings {
  minimumAvailability: string;
  /** Root folders some quality profiles always go to, unless a request manager picks another. */
  profileFolders?: ProfileFolder[];
  /** Anime movie destination, when set (lib/radarrRouting). */
  activeAnimeProfileId?: number;
  activeAnimeProfileName?: string;
  activeAnimeDirectory?: string;
  animeTags?: number[];
}

/**
 * A Lidarr server. is4k is always false. The metadata profile picks which
 * release kinds (albums, EPs, live) Lidarr lists for an added artist.
 */
export interface LidarrSettings extends DVRSettings {
  activeMetadataProfileId: number;
  activeMetadataProfileName: string;
}

/**
 * Settings → Appearance. The default applies to the sign-in page and users
 * without their own look.
 */
export interface AppearanceSettings {
  default: ThemeDefaults;
  /**
   * Seasonal themes and dates. Unset until saved; Halloween, Holidays and New
   * Year run by default.
   */
  seasons?: SeasonsSettings;
  /**
   * Server CSS for all pages, sign-in included; may @import
   * (server/constants/customCss.ts). '' for none.
   */
  serverCss?: string;
  /** Whether users may add personal CSS. */
  personalCss?: boolean;
}

/** Music metadata sources and request limits. */
export interface MusicSettings {
  /**
   * MusicBrainz or a mirror. The public one allows 1 request/s; mirrors are
   * unlimited.
   */
  musicbrainzUrl: string;
  /**
   * Appended to the MusicBrainz user agent so MusicBrainz can contact this
   * server's admin rather than throttle every Seerr AI.
   */
  contactEmail: string;
  /** ListenBrainz new and popular releases for Discover. */
  listenBrainz: boolean;
  /**
   * Deezer, for playlist ISRCs (MusicBrainz matching) and albums MusicBrainz
   * lacks. On unless disabled.
   */
  deezer?: boolean;
  /** TheAudioDB key, for artist images Lidarr lacks. Never sent to clients. */
  theAudioDbApiKey: string;
  /** Max albums per request. */
  maxAlbumsPerRequest: number;
  /** Allow single-song requests. */
  songRequests: boolean;
  /**
   * Take a non-single song from its album: Backfill fetches the album, Lidarr
   * imports only the song.
   */
  songsFromAlbums: boolean;
  /**
   * Songs Lidarr has nowhere to put are downloaded from Soulseek and saved into
   * the music library by Seerr itself, which needs access to it.
   */
  directSongs?: boolean;
  /**
   * Per-user song limit per period. 0 counts each song against the music limit
   * instead.
   */
  songQuota: { quotaLimit: number; quotaDays: number };
  /** Song intake for linked playlists (Lists). */
  playlists: PlaylistImportSettings;
  /**
   * Soulseek via slskd, for album-sourced songs missing from indexers
   * (Settings → Services).
   */
  soulseek?: SoulseekSettings;
  /** Settings → Music search options. */
  search: MusicSearchSettings;
}

/** slskd connection; unused until all three are set. */
export interface SoulseekSettings {
  /** e.g. "http://192.168.1.5:5030"; blank for none. */
  url: string;
  /** API key with the ReadWrite role. Never sent to clients. */
  apiKey: string;
  /** slskd's finished-downloads folder, as Lidarr sees it. */
  downloadsPath: string;
}

export const soulseekOf = (
  music: Pick<MusicSettings, 'soulseek'>
): SoulseekSettings | undefined =>
  music.soulseek?.url && music.soulseek.apiKey && music.soulseek.downloadsPath
    ? music.soulseek
    : undefined;

/**
 * Playlist songs over the user's limit: `wait` for the limit to free up, or
 * past `approveOver` at once, `approve` (admin approval, not counted
 * against the limit).
 */
export interface PlaylistImportSettings {
  overLimit: 'wait' | 'approve';
  approveOver: number;
  /**
   * Off: nobody imports a Spotify or Apple Music playlist, and linked ones
   * aren't re-read. Songs already in are still matched and requested.
   */
  importing: boolean;
}

/**
 * Music search options. The search page's Music tab and the Music page search
 * always show while music is on for the user; music off (global or theirs)
 * wins.
 */
export interface MusicSearchSettings {
  /**
   * Show artists/albums in All search. Unset follows musicInAllSearch; an
   * explicit choice wins.
   */
  inAll?: boolean;
}

/**
 * Whether All search includes music: the admin's choice, else whether a default
 * Lidarr exists.
 */
export const musicInAllSearch = (
  search: MusicSearchSettings,
  lidarrReady: boolean
): boolean => search.inAll ?? lidarrReady;

export const MUSICBRAINZ_URL = 'https://musicbrainz.org';

/**
 * Anime handling (Settings → Services → Anime): 'auto' while an anime library
 * is set up or an override rule routes anime (animeAutoReasons), else always
 * on or always off.
 */
export type AnimeMode = 'auto' | 'on' | 'off';

export const ANIME_MODES: readonly AnimeMode[] = ['auto', 'on', 'off'];

/** The anime fields a Sonarr or Radarr server can have. */
type AnimeLibraryFields = Pick<
  DVRSettings,
  'activeDirectory' | 'activeProfileId' | 'tags'
> & {
  activeAnimeDirectory?: string;
  activeAnimeProfileId?: number;
  animeTags?: number[];
};

/** A Sonarr server's anime fields, with Sonarr v3's language profiles. */
type SonarrLibraryFields = AnimeLibraryFields & {
  activeLanguageProfileId?: number;
  activeAnimeLanguageProfileId?: number;
};

/**
 * What makes auto turn anime on: an anime root folder, quality profile,
 * language profile (Sonarr v3) or tags of a server's own, or an override rule
 * that names TMDB's anime keyword or sets the anime series type.
 */
export type AnimeOnReason =
  'folder' | 'profile' | 'languageProfile' | 'tags' | 'rule';

const sameTags = (a?: readonly number[], b?: readonly number[]): boolean =>
  [...new Set(a ?? [])].sort().join() === [...new Set(b ?? [])].sort().join();

/**
 * How some Sonarr or Radarr server has an anime library: an anime root folder,
 * quality profile or (Sonarr) language profile other than its standard one,
 * or anime tags other than its standard tags. Sonarr sends anime with its
 * anime tags even when they are empty, so any difference counts there; Radarr
 * falls back to its standard tags, so only anime tags of its own count.
 * Sonarr's anime series type doesn't count: it is 'anime' on every server
 * unless changed.
 */
export const animeLibraryReasons = (
  sonarr: readonly SonarrLibraryFields[],
  radarr: readonly AnimeLibraryFields[]
): AnimeOnReason[] => {
  const reasons = new Set<AnimeOnReason>();
  const check = (server: SonarrLibraryFields, isSonarr: boolean) => {
    if (
      server.activeAnimeDirectory &&
      server.activeAnimeDirectory !== server.activeDirectory
    ) {
      reasons.add('folder');
    }
    if (
      server.activeAnimeProfileId &&
      server.activeAnimeProfileId !== server.activeProfileId
    ) {
      reasons.add('profile');
    }
    if (
      isSonarr &&
      server.activeAnimeLanguageProfileId &&
      server.activeAnimeLanguageProfileId !== server.activeLanguageProfileId
    ) {
      reasons.add('languageProfile');
    }
    if (
      (isSonarr || !!server.animeTags?.length) &&
      !sameTags(server.animeTags, server.tags)
    ) {
      reasons.add('tags');
    }
  };
  sonarr.forEach((server) => check(server, true));
  radarr.forEach((server) => check(server, false));
  return [...reasons];
};

/** Whether some Sonarr or Radarr server has an anime library. */
export const animeLibrarySetUp = (
  sonarr: readonly SonarrLibraryFields[],
  radarr: readonly AnimeLibraryFields[]
): boolean => animeLibraryReasons(sonarr, radarr).length > 0;

/*
 * Whether some override rule names TMDB's anime keyword or sets the anime
 * series type. Rules live in the database, so this is kept here, and
 * lib/animeRules refreshes it at startup and whenever a rule is written.
 */
let animeRuleSetUp = false;

export const animeRulesSetUp = (): boolean => animeRuleSetUp;

export const setAnimeRulesSetUp = (value: boolean): void => {
  animeRuleSetUp = value;
};

/**
 * Why auto has anime on: how the servers have an anime library, and 'rule'
 * when an override rule routes anime. Empty while auto has it off.
 */
export const animeAutoReasons = (
  sonarr: readonly SonarrLibraryFields[],
  radarr: readonly AnimeLibraryFields[],
  rules: boolean = animeRuleSetUp
): AnimeOnReason[] => [
  ...animeLibraryReasons(sonarr, radarr),
  ...(rules ? (['rule'] as const) : []),
];

/** Whether anime handling is on, from the mode, the servers and the rules. */
export const animeSwitchedOn = (
  mode: AnimeMode | undefined,
  sonarr: readonly SonarrLibraryFields[],
  radarr: readonly AnimeLibraryFields[],
  rules: boolean = animeRuleSetUp
): boolean =>
  mode === 'on' ||
  (mode !== 'off' && (rules || animeLibrarySetUp(sonarr, radarr)));

export interface SonarrSettings extends DVRSettings {
  seriesType: 'standard' | 'daily' | 'anime';
  /** Root folders some quality profiles always go to, unless a request manager picks another. */
  profileFolders?: ProfileFolder[];
  animeSeriesType: 'standard' | 'daily' | 'anime';
  activeAnimeProfileId?: number;
  activeAnimeProfileName?: string;
  activeAnimeDirectory?: string;
  activeAnimeLanguageProfileId?: number;
  activeLanguageProfileId?: number;
  animeTags?: number[];
  enableSeasonFolders: boolean;
  monitorNewItems: 'all' | 'none';
}

interface Quota {
  quotaLimit?: number;
  quotaDays?: number;
}

export enum MetadataProviderType {
  TMDB = 'tmdb',
  TVDB = 'tvdb',
}

export interface MetadataSettings {
  tv: MetadataProviderType;
  anime: MetadataProviderType;
}

/**
 * `anthropic` is Claude's API; `openai` is any OpenAI-compatible chat API
 * (OpenAI, or a service/local server such as Ollama or LM Studio at `baseUrl`).
 */
export type AiProvider = 'anthropic' | 'openai';

/** Whether AI features have a usable model. */
export const aiReady = (ai?: AiSettings): boolean =>
  !!ai?.enabled &&
  !!ai.model.trim() &&
  // OpenAI needs a key; a local server may not.
  (ai.provider === 'anthropic' || !ai.baseUrl.trim() ? !!ai.apiKey : true);

export interface AiSettings {
  enabled: boolean;
  provider: AiProvider;
  /** Never sent to the browser once saved. */
  apiKey: string;
  /** OpenAI-compatible only; empty means OpenAI. */
  baseUrl: string;
  /** Default for features without an override below. */
  model: string;
  /** Per-feature model overrides. */
  featureModels: Partial<Record<AiFeature, string>>;
  /** How hard models think by default; "lowest" if unset. */
  effort?: AiEffort;
  /** Per-feature effort overrides. */
  featureEfforts?: Partial<Record<AiFeature, AiEffort>>;
  /** Tokens for thinking, for every feature; null or absent is automatic. */
  thinkingRoom?: ThinkingRoom | null;
  /** Daily AI uses per user; 0 unlimited. Admins are exempt. */
  dailyLimit: number;
}

/** Estimated AI account balance; neither provider exposes it via API. */
export interface AiCreditSettings {
  /**
   * Admin key for the provider's usage report. Never sent to the browser; only
   * used with its provider.
   */
  adminKey: string;
  /** USD balance as last entered by an admin, and when. */
  balance: number | null;
  balanceAt: string | null;
  /** USD per million tokens by model, for estimates without an admin key. */
  prices: Record<string, { input: number; output: number }>;
  /** When the provider last reported no credit. */
  outOfCreditAt: string | null;
}

export interface ProxySettings {
  enabled: boolean;
  hostname: string;
  port: number;
  useSsl: boolean;
  user: string;
  password: string;
  bypassFilter: string;
  bypassLocalAddresses: boolean;
}

export interface MainSettings {
  apiKey: string;
  applicationTitle: string;
  applicationUrl: string;
  cacheImages: boolean;
  /**
   * Image cache size limit in MB before LRU eviction (lib/imageproxy). Unset
   * uses the default.
   */
  imageCacheMaxMb?: number;
  defaultPermissions: number;
  /**
   * Default watchlist auto-request for new accounts; existing accounts keep
   * theirs.
   */
  defaultWatchlistSyncMovies: boolean;
  defaultWatchlistSyncTv: boolean;
  defaultQuotas: {
    movie: Quota;
    tv: Quota;
    /** Albums. */
    music: Quota;
  };
  /**
   * Requests over someone's quota wait for an admin (never auto-approved)
   * instead of being refused. Off unless turned on.
   */
  overQuotaRequests: boolean;
  /** Globally disabled features (constants/features). */
  disabledFeatures: string[];
  /**
   * ISO 3166-1 countries whose anime counts only if Japanese (utils/isAnime).
   * Empty on new servers; migration 0011 sets US on older ones.
   */
  animeExcludedCountries: string[];
  /**
   * Anime handling (anime request choices, routing to anime folders, profiles
   * and tags, Anime Check). Old settings files load as 'auto'.
   */
  anime: AnimeMode;
  /** Whether Anime Check runs; it never runs while anime is off. */
  animeCheck: boolean;
  /** Create accounts for everyone the owner shares the Plex server with. */
  autoImportPlexUsers: boolean;
  /**
   * Delete the accounts of people the media server no longer has (no longer
   * shared on Plex, deleted from Jellyfin or Emby), hourly.
   */
  removeUsersWithoutAccess: boolean;
  /**
   * New requests for titles removed from the library before, from anyone but
   * admins and request managers: as usual, waiting for an admin, or refused.
   */
  removedTitleRequests?: RemovedTitleRequests;
  /** Removals before removedTitleRequests applies. */
  removedTitleTimes?: number;
  hideAvailable: boolean;
  hideBlocklisted: boolean;
  hideRequested: boolean;
  /**
   * Show people only what their media server libraries hold: Recently Added,
   * availability and play links (lib/libraryVisibility). Off by default.
   */
  limitToLibraries: boolean;
  localLogin: boolean;
  mediaServerLogin: boolean;
  newPlexLogin: boolean;
  /** Who may create personal API keys (lib/personalApiKeys). Off by default. */
  personalApiKeys: PersonalApiKeyAccess;
  /**
   * iCloud link to the admin's "Fix this show" shortcut, shown on the Siri
   * page.
   */
  siriShortcutUrl: string;
  discoverRegion: string;
  streamingRegion: string;
  originalLanguage: string;
  blocklistRegion: string;
  blocklistLanguage: string;
  blocklistedTags: string;
  blocklistedTagsLimit: number;
  mediaServerType: number;
  partialRequestsEnabled: boolean;
  enableSpecialEpisodes: boolean;
  locale: string;
  youtubeUrl: string;
  versionCheck: boolean;
  /**
   * Check for wrong matches minutes after a requested import (lib/matchWatch),
   * plus nightly.
   */
  matchCheckOnImport: boolean;
  /** Fix button on fixable wrong Plex matches. */
  matchFix?: boolean;
  /** Auto-fix them as found and nightly. */
  matchFixAuto?: boolean;
}

export interface DnsCacheSettings {
  enabled: boolean;
  forceMinTtl?: number;
  forceMaxTtl?: number;
}

export interface NetworkSettings {
  csrfProtection: boolean;
  forceIpv4First: boolean;
  trustProxy: boolean;
  /** With trustProxy, also trust Cloudflare's proxy. */
  trustCloudflare: boolean;
  /**
   * With trustProxy, also trust these addresses or ranges
   * (utils/trustedProxies).
   */
  trustedProxies: string[];
  proxy: ProxySettings;
  dnsCache: DnsCacheSettings;
  apiRequestTimeout: number;
  /** Web apps on these sites may call the API (lib/browserApps). */
  browserApps: BrowserAppsSettings;
}

export interface BrowserAppsSettings {
  enabled: boolean;
  /** Exact origins, such as https://watch.pluet.app. */
  origins: string[];
}

interface PublicSettings {
  initialized: boolean;
}

/** A connected media server, as exposed publicly. */
export interface PublicMediaServer {
  kind: MediaServerKind;
  name: string;
  primary: boolean;
  signIn: boolean;
}

/** An OIDC provider as the sign-in page sees it. */
export interface PublicOidcProvider {
  id: string;
  name: string;
  logoUrl: string;
}

interface FullPublicSettings extends PublicSettings {
  applicationTitle: string;
  applicationUrl: string;
  disabledFeatures: string[];
  animeExcludedCountries: string[];
  /** Whether anime handling is on (MainSettings.anime, resolved). */
  animeEnabled: boolean;
  hideAvailable: boolean;
  hideBlocklisted: boolean;
  hideRequested: boolean;
  localLogin: boolean;
  mediaServerLogin: boolean;
  /** Who may create personal API keys (profile API Keys tab). */
  personalApiKeys: PersonalApiKeyAccess;
  /** Browser apps may link (Settings → Network); their keys show there too. */
  browserApps: boolean;
  /** Connected media servers, primary first. */
  mediaServers: PublicMediaServer[];
  /** Enabled OIDC providers; empty until the Application URL is set. */
  oidcProviders: PublicOidcProvider[];
  movie4kEnabled: boolean;
  series4kEnabled: boolean;
  discoverRegion: string;
  streamingRegion: string;
  originalLanguage: string;
  mediaServerType: number;
  jellyfinExternalHost?: string;
  jellyfinForgotPasswordUrl?: string;
  jellyfinServerName?: string;
  embyExternalHost?: string;
  embyForgotPasswordUrl?: string;
  siloExternalHost?: string;
  siloForgotPasswordUrl?: string;
  partialRequestsEnabled: boolean;
  enableSpecialEpisodes: boolean;
  cacheImages: boolean;
  vapidPublic: string;
  enablePushRegistration: boolean;
  locale: string;
  emailEnabled: boolean;
  userEmailRequired: boolean;
  newPlexLogin: boolean;
  youtubeUrl: string;
  versionCheck: boolean;
  plexClientIdentifier: string;
  aiReady: boolean;
  /** Bazarr is configured, so title pages can show subtitles. */
  subtitlesReady: boolean;
  /** A Trakt Client ID is set. */
  traktReady: boolean;
  /** Trakt is ready and what people watched there is used. */
  traktHistory: boolean;
  /** A default Lidarr exists and music isn't globally off. */
  musicReady: boolean;
  /** Whether All search includes music. */
  musicSearch: MusicSearchSettings;
  /** Single-song requests allowed (Settings → Music). */
  musicSongs: boolean;
  /** Default look for users who haven't chosen one. */
  themeDefault: ThemeDefaults;
  /** Active seasonal themes and their dates. */
  seasons: SeasonCalendar;
  /**
   * Server CSS version for cache-busting (null for none), and whether personal
   * CSS is allowed.
   */
  customCss: { server: string | null; personal: boolean };
  /** POST /list/:listId/song adds one song to a playlist. */
  playlistSongAdd: true;
  /** POST /list/:listId/link imports a Spotify or Apple Music playlist. */
  playlistLink: boolean;
}

export interface NotificationAgentConfig {
  enabled: boolean;
  embedPoster: boolean;
  types?: number;
  options: Record<string, unknown>;
}
export interface NotificationAgentDiscord extends NotificationAgentConfig {
  options: {
    botUsername?: string;
    botAvatarUrl?: string;
    webhookUrl: string;
    webhookRoleId?: string;
    webhookThreadId?: string;
    enableMentions: boolean;
    locale: AvailableLocale;
    useUserLocale: boolean;
  };
}

/**
 * Seerr AI's own Discord bot, which posts requests waiting for approval with
 * Approve and Decline buttons and hears the presses over the Gateway
 * (lib/notifications/discordBot). Separate from the webhook agent above.
 */
export interface NotificationAgentDiscordBot extends NotificationAgentConfig {
  options: {
    /** Never sent to the browser. */
    botToken: string;
    /** The bot's application, read from Discord when the token is checked. */
    applicationId: string;
    guildId: string;
    channelId: string;
  };
}

export interface NotificationAgentSlack extends NotificationAgentConfig {
  options: {
    webhookUrl: string;
    locale: AvailableLocale;
  };
}

export interface NotificationAgentEmail extends NotificationAgentConfig {
  options: {
    userEmailRequired: boolean;
    emailFrom: string;
    smtpHost: string;
    smtpPort: number;
    secure: boolean;
    ignoreTls: boolean;
    requireTls: boolean;
    authUser?: string;
    authPass?: string;
    allowSelfSigned: boolean;
    senderName: string;
    usePublicLogo: boolean;
    pgpPrivateKey?: string;
    pgpPassword?: string;
  };
}

export interface NotificationAgentTelegram extends NotificationAgentConfig {
  options: {
    botUsername?: string;
    botAPI: string;
    chatId: string;
    messageThreadId: string;
    sendSilently: boolean;
    /**
     * Approve and Decline buttons on requests waiting for approval, read by
     * polling the bot (lib/notifications/telegramButtons).
     */
    approvalButtons?: boolean;
  };
}

export interface NotificationAgentPushbullet extends NotificationAgentConfig {
  options: {
    accessToken: string;
    channelTag?: string;
  };
}

export interface NotificationAgentPushover extends NotificationAgentConfig {
  options: {
    accessToken: string;
    userToken: string;
    sound: string;
    /**
     * 'problems' (the default): high for declined and failed requests and new
     * issues, normal otherwise. The rest apply to every notification.
     */
    priority?: PushoverPriority;
  };
}

export interface NotificationAgentWebhook extends NotificationAgentConfig {
  options: {
    webhookUrl: string;
    jsonPayload: string;
    authHeader?: string;
    customHeaders?: { key: string; value: string }[];
    supportVariables?: boolean;
  };
}

/**
 * Default Gotify priority: 5 plays a sound in the Android app; 0 shows nothing.
 */
export const GOTIFY_DEFAULT_PRIORITY = 5;

export interface NotificationAgentGotify extends NotificationAgentConfig {
  options: {
    url: string;
    token: string;
    priority: number;
    locale: AvailableLocale;
  };
}

export interface NotificationAgentNtfy extends NotificationAgentConfig {
  options: {
    url: string;
    topic: string;
    tags?: string;
    authMethodUsernamePassword?: boolean;
    username?: string;
    password?: string;
    authMethodToken?: boolean;
    token?: string;
    priority?: number;
    locale: AvailableLocale;
    /**
     * Approve and Decline buttons on requests waiting for approval. The phone
     * calls the Application URL with a one-time token (lib/requestActionTokens).
     */
    approvalButtons?: boolean;
    /** Whose approval the buttons give; the owner (1) when unset. */
    approveAsUserId?: number;
  };
}

export enum NotificationAgentKey {
  DISCORD = 'discord',
  EMAIL = 'email',
  GOTIFY = 'gotify',
  NTFY = 'ntfy',
  PUSHBULLET = 'pushbullet',
  PUSHOVER = 'pushover',
  SLACK = 'slack',
  TELEGRAM = 'telegram',
  WEBHOOK = 'webhook',
  WEBPUSH = 'webpush',
}

interface NotificationAgents {
  discord: NotificationAgentDiscord;
  discordBot: NotificationAgentDiscordBot;
  email: NotificationAgentEmail;
  gotify: NotificationAgentGotify;
  ntfy: NotificationAgentNtfy;
  pushbullet: NotificationAgentPushbullet;
  pushover: NotificationAgentPushover;
  slack: NotificationAgentSlack;
  telegram: NotificationAgentTelegram;
  webhook: NotificationAgentWebhook;
  webpush: NotificationAgentConfig;
}

interface NotificationSettings {
  agents: NotificationAgents;
}

interface JobSettings {
  schedule: string;
}

export type JobId =
  | 'plex-recently-added-scan'
  | 'plex-full-scan'
  | 'plex-watchlist-sync'
  | 'plex-refresh-token'
  | 'radarr-scan'
  | 'sonarr-scan'
  | 'download-sync'
  | 'download-sync-reset'
  | 'notification-reconcile'
  | 'episode-sync'
  | 'future-seasons'
  | 'plex-user-import'
  | 'user-access-check'
  | 'jellyfin-recently-added-scan'
  | 'jellyfin-full-scan'
  | 'emby-recently-added-scan'
  | 'emby-full-scan'
  | 'silo-recently-added-scan'
  | 'silo-full-scan'
  | 'silo-history-sync'
  | 'image-cache-cleanup'
  | 'availability-sync'
  | 'process-blocklisted-tags'
  | 'anime-check'
  | 'backfill-scan'
  | 'backfill-monitor'
  | 'download-check'
  | 'health-watch'
  | 'plex-match-check'
  | 'music-sync'
  | 'music-full-scan'
  | 'playlist-sync'
  | 'quality-check'
  | 'database-maintenance';

export interface AllSettings {
  clientId: string;
  sessionSecret?: string;
  vapidPublic: string;
  vapidPrivate: string;
  main: MainSettings;
  plex: PlexSettings;
  jellyfin: JellyfinSettings;
  emby: JellyfinSettings;
  silo: SiloSettings;
  tautulli: TautulliSettings;
  trakt: TraktSettings;
  maintainerr: MaintainerrSettings[];
  downloadClients: DownloadClientSettings[];
  bazarr: BazarrSettings;
  backfill: BackfillSettings;
  /** Seerr AI-managed quality profiles (lib/quality). */
  quality?: QualitySettings;
  oidc: OidcSettings;
  radarr: RadarrSettings[];
  sonarr: SonarrSettings[];
  lidarr: LidarrSettings[];
  music: MusicSettings;
  appearance: AppearanceSettings;
  public: PublicSettings;
  notifications: NotificationSettings;
  jobs: Record<JobId, JobSettings>;
  network: NetworkSettings;
  metadataSettings: MetadataSettings;
  ai: AiSettings;
  aiCredit: AiCreditSettings;
  /** Next id per server list; see `newId`. */
  nextIds?: Partial<Record<ServerList, number>>;
  /**
   * Emby ids are still in the Jellyfin columns; moved once at startup
   * (lib/embySplit).
   */
  pendingEmbySplit?: boolean;
  migrations: string[];
}

/** Server/client lists whose ids are referenced elsewhere. */
export type ServerList =
  'radarr' | 'sonarr' | 'lidarr' | 'maintainerr' | 'downloadClients';

/** Where settings.json is: in CONFIG_DIRECTORY when set, else ./config. */
export const SETTINGS_PATH = process.env.CONFIG_DIRECTORY
  ? `${process.env.CONFIG_DIRECTORY}/settings.json`
  : path.join(__dirname, '../../../config/settings.json');

/** What opening settings.json's secrets found. */
export interface OpenedSettingsSecrets {
  /** Stored as plain text (and not empty). */
  plain: number;
  /** Encrypted, with the current key. */
  encrypted: number;
  /** Encrypted, but to be written again: the previous key, or another field. */
  stale: number;
  /** Encrypted with a key that isn't given. */
  unreadable: number;
}

class Settings {
  private data: AllSettings;
  private saveLock: Promise<void> = Promise.resolve();
  /**
   * Encrypted values in settings.json that no key given opens, by path. They
   * act as unset, and are written back as they were until a new value is
   * entered, so a key that is missing for a while loses nothing.
   */
  private unreadable = new Map<string, string>();
  /**
   * Where each unreadable secret was going when settings were loaded (see
   * SECRET_TARGETS). Once that changes the secret is dropped, so it is never
   * sent to another server when its key returns.
   */
  private unreadableTargets = new Map<string, string>();
  /**
   * Values made up for this run only in place of an unreadable one (the
   * session secret, the API key, the push keys): never saved over it.
   */
  private temporary = new Map<string, string>();
  /** Key ids settings.json says its secrets were encrypted with. */
  private storedKeyIds: string[] = [];
  /** What the last load found, for startup's log. */
  public openedSecrets: OpenedSettingsSecrets = {
    plain: 0,
    encrypted: 0,
    stale: 0,
    unreadable: 0,
  };

  constructor(initialSettings?: AllSettings) {
    this.data = {
      clientId: randomUUID(),
      sessionSecret: '',
      vapidPrivate: '',
      vapidPublic: '',
      main: {
        apiKey: '',
        applicationTitle: 'Seerr AI',
        applicationUrl: '',
        cacheImages: false,
        imageCacheMaxMb: DEFAULT_IMAGE_CACHE_MAX_MB,
        defaultPermissions: Permission.REQUEST,
        defaultWatchlistSyncMovies: false,
        defaultWatchlistSyncTv: false,
        defaultQuotas: {
          movie: {},
          tv: {},
          music: {},
        },
        overQuotaRequests: false,
        disabledFeatures: [],
        animeExcludedCountries: [],
        anime: 'auto',
        animeCheck: true,
        autoImportPlexUsers: false,
        removeUsersWithoutAccess: false,
        removedTitleRequests: 'off',
        removedTitleTimes: 1,
        hideAvailable: false,
        hideBlocklisted: false,
        hideRequested: false,
        limitToLibraries: false,
        localLogin: true,
        mediaServerLogin: true,
        newPlexLogin: true,
        personalApiKeys: 'off',
        siriShortcutUrl: '',
        discoverRegion: '',
        streamingRegion: '',
        originalLanguage: '',
        blocklistRegion: '',
        blocklistLanguage: '',
        blocklistedTags: '',
        blocklistedTagsLimit: 50,
        mediaServerType: MediaServerType.NOT_CONFIGURED,
        partialRequestsEnabled: true,
        enableSpecialEpisodes: false,
        locale: 'en',
        youtubeUrl: '',
        versionCheck: true,
        matchCheckOnImport: true,
        matchFix: true,
        matchFixAuto: false,
      },
      plex: {
        name: '',
        ip: '',
        port: 32400,
        useSsl: false,
        libraries: [],
        musicLibraries: [],
        connected: false,
        signIn: true,
      },
      jellyfin: jellyfinDefaults(),
      emby: jellyfinDefaults(),
      silo: siloDefaults(),
      tautulli: {},
      trakt: {},
      maintainerr: [],
      downloadClients: [],
      oidc: { providers: [] },
      bazarr: {
        hostname: '',
        port: 6767,
        useSsl: false,
        urlBase: '',
        apiKey: '',
      },
      backfill: BACKFILL_DEFAULTS,
      metadataSettings: {
        tv: MetadataProviderType.TMDB,
        anime: MetadataProviderType.TMDB,
      },
      ai: {
        enabled: false,
        provider: 'anthropic',
        apiKey: '',
        baseUrl: '',
        model: '',
        featureModels: {},
        effort: 'lowest',
        featureEfforts: {},
        thinkingRoom: null,
        dailyLimit: 20,
      },
      aiCredit: {
        adminKey: '',
        balance: null,
        balanceAt: null,
        prices: {},
        outOfCreditAt: null,
      },
      radarr: [],
      sonarr: [],
      lidarr: [],
      music: musicDefaults(),
      appearance: { default: { ...SERVER_THEME_DEFAULTS } },
      public: {
        initialized: false,
      },
      notifications: {
        agents: {
          email: {
            enabled: false,
            embedPoster: true,
            options: {
              userEmailRequired: false,
              emailFrom: '',
              smtpHost: '',
              smtpPort: 587,
              secure: false,
              ignoreTls: false,
              requireTls: false,
              allowSelfSigned: false,
              senderName: 'Seerr AI',
              usePublicLogo: false,
            },
          },
          discord: {
            enabled: false,
            embedPoster: true,
            types: 0,
            options: {
              webhookUrl: '',
              webhookRoleId: '',
              enableMentions: true,
              locale: 'en',
              useUserLocale: true,
            },
          },
          discordBot: {
            enabled: false,
            embedPoster: true,
            options: {
              botToken: '',
              applicationId: '',
              guildId: '',
              channelId: '',
            },
          },
          slack: {
            enabled: false,
            embedPoster: true,
            types: 0,
            options: {
              webhookUrl: '',
              locale: 'en',
            },
          },
          telegram: {
            enabled: false,
            embedPoster: true,
            types: 0,
            options: {
              botAPI: '',
              chatId: '',
              messageThreadId: '',
              sendSilently: false,
            },
          },
          pushbullet: {
            enabled: false,
            embedPoster: false,
            types: 0,
            options: {
              accessToken: '',
            },
          },
          pushover: {
            enabled: false,
            embedPoster: true,
            types: 0,
            options: {
              accessToken: '',
              userToken: '',
              sound: '',
            },
          },
          webhook: {
            enabled: false,
            embedPoster: true,
            types: 0,
            options: {
              webhookUrl: '',
              jsonPayload:
                'IntcbiAgXCJub3RpZmljYXRpb25fdHlwZVwiOiBcInt7bm90aWZpY2F0aW9uX3R5cGV9fVwiLFxuICBcImV2ZW50XCI6IFwie3tldmVudH19XCIsXG4gIFwic3ViamVjdFwiOiBcInt7c3ViamVjdH19XCIsXG4gIFwibWVzc2FnZVwiOiBcInt7bWVzc2FnZX19XCIsXG4gIFwiaW1hZ2VcIjogXCJ7e2ltYWdlfX1cIixcbiAgXCJ7e21lZGlhfX1cIjoge1xuICAgIFwibWVkaWFfdHlwZVwiOiBcInt7bWVkaWFfdHlwZX19XCIsXG4gICAgXCJ0bWRiSWRcIjogXCJ7e21lZGlhX3RtZGJpZH19XCIsXG4gICAgXCJ0dmRiSWRcIjogXCJ7e21lZGlhX3R2ZGJpZH19XCIsXG4gICAgXCJzdGF0dXNcIjogXCJ7e21lZGlhX3N0YXR1c319XCIsXG4gICAgXCJzdGF0dXM0a1wiOiBcInt7bWVkaWFfc3RhdHVzNGt9fVwiXG4gIH0sXG4gIFwie3tyZXF1ZXN0fX1cIjoge1xuICAgIFwicmVxdWVzdF9pZFwiOiBcInt7cmVxdWVzdF9pZH19XCIsXG4gICAgXCJyZXF1ZXN0ZWRCeV9lbWFpbFwiOiBcInt7cmVxdWVzdGVkQnlfZW1haWx9fVwiLFxuICAgIFwicmVxdWVzdGVkQnlfdXNlcm5hbWVcIjogXCJ7e3JlcXVlc3RlZEJ5X3VzZXJuYW1lfX1cIixcbiAgICBcInJlcXVlc3RlZEJ5X2F2YXRhclwiOiBcInt7cmVxdWVzdGVkQnlfYXZhdGFyfX1cIixcbiAgICBcInJlcXVlc3RlZEJ5X3NldHRpbmdzX2Rpc2NvcmRJZFwiOiBcInt7cmVxdWVzdGVkQnlfc2V0dGluZ3NfZGlzY29yZElkfX1cIixcbiAgICBcInJlcXVlc3RlZEJ5X3NldHRpbmdzX3RlbGVncmFtQ2hhdElkXCI6IFwie3tyZXF1ZXN0ZWRCeV9zZXR0aW5nc190ZWxlZ3JhbUNoYXRJZH19XCJcbiAgfSxcbiAgXCJ7e2lzc3VlfX1cIjoge1xuICAgIFwiaXNzdWVfaWRcIjogXCJ7e2lzc3VlX2lkfX1cIixcbiAgICBcImlzc3VlX3R5cGVcIjogXCJ7e2lzc3VlX3R5cGV9fVwiLFxuICAgIFwiaXNzdWVfc3RhdHVzXCI6IFwie3tpc3N1ZV9zdGF0dXN9fVwiLFxuICAgIFwicmVwb3J0ZWRCeV9lbWFpbFwiOiBcInt7cmVwb3J0ZWRCeV9lbWFpbH19XCIsXG4gICAgXCJyZXBvcnRlZEJ5X3VzZXJuYW1lXCI6IFwie3tyZXBvcnRlZEJ5X3VzZXJuYW1lfX1cIixcbiAgICBcInJlcG9ydGVkQnlfYXZhdGFyXCI6IFwie3tyZXBvcnRlZEJ5X2F2YXRhcn19XCIsXG4gICAgXCJyZXBvcnRlZEJ5X3NldHRpbmdzX2Rpc2NvcmRJZFwiOiBcInt7cmVwb3J0ZWRCeV9zZXR0aW5nc19kaXNjb3JkSWR9fVwiLFxuICAgIFwicmVwb3J0ZWRCeV9zZXR0aW5nc190ZWxlZ3JhbUNoYXRJZFwiOiBcInt7cmVwb3J0ZWRCeV9zZXR0aW5nc190ZWxlZ3JhbUNoYXRJZH19XCJcbiAgfSxcbiAgXCJ7e2NvbW1lbnR9fVwiOiB7XG4gICAgXCJjb21tZW50X21lc3NhZ2VcIjogXCJ7e2NvbW1lbnRfbWVzc2FnZX19XCIsXG4gICAgXCJjb21tZW50ZWRCeV9lbWFpbFwiOiBcInt7Y29tbWVudGVkQnlfZW1haWx9fVwiLFxuICAgIFwiY29tbWVudGVkQnlfdXNlcm5hbWVcIjogXCJ7e2NvbW1lbnRlZEJ5X3VzZXJuYW1lfX1cIixcbiAgICBcImNvbW1lbnRlZEJ5X2F2YXRhclwiOiBcInt7Y29tbWVudGVkQnlfYXZhdGFyfX1cIixcbiAgICBcImNvbW1lbnRlZEJ5X3NldHRpbmdzX2Rpc2NvcmRJZFwiOiBcInt7Y29tbWVudGVkQnlfc2V0dGluZ3NfZGlzY29yZElkfX1cIixcbiAgICBcImNvbW1lbnRlZEJ5X3NldHRpbmdzX3RlbGVncmFtQ2hhdElkXCI6IFwie3tjb21tZW50ZWRCeV9zZXR0aW5nc190ZWxlZ3JhbUNoYXRJZH19XCJcbiAgfSxcbiAgXCJ7e2V4dHJhfX1cIjogW11cbn0i',
            },
          },
          webpush: {
            enabled: false,
            embedPoster: true,
            options: {},
          },
          gotify: {
            enabled: false,
            embedPoster: false,
            types: 0,
            options: {
              url: '',
              token: '',
              priority: GOTIFY_DEFAULT_PRIORITY,
              locale: 'en',
            },
          },
          ntfy: {
            enabled: false,
            embedPoster: true,
            types: 0,
            options: {
              url: '',
              topic: '',
              tags: '',
              priority: 3,
              locale: 'en',
            },
          },
        },
      },
      jobs: {
        'plex-recently-added-scan': {
          schedule: '0 */5 * * * *',
        },
        'plex-full-scan': {
          schedule: '0 0 3 * * *',
        },
        'plex-watchlist-sync': {
          schedule: '0 */3 * * * *',
        },
        'plex-refresh-token': {
          schedule: '0 0 5 * * *',
        },
        'radarr-scan': {
          schedule: '0 0 4 * * *',
        },
        'sonarr-scan': {
          schedule: '0 30 4 * * *',
        },
        'availability-sync': {
          schedule: '0 0 5 * * *',
        },
        'download-sync': {
          schedule: '0 * * * * *',
        },
        'download-sync-reset': {
          schedule: '0 0 1 * * *',
        },
        'notification-reconcile': {
          // Offset off the minute to avoid the hourly and half-hourly scans.
          schedule: '20 */2 * * * *',
        },
        'episode-sync': {
          schedule: '40 */5 * * * *',
        },
        // Premieres are by date: a few checks a day, off the hour.
        'future-seasons': {
          schedule: '0 50 */6 * * *',
        },
        // No-op unless Add Plex users is on.
        'plex-user-import': {
          schedule: '0 25 */1 * * *',
        },
        // No-op unless Remove people who lose access is on.
        'user-access-check': {
          schedule: '0 35 */1 * * *',
        },
        'jellyfin-recently-added-scan': {
          schedule: '0 */5 * * * *',
        },
        'jellyfin-full-scan': {
          schedule: '0 0 3 * * *',
        },
        // Offset from Jellyfin's so the scans don't start together.
        'emby-recently-added-scan': {
          schedule: '0 2-59/5 * * * *',
        },
        'emby-full-scan': {
          schedule: '0 10 3 * * *',
        },
        // Offset from Jellyfin's and Emby's too.
        'silo-recently-added-scan': {
          schedule: '0 4-59/5 * * * *',
        },
        'silo-full-scan': {
          schedule: '0 20 3 * * *',
        },
        // Copies Silo's new plays; off the scans' minutes.
        'silo-history-sync': {
          schedule: '30 1-59/5 * * * *',
        },
        'image-cache-cleanup': {
          schedule: '0 0 5 * * *',
        },
        'process-blocklisted-tags': {
          schedule: '0 30 1 */7 * *',
        },
        // Report only: titles whose anime status disagrees with Seerr.
        'anime-check': {
          schedule: '0 15 4 * * *',
        },
        // Searches a few stuck titles per run.
        'backfill-scan': {
          schedule: '0 40 */6 * * *',
        },
        // Advances approved Backfill downloads: pick files, import, clean up.
        'backfill-monitor': {
          schedule: '30 * * * * *',
        },
        // Avoids the minute mark, where Download Sync reads the same queues.
        'download-check': {
          schedule: '15,45 * * * * *',
        },
        // Alerts admins to new service problems (Settings → Health).
        'health-watch': {
          schedule: '15 */10 * * * *',
        },
        // Report only: Plex matches that disagree with Sonarr/Radarr. After the
        // nightly full scan.
        'plex-match-check': {
          schedule: '0 20 4 * * *',
        },
        // Lidarr request progress and newly added music; off the video scans'
        // 5-minute marks.
        'music-sync': {
          schedule: '0 3-59/5 * * * *',
        },
        // All music libraries and Lidarr, including removals.
        'music-full-scan': {
          schedule: '0 40 3 * * *',
        },
        // Re-reads linked playlists daily; requests waiting songs hourly as
        // limits free.
        'playlist-sync': {
          schedule: '0 25 * * * *',
        },
        // Settings → Quality: daily TRaSH Guides, profile drift, step-down.
        'quality-check': {
          schedule: '0 20 * * * *',
        },
        // Deletes unused rows, then vacuums.
        'database-maintenance': {
          schedule: '0 45 3 * * *',
        },
      },
      network: {
        csrfProtection: true,
        forceIpv4First: false,
        trustProxy: false,
        trustCloudflare: false,
        trustedProxies: [],
        proxy: {
          enabled: false,
          hostname: '',
          port: 8080,
          useSsl: false,
          user: '',
          password: '',
          bypassFilter: '',
          bypassLocalAddresses: true,
        },
        dnsCache: {
          enabled: false,
          forceMinTtl: 0,
          forceMaxTtl: -1,
        },
        apiRequestTimeout: 10000,
        browserApps: { enabled: false, origins: [] },
      },
      // New installs already match 0010's result (running it later would
      // disconnect servers connected at setup), know Wrong Match (0014), and
      // have no old default to clear for music in All search (0015).
      migrations: [
        '0010_media_servers',
        '0014_wrong_match_notifications',
        '0015_music_in_all_search',
      ],
    };
    if (initialSettings) {
      this.data = mergeSettings(this.data, initialSettings);
    }
  }

  get main(): MainSettings {
    return this.data.main;
  }

  set main(data: MainSettings) {
    this.data.main = mergeSettings(this.data.main, data);
  }

  get plex(): PlexSettings {
    return this.data.plex;
  }

  set plex(data: PlexSettings) {
    this.data.plex = mergeSettings(this.data.plex, data);
  }

  get jellyfin(): JellyfinSettings {
    return this.data.jellyfin;
  }

  set jellyfin(data: JellyfinSettings) {
    this.data.jellyfin = mergeSettings(this.data.jellyfin, data);
  }

  get emby(): JellyfinSettings {
    return this.data.emby;
  }

  set emby(data: JellyfinSettings) {
    this.data.emby = mergeSettings(this.data.emby, data);
  }

  get silo(): SiloSettings {
    return this.data.silo;
  }

  set silo(data: SiloSettings) {
    this.data.silo = mergeSettings(this.data.silo, data);
  }

  /**
   * Puts a section back exactly as `snapshot` holds it, for undoing a change
   * whose save failed. Assigning a section merges, which would keep keys
   * the snapshot lacks (a reset mark, say); this replaces it.
   */
  public restore<K extends keyof AllSettings>(
    section: K,
    snapshot: AllSettings[K]
  ): void {
    this.data[section] = snapshot;
  }

  get pendingEmbySplit(): boolean {
    return !!this.data.pendingEmbySplit;
  }

  set pendingEmbySplit(pending: boolean) {
    if (pending) {
      this.data.pendingEmbySplit = true;
    } else {
      delete this.data.pendingEmbySplit;
    }
  }

  get maintainerr(): MaintainerrSettings[] {
    return this.data.maintainerr;
  }

  set maintainerr(data: MaintainerrSettings[]) {
    this.data.maintainerr = data;
  }

  get downloadClients(): DownloadClientSettings[] {
    return this.data.downloadClients ?? [];
  }

  set downloadClients(data: DownloadClientSettings[]) {
    this.data.downloadClients = data;
  }

  get oidc(): OidcSettings {
    // Accept upstream's single-string claim format too.
    return {
      providers: (this.data.oidc?.providers ?? []).map((provider) => ({
        ...provider,
        requiredClaims: requiredClaimsFrom(provider.requiredClaims),
      })),
    };
  }

  set oidc(data: OidcSettings) {
    this.data.oidc = data;
  }

  get bazarr(): BazarrSettings {
    return (
      this.data.bazarr ?? {
        hostname: '',
        port: 6767,
        useSsl: false,
        urlBase: '',
        apiKey: '',
      }
    );
  }

  set bazarr(data: BazarrSettings) {
    this.data.bazarr = data;
  }

  get backfill(): BackfillSettings {
    return mergeSettings(
      structuredClone(BACKFILL_DEFAULTS),
      this.data.backfill ?? {}
    );
  }

  set backfill(data: BackfillSettings) {
    this.data.backfill = data;
  }

  get quality(): QualitySettings {
    const quality = mergeSettings(
      structuredClone(QUALITY_DEFAULTS),
      this.data.quality ?? {}
    );
    // Fill in adjustments newer than the saved server.
    quality.servers = quality.servers.map((server) => ({
      ...server,
      adjustments: { ...ADJUSTMENT_DEFAULTS, ...server.adjustments },
    }));
    return quality;
  }

  set quality(data: QualitySettings) {
    this.data.quality = data;
  }

  get tautulli(): TautulliSettings {
    return this.data.tautulli;
  }

  set tautulli(data: TautulliSettings) {
    this.data.tautulli = mergeSettings(this.data.tautulli, data);
  }

  get trakt(): TraktSettings {
    return this.data.trakt;
  }

  set trakt(data: TraktSettings) {
    this.data.trakt = data;
  }

  get ai(): AiSettings {
    return this.data.ai;
  }

  set ai(data: AiSettings) {
    this.data.ai = data;
  }

  get aiCredit(): AiCreditSettings {
    return this.data.aiCredit;
  }

  set aiCredit(data: AiCreditSettings) {
    this.data.aiCredit = data;
  }

  get metadataSettings(): MetadataSettings {
    return this.data.metadataSettings;
  }

  set metadataSettings(data: MetadataSettings) {
    this.data.metadataSettings = mergeSettings(
      this.data.metadataSettings,
      data
    );
  }

  // Older settings may lack lidarr/music until reloaded; create them here so
  // changes persist.
  get lidarr(): LidarrSettings[] {
    if (!this.data.lidarr) {
      this.data.lidarr = [];
    }
    return this.data.lidarr;
  }

  set lidarr(data: LidarrSettings[]) {
    this.data.lidarr = data;
  }

  get music(): MusicSettings {
    if (!this.data.music) {
      this.data.music = musicDefaults();
    }
    if (!this.data.music.search) {
      this.data.music.search = musicDefaults().search;
    }
    if (!this.data.music.songQuota) {
      this.data.music.songQuota = musicDefaults().songQuota;
    }
    if (!this.data.music.playlists) {
      this.data.music.playlists = musicDefaults().playlists;
    }
    if (this.data.music.playlists.importing === undefined) {
      this.data.music.playlists.importing = true;
    }
    // Older settings lack these; use defaults.
    if (this.data.music.songRequests === undefined) {
      this.data.music.songRequests = musicDefaults().songRequests;
    }
    if (this.data.music.songsFromAlbums === undefined) {
      this.data.music.songsFromAlbums = musicDefaults().songsFromAlbums;
    }
    return this.data.music;
  }

  set music(data: MusicSettings) {
    this.data.music = data;
  }

  get appearance(): AppearanceSettings {
    if (!this.data.appearance) {
      this.data.appearance = { default: { ...SERVER_THEME_DEFAULTS } };
    }
    return this.data.appearance;
  }

  set appearance(data: AppearanceSettings) {
    this.data.appearance = data;
  }

  get radarr(): RadarrSettings[] {
    return this.data.radarr;
  }

  set radarr(data: RadarrSettings[]) {
    this.data.radarr = data;
  }

  get sonarr(): SonarrSettings[] {
    return this.data.sonarr;
  }

  set sonarr(data: SonarrSettings[]) {
    this.data.sonarr = data;
  }

  /**
   * Whether anime handling is on: Settings → Services → Anime, where 'auto'
   * means while some Sonarr or Radarr has an anime library or an override
   * rule routes anime (animeAutoReasons).
   */
  get animeOn(): boolean {
    return animeSwitchedOn(
      this.data.main.anime,
      this.data.sonarr ?? [],
      this.data.radarr ?? []
    );
  }

  get public(): PublicSettings {
    return this.data.public;
  }

  set public(data: PublicSettings) {
    this.data.public = mergeSettings(this.data.public, data);
  }

  get fullPublicSettings(): FullPublicSettings {
    return {
      ...this.data.public,
      applicationTitle: this.data.main.applicationTitle,
      applicationUrl: this.data.main.applicationUrl,
      disabledFeatures: this.data.main.disabledFeatures ?? [],
      animeExcludedCountries: this.data.main.animeExcludedCountries ?? [],
      animeEnabled: this.animeOn,
      hideAvailable: this.data.main.hideAvailable,
      hideBlocklisted: this.data.main.hideBlocklisted,
      hideRequested: this.data.main.hideRequested,
      localLogin: this.data.main.localLogin,
      mediaServerLogin: this.data.main.mediaServerLogin,
      personalApiKeys: this.data.main.personalApiKeys ?? 'off',
      browserApps: this.network.browserApps.enabled,
      mediaServers: connectedKindsOf(this.data).map((kind, index) => ({
        kind,
        name: this.data[kind]?.name ?? '',
        primary: index === 0 && kind === kindOfType(this.main.mediaServerType),
        signIn: this.data[kind]?.signIn !== false,
      })),
      oidcProviders: oidcApplicationUrl(this.data.main.applicationUrl)
        ? this.oidc.providers
            .filter((provider) => provider.enabled)
            .map(({ id, name, logoUrl }) => ({ id, name, logoUrl }))
        : [],
      // Single-server pages: Emby's when only Emby is connected.
      jellyfinExternalHost: this.jellyfinFamilyPublic().externalHostname,
      jellyfinForgotPasswordUrl:
        this.jellyfinFamilyPublic().jellyfinForgotPasswordUrl,
      embyExternalHost: this.data.emby?.externalHostname,
      embyForgotPasswordUrl: this.data.emby?.jellyfinForgotPasswordUrl,
      siloExternalHost: this.data.silo?.externalHostname,
      siloForgotPasswordUrl: this.data.silo?.forgotPasswordUrl,
      movie4kEnabled: this.data.radarr.some(
        (radarr) => radarr.is4k && radarr.isDefault
      ),
      series4kEnabled: this.data.sonarr.some(
        (sonarr) => sonarr.is4k && sonarr.isDefault
      ),
      discoverRegion: this.data.main.discoverRegion,
      streamingRegion: this.data.main.streamingRegion,
      originalLanguage: this.data.main.originalLanguage,
      mediaServerType: this.main.mediaServerType,
      partialRequestsEnabled: this.data.main.partialRequestsEnabled,
      enableSpecialEpisodes: this.data.main.enableSpecialEpisodes,
      cacheImages: this.data.main.cacheImages,
      vapidPublic: this.vapidPublic,
      enablePushRegistration: this.data.notifications.agents.webpush.enabled,
      locale: this.data.main.locale,
      emailEnabled: this.data.notifications.agents.email.enabled,
      userEmailRequired:
        this.data.notifications.agents.email.options.userEmailRequired,
      newPlexLogin: this.data.main.newPlexLogin,
      youtubeUrl: this.data.main.youtubeUrl,
      versionCheck: this.data.main.versionCheck,
      plexClientIdentifier: this.data.clientId,
      aiReady: aiReady(this.data.ai),
      subtitlesReady: !!(
        this.data.bazarr?.hostname && this.data.bazarr?.apiKey
      ),
      traktReady: !!this.data.trakt?.clientId,
      traktHistory: !!(
        this.data.trakt?.clientId && this.data.trakt.watchHistory
      ),
      musicReady:
        (this.data.lidarr ?? []).some((lidarr) => lidarr.isDefault) &&
        !(this.data.main.disabledFeatures ?? []).includes('music'),
      musicSearch: {
        inAll: musicInAllSearch(
          this.music.search,
          (this.data.lidarr ?? []).some((lidarr) => lidarr.isDefault)
        ),
      },
      musicSongs: !!this.music.songRequests,
      // Re-validated: settings.json can be hand-edited.
      themeDefault:
        cleanThemeDefaults(this.appearance.default) ?? SERVER_THEME_DEFAULTS,
      seasons: seasonCalendar(seasonSettings(this.appearance.seasons)),
      customCss: {
        server: cssVersion(this.appearance.serverCss),
        personal: this.appearance.personalCss === true,
      },
      playlistSongAdd: true,
      playlistLink: this.music.playlists.importing,
    };
  }

  /**
   * The Jellyfin-family server for single-server pages: Jellyfin, unless only
   * Emby is connected.
   */
  private jellyfinFamilyPublic(): JellyfinSettings {
    const kinds = connectedKindsOf(this.data);
    const kind = kinds.find((k) => k === 'jellyfin' || k === 'emby');
    return kind === 'emby' && this.data.emby
      ? this.data.emby
      : this.data.jellyfin;
  }

  get notifications(): NotificationSettings {
    return this.data.notifications;
  }

  set notifications(data: NotificationSettings) {
    this.data.notifications = mergeSettings(this.data.notifications, data);
  }

  get jobs(): Record<JobId, JobSettings> {
    return this.data.jobs;
  }

  set jobs(data: Record<JobId, JobSettings>) {
    this.data.jobs = mergeSettings(this.data.jobs, data);
  }

  get network(): NetworkSettings {
    // Settings saved before browser apps; in effect without a restart.
    this.data.network.browserApps ??= { enabled: false, origins: [] };
    return this.data.network;
  }

  set network(data: NetworkSettings) {
    this.data.network = mergeSettings(this.data.network, data);
  }

  /**
   * A new id for a server list, above any it has ever used, so a removed
   * server's id is never reused: titles and Backfill downloads keep their
   * server id. The caller saves the settings.
   */
  public newId(list: ServerList): number {
    const saved: { id: number }[] = this.data[list] ?? [];
    const highest = Math.max(-1, ...saved.map((s) => s.id));
    const id = Math.max(highest + 1, this.data.nextIds?.[list] ?? 0);
    this.data.nextIds = { ...this.data.nextIds, [list]: id + 1 };
    return id;
  }

  get migrations(): string[] {
    return this.data.migrations;
  }

  set migrations(data: string[]) {
    this.data.migrations = data;
  }

  get clientId(): string {
    return this.data.clientId;
  }

  get sessionSecret(): string {
    return this.data.sessionSecret!;
  }

  get vapidPublic(): string {
    return this.data.vapidPublic;
  }

  get vapidPrivate(): string {
    return this.data.vapidPrivate;
  }

  public async regenerateApiKey(): Promise<MainSettings> {
    this.main.apiKey = this.generateApiKey();
    this.temporary.delete('main.apiKey');
    await this.save();
    return this.main;
  }

  /** Paths of secrets that couldn't be read and have no new value yet. */
  public unreadableSecrets(): string[] {
    const slots = new Map(
      secretSlots(this.data).map((slot) => [slot.path, slot])
    );
    return [...this.unreadable.keys()].filter((path) => {
      const slot = slots.get(path);
      return !!slot && this.keepsUnreadable(slot);
    });
  }

  /**
   * Forgets secrets that couldn't be read, at `paths` or below them (such as
   * `tautulli`, or `downloadClients[id=2]`): for a service an admin removed
   * or reset, so its old secret doesn't come back with the key.
   */
  public forgetUnreadable(...paths: string[]): void {
    for (const stored of [...this.unreadable.keys()]) {
      if (
        paths.some(
          (path) =>
            stored === path ||
            stored.startsWith(`${path}.`) ||
            stored.startsWith(`${path}[`)
        )
      ) {
        this.unreadable.delete(stored);
        this.unreadableTargets.delete(stored);
        this.temporary.delete(stored);
      }
    }
  }

  /**
   * Whether an unreadable secret is still to be written back as it was: its
   * field is there and empty (as the page showed it), or holds the value
   * made up for this run, and it still goes where it went.
   */
  private keepsUnreadable(slot: SecretSlot): boolean {
    const value = slot.get();
    const unchanged =
      value === '' ||
      (this.temporary.has(slot.path) &&
        this.temporary.get(slot.path) === value);
    const target = this.unreadableTargets.get(slot.path);
    return unchanged && (target === undefined || target === slot.target());
  }

  /** Notes where each unreadable secret goes, once settings are complete. */
  private noteUnreadableTargets(): void {
    this.unreadableTargets.clear();
    for (const slot of secretSlots(this.data)) {
      if (this.unreadable.has(slot.path)) {
        this.unreadableTargets.set(slot.path, slot.target());
      }
    }
  }

  /**
   * Opens settings.json's secrets in place: plain values for readable ones,
   * empty for unreadable ones (kept aside to write back).
   */
  private openSecrets(parsed: Record<string, unknown>): void {
    const meta = parsed.secrets as { keyIds?: unknown } | undefined;
    delete parsed.secrets;
    this.storedKeyIds = Array.isArray(meta?.keyIds)
      ? meta.keyIds.filter((id): id is string => typeof id === 'string')
      : [];
    this.unreadable.clear();
    this.unreadableTargets.clear();
    this.temporary.clear();
    const found = { plain: 0, encrypted: 0, stale: 0, unreadable: 0 };
    for (const slot of secretSlots(parsed)) {
      const value = slot.get();
      if (typeof value !== 'string' || !value) {
        continue;
      }
      const opened = openSecret(value, settingsAad(slot.path));
      if (!opened.readable) {
        this.unreadable.set(slot.path, value);
        slot.set('');
        found.unreadable++;
        continue;
      }
      slot.set(opened.value);
      if (opened.stored === 'plain') {
        found.plain++;
      } else if (opened.current) {
        found.encrypted++;
      } else {
        found.stale++;
      }
    }
    this.openedSecrets = found;
    noteSecretsStatus({
      settingsUnreadable: found.unreadable,
      storedKeyIds: this.storedKeyIds,
    });
  }

  /**
   * settings.json's text: secrets encrypted when a key is given, unreadable
   * ones as they were read.
   */
  private serialize(data: AllSettings): string {
    const out = JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
    const { current } = secretKeys();
    const slots = secretSlots(out);
    // Kept while the field is still there and empty, for the same server.
    // A new value, a field removed (a service taken out) or another server
    // drops it for good, so a value blanked later doesn't bring it back.
    // Decided before anything is sealed: a target can be another secret.
    const keep = new Set(
      slots
        .filter(
          (slot) => this.unreadable.has(slot.path) && this.keepsUnreadable(slot)
        )
        .map((slot) => slot.path)
    );
    for (const slot of slots) {
      const value = slot.get();
      const unreadable = this.unreadable.get(slot.path);
      if (unreadable && keep.has(slot.path)) {
        slot.set(unreadable);
        if (slot.path === 'vapidPrivate' && this.temporary.has('vapidPublic')) {
          // The made-up private key's public half goes with it.
          out.vapidPublic = this.temporary.get('vapidPublic');
        }
        continue;
      }
      if (typeof value === 'string' && value) {
        slot.set(sealSecret(value, settingsAad(slot.path)));
      }
    }
    for (const path of [...this.unreadable.keys()]) {
      if (!keep.has(path)) {
        this.forgetUnreadable(path);
      }
    }
    const kept = keep.size > 0;
    const keyIds = [
      ...new Set([
        ...(current ? [current.id] : []),
        ...(kept || secretsStatus().databaseUnreadable > 0
          ? this.storedKeyIds
          : []),
      ]),
    ];
    if (keyIds.length) {
      out.secrets = { keyIds };
    }
    return JSON.stringify(out, undefined, ' ');
  }

  /** Whether settings.json should be written again to store secrets as asked. */
  private get secretsNeedWriting(): boolean {
    const { current } = secretKeys();
    const found = this.openedSecrets;
    return (
      found.stale > 0 ||
      (!!current && found.plain > 0) ||
      (!current && found.encrypted > 0) ||
      (!!current && !this.storedKeyIds.includes(current.id)) ||
      (!current && this.storedKeyIds.length > 0 && found.unreadable === 0)
    );
  }

  private generateApiKey(): string {
    if (process.env.API_KEY) {
      return process.env.API_KEY;
    } else {
      return Buffer.from(`${Date.now()}${randomUUID()}`).toString('base64');
    }
  }

  /**
   * Loads settings from file.
   * @param overrideSettings Replaces all settings instead of reading the file.
   * @param raw Skip migrations and merging in defaults.
   */
  public async load(
    overrideSettings?: AllSettings,
    raw = false
  ): Promise<Settings> {
    if (overrideSettings) {
      this.data = overrideSettings;
      return this;
    }

    let data;
    try {
      data = await fs.readFile(SETTINGS_PATH, 'utf-8');
    } catch (e) {
      // Only a missing file is a new install: saving over one that can't be
      // read just now would replace every setting with the defaults.
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw e;
      }
      await this.save();
    }

    // Left empty by a full disk or a power cut: the defaults must not be saved
    // over what may still be restored.
    if (data !== undefined && !data.trim()) {
      throw new Error(
        `${SETTINGS_PATH} is empty, and Seerr AI won't overwrite it. Restore it from a backup (settings.old.json next to it may hold an older copy), or delete it to set up again.`
      );
    }

    let change = false;
    if (data) {
      const parsedJson = JSON.parse(data);
      // Secrets are opened first, so migrations see plain values.
      this.openSecrets(parsedJson);
      change = this.secretsNeedWriting;
      if (!raw) {
        const migratedData = await runMigrations(
          parsedJson,
          SETTINGS_PATH,
          (settings) => this.serialize(settings),
          data,
          new Set(this.unreadable.keys())
        );
        const merged = mergeSettings(this.data, migratedData);

        if (JSON.stringify(merged) !== JSON.stringify(migratedData)) {
          change = true;
        }

        this.data = merged;
      } else {
        this.data = parsedJson;
      }
      this.noteUnreadableTargets();
    }

    // A secret that can't be read is made up for this run only, and the one
    // in settings.json is kept.
    const fillIn = (path: string, value: string) => {
      if (this.unreadable.has(path)) {
        this.temporary.set(path, value);
      } else {
        change = true;
      }
      return value;
    };
    if (!this.data.main.apiKey) {
      this.data.main.apiKey = fillIn('main.apiKey', this.generateApiKey());
    } else if (process.env.API_KEY) {
      if (this.main.apiKey != process.env.API_KEY) {
        this.main.apiKey = process.env.API_KEY;
      }
    }
    if (!this.data.clientId) {
      this.data.clientId = randomUUID();
      change = true;
    }
    if (!this.data.sessionSecret) {
      this.data.sessionSecret = fillIn(
        'sessionSecret',
        randomBytes(32).toString('hex')
      );
    }
    if (!this.data.vapidPublic || !this.data.vapidPrivate) {
      const vapidKeys = webpush.generateVAPIDKeys();
      if (this.unreadable.has('vapidPrivate')) {
        this.temporary.set('vapidPublic', this.data.vapidPublic);
      }
      this.data.vapidPrivate = fillIn('vapidPrivate', vapidKeys.privateKey);
      this.data.vapidPublic = vapidKeys.publicKey;
    }
    if (change) {
      await this.save();
    }

    return this;
  }

  /**
   * Saves only if settings.json names other keys than it should: at startup,
   * once the database pass has said what it still needs. Otherwise the file
   * is left as it is, not rewritten with fresh encryption every start.
   */
  public async saveIfKeyIdsChanged(): Promise<boolean> {
    const keyIdsIn = (text: string): string => {
      const meta = (JSON.parse(text) as { secrets?: { keyIds?: unknown } })
        .secrets;
      return JSON.stringify(meta?.keyIds ?? []);
    };
    let onDisk: string | undefined;
    try {
      onDisk = keyIdsIn(await fs.readFile(SETTINGS_PATH, 'utf-8'));
    } catch {
      onDisk = undefined;
    }
    if (onDisk === keyIdsIn(this.serialize(this.data))) {
      return false;
    }
    await this.save();
    return true;
  }

  public async save(): Promise<void> {
    const savePromise = this.saveLock.then(() =>
      writeSettingsFile(SETTINGS_PATH, this.serialize(this.data))
    );

    this.saveLock = savePromise.catch(() => {
      // Keep the chain alive so a failed save doesn't block later ones.
    });

    return savePromise;
  }
}

let settings: Settings | undefined;

export const getSettings = (initialSettings?: AllSettings): Settings => {
  if (!settings) {
    settings = new Settings(initialSettings);
  }

  return settings;
};

export default Settings;
