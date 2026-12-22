import type {
  JellyfinLibraryItem,
  JellyfinLibraryItemExtended,
} from '@server/api/jellyfin';
import JellyfinAPI from '@server/api/jellyfin';
import { getMetadataProvider } from '@server/api/metadata';
import type { PlexLibraryItem, PlexMetadata } from '@server/api/plexapi';
import PlexAPI from '@server/api/plexapi';
import RadarrAPI, { type RadarrMovie } from '@server/api/servarr/radarr';
import type { SonarrSeries } from '@server/api/servarr/sonarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import { SiloIncompatibleError } from '@server/api/silo/compat';
import type { SiloCatalogItem } from '@server/api/silo/types';
import TheMovieDb from '@server/api/themoviedb';
import type {
  TmdbTvDetails,
  TmdbTvScanDetails,
} from '@server/api/themoviedb/interfaces';
import {
  MediaRequestStatus,
  MediaStatus,
  VIDEO_MEDIA_TYPES,
} from '@server/constants/media';
import type {
  JellyfinFamilyKind,
  MediaServerKind,
} from '@server/constants/server';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import MediaLibraryItem from '@server/entity/MediaLibraryItem';
import MediaRequest from '@server/entity/MediaRequest';
import Season from '@server/entity/Season';
import { User } from '@server/entity/User';
import { detectAnime } from '@server/lib/animeDecision';
import type { IndexedItem, LibraryIndex } from '@server/lib/availabilityLookup';
import {
  findIn,
  indexJellyfinLibrary,
  indexPlexLibrary,
  indexSiloLibrary,
  namesAnotherTitle,
  plexItemIds,
  titleIds,
} from '@server/lib/availabilityLookup';
import {
  deletedByMaintainerr,
  forgetMaintainerrDeletion,
  isMaintainerrConfigured,
  refreshDeletingSoon,
} from '@server/lib/deletingSoon';
import { recordMediaDeletion } from '@server/lib/mediaDeletions';
import {
  MEDIA_ID,
  MEDIA_SERVER_KINDS,
  connectedServers,
  hostnameFor,
  jellyfinAdmin,
  jellyfinFamily,
  serverName,
} from '@server/lib/mediaServers';
import { isBlocklisted } from '@server/lib/scanners/baseScanner';
import type {
  Library,
  RadarrSettings,
  SonarrSettings,
} from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import { recordSiloInfo, siloClient, siloSettings } from '@server/lib/silo';
import { SiloAvailability } from '@server/lib/siloAvailability';
import logger from '@server/logger';
import { In, MoreThan } from 'typeorm';

/** What one media server said about one version of a title. */
interface ServerCheck {
  server: MediaServerKind;
  exists: boolean;
  /**
   * The server answered 404 for its id: the id is stale, not just unanswered.
   */
  gone: boolean;
  /** When gone: an item in another library the server still has it as. */
  liveId?: string;
  /** For a show: the seasons the server has (only ever true). */
  seasonsMap?: Map<number, boolean>;
  /** What the server said, for the log when the title is marked removed. */
  notes?: string[];
  /**
   * The server's "not there" can't be relied on: its lookup by the title's
   * own ids failed or couldn't be made, or it was left out. A removal then
   * waits for a later sync to confirm it.
   */
  unsure?: boolean;
  /** Libraries the title is in that look unavailable in this sync. */
  heldLibraries?: string[];
  /**
   * The server couldn't answer for it: it is kept as it is (`exists`), but
   * that says nothing about whether it is there.
   */
  errored?: boolean;
}

/** What Radarr or Sonarr said about one version of a title. */
interface ArrCheck {
  exists: boolean;
  /** It has the title, with or without files. */
  listed: boolean;
  /** What it said, for the log. */
  note: string;
  /** It couldn't answer: kept as it is, but nothing is known. */
  errored?: boolean;
}

/**
 * A version of a title no server has (or seasons of it), to mark removed
 * when the run ends.
 */
interface Removal {
  media: Media;
  is4k: boolean;
  /** Only these seasons of a show that is there. */
  seasons?: number[];
  /**
   * Every connected media server, looked up by the title's own ids, and
   * Radarr or Sonarr (or Maintainerr deleting it) agree it is gone.
   */
  agreed: boolean;
  /** Library keys ("plex:3") the title was in, for the 404 count. */
  libraries: string[];
  /** Libraries that looked unavailable when it was looked up. */
  heldLibraries: string[];
  why: string;
  /** The title when it was checked, to tell whether a scan changed it. */
  snapshot: string;
  /** Marks it removed on the title as read again at the end of the run. */
  apply: (fresh: Media) => Promise<void>;
}

/**
 * How long a title that went missing on weaker evidence (a lookup failed, a
 * server was left out, Radarr or Sonarr still lists it without files) waits
 * before a later sync marks it removed. A storage blip, or a Plex library
 * scanned while its files were briefly missing, is over by then.
 */
export const MISSING_GRACE_HOURS = 12;
/**
 * More first-time removals than this in one sync look like a library-wide
 * event, not real removals; they wait for a later sync to confirm them.
 */
export const MASS_REMOVAL_LIMIT = 10;
/** Longest a removal waits for a library that looks unavailable. */
export const LIBRARY_HOLD_DAYS = 7;
/**
 * A missing mark older than this was not renewed by the syncs since: it is
 * stale (the title left the library another way), and starts over.
 */
const STALE_MARK_DAYS = 14;
/**
 * A library looks unavailable when it lists fewer than half the titles the
 * scans recorded in it (with at least this many recorded), or when at least
 * this many of its items checked in one sync answer 404, half of them or more.
 */
const LIBRARY_MIN_TITLES = 5;

/**
 * Whether a request failed because the item isn't there: a 404 answer, read
 * from the response (axios's own, or the one a Servarr client wraps as its
 * cause). Never from the message, which for a refused connection holds the
 * address, and a port such as 4040 holds "404".
 */
export const notFound = (ex: unknown): boolean => {
  let error: unknown = ex;
  for (let depth = 0; error && depth < 4; depth++) {
    const status = (error as { response?: { status?: unknown } }).response
      ?.status;
    if (typeof status === 'number') {
      return status === 404;
    }
    error = (error as { cause?: unknown }).cause;
  }
  return false;
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const missingColumn = (is4k: boolean) =>
  is4k ? ('missingSince4k' as const) : ('missingSince' as const);

const versionName = (media: Media, is4k: boolean) =>
  `${is4k ? '4K' : 'non-4K'} ${media.mediaType === 'movie' ? 'movie' : 'show'}`;

/** Every server's id columns on a title, for both versions. */
const serverIdColumns = () =>
  MEDIA_SERVER_KINDS.flatMap((kind) => MEDIA_ID[kind]);

class AvailabilitySync {
  public running = false;
  /**
   * A media server was removed mid-run: rerun once it finishes, since titles
   * already checked used the old server list.
   */
  private runAgain = false;
  /** Connected media servers this run asks, primary first. */
  private servers: MediaServerKind[] = [];
  private plexClient?: PlexAPI;
  private plexSeasonsCache: Record<string, PlexMetadata[] | undefined>;
  private plexEpisodeExistsCache: Record<string, boolean>;

  private jellyfinClients: Partial<Record<JellyfinFamilyKind, JellyfinAPI>> =
    {};
  private silo?: SiloAvailability;
  /** Keyed by server and id: Jellyfin's and Emby's ids could coincide. */
  private jellyfinSeasonsCache: Record<string, JellyfinLibraryItem[]>;
  private jellyfinEpisodeExistsCache: Record<string, boolean>;
  /** The libraries the scans found the title being checked in. */
  private libraryItems?: {
    mediaId: number;
    rows: Pick<MediaLibraryItem, 'server' | 'is4k' | 'itemId' | 'libraryId'>[];
    /** The rows as read, before any item that answered 404 was forgotten. */
    all: Pick<MediaLibraryItem, 'server' | 'libraryId'>[];
  };
  /**
   * Each server's libraries indexed by the titles' own ids, read once per
   * sync when a title isn't where its stored id says.
   */
  private indexes: Map<string, Promise<LibraryIndex>>;
  /** Silo's indexed items, for their files. */
  private siloItems: Map<string, SiloCatalogItem>;
  /** Titles per library ("plex:3") the scans recorded, at sync start. */
  private recordedTitles: Map<string, number>;
  /** Items per library checked by stored id this sync, and how many 404'd. */
  private libraryAnswers: Map<string, { checked: number; gone: number }>;
  /** Versions to mark removed when the run ends. */
  private removals: Removal[];
  /** Library items that answered 404, to forget when the run ends. */
  private forgotten: {
    mediaId: number;
    server: MediaServerKind;
    itemId: string;
  }[];

  private radarrServers: RadarrSettings[];
  private sonarrServers: SonarrSettings[];
  private enable4kMovie: boolean;
  private enable4kShow: boolean;

  readonly tmdb = new TheMovieDb();

  async run() {
    // A concurrent run (Run now during a scheduled one) would reset the
    // first's caches and stop it when finishing.
    if (this.running) {
      logger.debug('Availability sync is already running.', {
        label: 'AvailabilitySync',
      });
      return;
    }
    this.running = true;
    try {
      do {
        this.runAgain = false;
        await this.syncOnce();
        // Stopped (cancelled, or a server unreachable): no rerun.
      } while (this.runAgain && this.running);
    } finally {
      this.runAgain = false;
      this.running = false;
    }
  }

  /**
   * Runs a sync now, or once more after the current one, since the media
   * servers changed under titles it already checked.
   */
  public runSoon(): Promise<void> {
    if (this.running) {
      this.runAgain = true;
      return Promise.resolve();
    }
    return this.run();
  }

  /**
   * Stops asking a server removed during the run: what it has must not keep
   * a title available.
   */
  private dropRemovedServers(): void {
    const connected = connectedServers();
    const removed = this.servers.filter(
      (server) => !connected.includes(server)
    );
    if (!removed.length) {
      return;
    }
    this.servers = this.servers.filter((server) => connected.includes(server));
    for (const server of removed) {
      if (server === 'plex') {
        this.plexClient = undefined;
      } else if (server === 'silo') {
        this.silo = undefined;
      } else {
        delete this.jellyfinClients[server];
      }
    }
    logger.info(
      `No longer connected to ${removed.map(serverName).join(', ')}; the rest of this sync goes without it.`,
      { label: 'AvailabilitySync' }
    );
  }

  private async syncOnce() {
    const settings = getSettings();
    this.servers = connectedServers();
    this.plexClient = undefined;
    this.jellyfinClients = {};
    this.silo = undefined;
    this.plexSeasonsCache = {};
    this.plexEpisodeExistsCache = {};
    this.jellyfinSeasonsCache = {};
    this.jellyfinEpisodeExistsCache = {};
    this.libraryItems = undefined;
    this.indexes = new Map();
    this.siloItems = new Map();
    this.recordedTitles = new Map();
    this.libraryAnswers = new Map();
    this.removals = [];
    this.forgotten = [];
    this.radarrServers = settings.radarr;
    this.sonarrServers = settings.sonarr;
    this.enable4kMovie = this.radarrServers.some((server) => server.is4k);
    this.enable4kShow = this.sonarrServers.some((server) => server.is4k);
    let failed = false;

    try {
      logger.info(`Starting availability sync...`, {
        label: 'AvailabilitySync',
      });
      const pageSize = 50;

      if (!this.servers.length) {
        logger.error('An admin is not configured.', {
          label: 'AvailabilitySync',
        });
        this.running = false;
        return;
      }

      // Every connected server must answer first: a title on an unreachable
      // server would look deleted.
      for (const server of this.servers) {
        if (!(await this.connect(server))) {
          this.running = false;
          return;
        }
      }

      await this.recordLibrarySizes();
      // Titles Maintainerr deleted count as gone from Radarr and Sonarr:
      // read its schedule now, so deletions it made since are known.
      if (isMaintainerrConfigured()) {
        await refreshDeletingSoon().catch(() => undefined);
      }

      for await (const media of this.loadAvailableMediaPaginated(pageSize)) {
        if (!this.running) {
          throw new Error('Job aborted');
        }
        this.dropRemovedServers();

        const queued = this.removals.length;
        const forgotten = this.forgotten.length;
        try {
          await this.checkTitle(media);
          // What the title was when it was checked, to see at the end of
          // the run whether a scan changed it since.
          const snapshot = this.snapshot(media);
          for (const removal of this.removals.slice(queued)) {
            removal.snapshot = snapshot;
          }
        } catch (e) {
          // One title failing doesn't stop the others; nothing is decided
          // for it this time.
          this.removals.splice(queued);
          this.forgotten.splice(forgotten);
          logger.warn(
            `Could not check the ${media.mediaType === 'movie' ? 'movie' : 'show'} [TMDB ID ${media.tmdbId}]; it is left as it is.`,
            {
              label: 'AvailabilitySync',
              errorMessage: e instanceof Error ? e.message : String(e),
            }
          );
        }
      }
    } catch (ex) {
      failed = true;
      logger.error('Failed to complete availability sync.', {
        errorMessage: ex.message,
        label: 'AvailabilitySync',
      });
    } finally {
      // A run that was stopped or failed part way marks nothing removed:
      // its counts (404s per library, titles going at once) are short. The
      // titles it found missing get their missing mark, for a later sync to
      // confirm.
      try {
        await this.settleRemovals(!this.running || failed);
      } catch (e) {
        logger.error('Failed to mark titles removed.', {
          label: 'AvailabilitySync',
          errorMessage: e instanceof Error ? e.message : String(e),
        });
      }
      logger.info(`Availability sync complete.`, {
        label: 'AvailabilitySync',
      });
    }
  }

  /** Whether the title has this version, as far as Seerr AI knows. */
  private versionPresent(media: Media, is4k: boolean): boolean {
    const column = is4k ? 'status4k' : 'status';
    const shown = (status: MediaStatus) =>
      status === MediaStatus.AVAILABLE ||
      status === MediaStatus.PARTIALLY_AVAILABLE;
    return (
      shown(media[column]) ||
      (media.seasons ?? []).some((season) => shown(season[column]))
    );
  }

  /** One title: every media server, Radarr and Sonarr. */
  private async checkTitle(media: Media): Promise<void> {
    // Blocklisted stays blocklisted, files or not: marking it deleted would
    // let it be requested again.
    if (isBlocklisted(media)) {
      for (const is4k of [false, true]) {
        await this.clearMark(media, is4k);
      }
      return;
    }

    // Check every media server, Radarr and Sonarr; update only the version
    // (non-4K or 4K) that is missing everywhere.
    if (media.mediaType === 'movie') {
      const inRadarr = await this.mediaExistsInRadarr(media, false);
      const inRadarr4k = await this.mediaExistsInRadarr(media, true);

      for (const is4k of [false, true]) {
        const checks = await this.checkServers(media, is4k);
        const radarr = is4k ? inRadarr4k : inRadarr;
        const movieExists =
          radarr.exists || checks.some((check) => check.exists);

        if (movieExists) {
          logger.debug(
            `The ${is4k ? '4K' : 'non-4K'} movie [TMDB ID ${media.tmdbId}] still exists. Preventing removal.`,
            { label: 'AvailabilitySync' }
          );
          await this.clearStaleIds(media, is4k, checks);
          if (this.firmlyThere(checks, radarr)) {
            await this.foundAgain(media, is4k);
          }
        } else if (
          media[is4k ? 'status4k' : 'status'] === MediaStatus.AVAILABLE
        ) {
          const arr = (await this.unlinkedArr(media, is4k)) ?? radarr;
          if (arr.exists) {
            if (!arr.errored) {
              await this.foundAgain(media, is4k);
            }
            continue;
          }
          this.queueRemoval(media, is4k, checks, arr, 'Radarr', (fresh) =>
            this.mediaUpdater(fresh, is4k, arr.listed)
          );
        }
      }
      return;
    }

    // Even when both versions exist, check per-season availability.
    const checksOf = {
      false: await this.checkServers(media, false),
      true: await this.checkServers(media, true),
    };
    const sonarrOf = {
      false: await this.mediaExistsInSonarr(media, false),
      true: await this.mediaExistsInSonarr(media, true),
    };

    // Each season's episode count, from the scans' source.
    let tvShow: TmdbTvScanDetails | TmdbTvDetails | undefined;
    try {
      let found: TmdbTvScanDetails | TmdbTvDetails | undefined;
      if (media.tmdbId) {
        found = await this.tmdb.getTvShowForScan({
          tvId: Number(media.tmdbId),
        });
      } else if (media.tvdbId) {
        found = await this.tmdb.getShowByTvdbIdForScan({
          tvdbId: Number(media.tvdbId),
        });
      }

      // With TheTVDB chosen for series (Settings → Metadata), number seasons
      // as the scans do. Otherwise a TMDB-only season reads as missing here
      // and the next scan restores it, every hour.
      if (found) {
        const provider = detectAnime(found)
          ? await getMetadataProvider('anime')
          : await getMetadataProvider('tv');
        if (!(provider instanceof TheMovieDb)) {
          found = await provider.getTvShow({ tvId: found.id });
        }
      }
      tvShow = found;
    } catch (e) {
      logger.debug(
        `Failed to fetch the seasons of show [TMDB ID ${media.tmdbId}]. Skipping season enrichment.`,
        { label: 'AvailabilitySync', errorMessage: e.message }
      );
    }

    for (const is4k of [false, true]) {
      const column = is4k ? 'status4k' : 'status';
      const checks = checksOf[`${is4k}`];
      const sonarr = sonarrOf[`${is4k}`];
      const exists =
        sonarr.existsInSonarr || checks.some((check) => check.exists);
      const sonarrCheck: ArrCheck = {
        exists: sonarr.existsInSonarr,
        listed: sonarr.listed,
        note: sonarr.note,
        errored: sonarr.errored,
      };

      if (exists) {
        logger.debug(
          `The ${is4k ? '4K' : 'non-4K'} show [TMDB ID ${media.tmdbId}] still exists. Preventing removal.`,
          { label: 'AvailabilitySync' }
        );
        await this.clearStaleIds(media, is4k, checks);
      }

      // Each season starts missing; it exists if any media server or Sonarr
      // has it.
      const seasons: Map<number, boolean> = new Map([
        ...media.seasons
          .filter(
            (season) =>
              season[column] === MediaStatus.AVAILABLE ||
              season[column] === MediaStatus.PARTIALLY_AVAILABLE
          )
          .map((season) => [season.seasonNumber, false] as const),
        ...checks.flatMap((check) => [...(check.seasonsMap ?? [])]),
        ...sonarr.seasonsMap,
      ]);
      if (tvShow) {
        for (const season of media.seasons) {
          // Specials don't count toward availability (baseScanner skips them
          // too).
          // TODO: respect enableSpecialEpisodes via a predicate shared with
          // baseScanner.ts.
          if (
            season.seasonNumber !== 0 &&
            !seasons.has(season.seasonNumber) &&
            tvShow.seasons.find((s) => s.season_number === season.seasonNumber)
              ?.episode_count
          ) {
            seasons.set(season.seasonNumber, false);
          }
        }
      }
      const seasonsGone = [...seasons.values()].includes(false);
      // Seasons shown as available that nothing has any more.
      const seasonsMissing = media.seasons
        .filter(
          (season) =>
            seasons.get(season.seasonNumber) === false &&
            (season[column] === MediaStatus.AVAILABLE ||
              season[column] === MediaStatus.PARTIALLY_AVAILABLE)
        )
        .map((season) => season.seasonNumber);

      // A season that waited is there again: its wait is over. Only when
      // every source answered.
      if (
        exists &&
        !sonarr.errored &&
        checks.every((check) => !check.errored)
      ) {
        await this.clearSeasonMarks(media, is4k, seasonsMissing);
      }

      if (!exists && this.versionPresent(media, is4k)) {
        // No server has the show: it is marked removed when the run ends,
        // with its seasons.
        const arr = (await this.unlinkedArr(media, is4k)) ?? sonarrCheck;
        if (arr.exists) {
          // Sonarr has it with files under an id Seerr AI didn't know; its
          // seasons are checked again once it is linked.
          continue;
        }
        this.queueRemoval(media, is4k, checks, arr, 'Sonarr', async (fresh) => {
          await this.mediaUpdater(fresh, is4k, arr.listed);
          if (seasonsGone) {
            await this.seasonUpdater(fresh, seasons, is4k);
          }
        });
      } else if (exists && seasonsMissing.length) {
        // The show is there without some of its seasons: they are marked
        // removed when the run ends, on the same terms as a whole show.
        this.queueRemoval(
          media,
          is4k,
          checks,
          sonarrCheck,
          'Sonarr',
          (fresh) => this.seasonUpdater(fresh, seasons, is4k),
          seasonsMissing
        );
      } else {
        if (seasonsGone && media[column] === MediaStatus.AVAILABLE) {
          // No season to mark removed, but the show may lack one it never
          // had. Not if a scan changed it since it was read.
          const fresh = await getRepository(Media).findOne({
            where: { id: media.id },
          });
          if (fresh && this.snapshot(fresh) === this.snapshot(media)) {
            await this.seasonUpdater(fresh, seasons, is4k);
            media[column] = fresh[column];
          }
        }
        if (exists && this.firmlyThere(checks, sonarrCheck)) {
          await this.foundAgain(media, is4k);
        }
      }
    }
  }

  /**
   * Whether a server or Radarr or Sonarr has the version for sure, not just
   * kept as it is because one couldn't answer. Only that ends a wait.
   */
  private firmlyThere(checks: ServerCheck[], arr: ArrCheck): boolean {
    return (
      (arr.exists && !arr.errored) ||
      checks.some((check) => check.exists && !check.errored)
    );
  }

  /**
   * A title's state where the sync and a scan could both change it: its
   * statuses, its seasons' and its ids.
   */
  private snapshot(media: Media): string {
    return JSON.stringify([
      media.status,
      media.status4k,
      ...serverIdColumns().map((column) => media[column] ?? null),
      media.externalServiceId ?? null,
      media.externalServiceId4k ?? null,
      [...(media.seasons ?? [])]
        .sort((a, b) => a.seasonNumber - b.seasonNumber)
        .map((season) => [season.seasonNumber, season.status, season.status4k]),
    ]);
  }

  public cancel() {
    this.running = false;
    this.runAgain = false;
  }

  /** How many titles the scans recorded in each library, before any check. */
  private async recordLibrarySizes(): Promise<void> {
    const rows = await getRepository(MediaLibraryItem)
      .createQueryBuilder('item')
      .select('item.server', 'server')
      .addSelect('item.libraryId', 'libraryId')
      .addSelect('COUNT(DISTINCT item.mediaId)', 'titles')
      .groupBy('item.server')
      .addGroupBy('item.libraryId')
      .getRawMany<{ server: string; libraryId: string; titles: string }>();
    for (const row of rows) {
      this.recordedTitles.set(
        `${row.server}:${row.libraryId}`,
        Number(row.titles)
      );
    }
  }

  /** Clears a version's missing mark. */
  private async clearMark(media: Media, is4k: boolean): Promise<boolean> {
    const column = missingColumn(is4k);
    if (!media[column]) {
      return false;
    }
    media[column] = null;
    await getRepository(Media).update(media.id, { [column]: null });
    return true;
  }

  /** Clears the missing marks of a version's seasons, but these. */
  private async clearSeasonMarks(
    media: Media,
    is4k: boolean,
    missing: number[]
  ): Promise<void> {
    const column = missingColumn(is4k);
    for (const season of media.seasons ?? []) {
      if (!season[column] || missing.includes(season.seasonNumber)) {
        continue;
      }
      season[column] = null;
      await getRepository(Season).update(season.id, { [column]: null });
      logger.info(
        `Season ${season.seasonNumber} of the ${versionName(media, is4k)} [TMDB ID ${media.tmdbId}] is in the library again; it is no longer waiting to be marked removed.`,
        { label: 'AvailabilitySync' }
      );
    }
  }

  /** A version found again: it is no longer waiting to be marked removed. */
  private async foundAgain(media: Media, is4k: boolean): Promise<void> {
    forgetMaintainerrDeletion(media.mediaType, media.tmdbId);
    if (await this.clearMark(media, is4k)) {
      logger.info(
        `The ${versionName(media, is4k)} [TMDB ID ${media.tmdbId}] is in the library again; it is no longer waiting to be marked removed.`,
        { label: 'AvailabilitySync' }
      );
    }
  }

  /**
   * A version no server has (or, with `seasons`, those seasons of a show
   * that is there), marked removed when the run ends: at once when every
   * source agrees it is gone, otherwise once a later sync confirms it.
   */
  private queueRemoval(
    media: Media,
    is4k: boolean,
    checks: ServerCheck[],
    arr: ArrCheck,
    arrName: 'Radarr' | 'Sonarr',
    apply: (fresh: Media) => Promise<void>,
    seasons?: number[]
  ): void {
    // Maintainerr deleting it stands in for Radarr or Sonarr: it may only
    // unmonitor it there.
    const maintainerr =
      !seasons && deletedByMaintainerr(media.mediaType, media.tmdbId);
    const configured =
      arrName === 'Radarr'
        ? this.radarrServers.some((server) => server.is4k === is4k)
        : this.sonarrServers.some((server) => server.is4k === is4k);
    const servers = checks.map(
      (check) =>
        `${serverName(check.server)}: ${
          check.notes?.length ? check.notes.join('; ') : 'not found'
        }`
    );
    const why = [
      ...(seasons ? [`season(s) ${seasons.join(', ')}`] : []),
      ...servers,
      `${arrName}: ${configured ? arr.note : 'none set up for this version'}`,
      ...(maintainerr ? ['Maintainerr deleted it'] : []),
    ].join(' | ');
    const serversAgree = checks.every(
      (check) => !check.unsure && !check.errored
    );
    this.removals.push({
      media,
      is4k,
      seasons,
      agreed:
        serversAgree &&
        !arr.errored &&
        (seasons ? true : !arr.listed || maintainerr),
      libraries: [
        ...new Set(
          (this.libraryItems?.mediaId === media.id
            ? this.libraryItems.all
            : []
          ).map((row) => `${row.server}:${row.libraryId}`)
        ),
      ],
      heldLibraries: checks.flatMap((check) => check.heldLibraries ?? []),
      why,
      snapshot: '',
      apply,
    });
  }

  /** Library keys where most items checked by stored id answered 404. */
  private libraryLooksGone(key: string): boolean {
    const answers = this.libraryAnswers.get(key);
    return (
      !!answers &&
      answers.checked >= LIBRARY_MIN_TITLES &&
      answers.gone * 2 >= answers.checked
    );
  }

  /** The seasons a season removal is of. */
  private seasonsOf(removal: Removal): Season[] {
    return (removal.media.seasons ?? []).filter((season) =>
      removal.seasons?.includes(season.seasonNumber)
    );
  }

  /** What a removal is of, for messages. */
  private removalName(removal: Removal): string {
    const { media, is4k, seasons } = removal;
    return `${
      seasons ? `season(s) [${seasons.join(', ')}] of the ` : ''
    }${versionName(media, is4k)} [TMDB ID ${media.tmdbId}]`;
  }

  /**
   * Marks removed what this run found gone, unless the evidence is weak
   * (waits for a later sync), a library it was in looks unavailable, or so
   * many titles would go at once that a library-wide event is likelier.
   * `cancelled`: nothing is marked removed; what was found missing only gets
   * its missing mark.
   */
  private async settleRemovals(cancelled: boolean): Promise<void> {
    const now = Date.now();
    const markOf = (at: Date | null | undefined): number | undefined => {
      const time = at ? new Date(at).getTime() : undefined;
      return time && now - time < STALE_MARK_DAYS * DAY_MS ? time : undefined;
    };
    // A show's own mark; for seasons, their marks: missing since the latest.
    const since = (removal: Removal): number | undefined => {
      const column = missingColumn(removal.is4k);
      if (!removal.seasons) {
        return markOf(removal.media[column]);
      }
      const times = this.seasonsOf(removal).map((season) =>
        markOf(season[column])
      );
      return times.length && times.every((time) => time !== undefined)
        ? Math.max(...(times as number[]))
        : undefined;
    };
    const confirmed = (removal: Removal): boolean => {
      const missingSince = since(removal);
      return (
        missingSince !== undefined &&
        now - missingSince >= MISSING_GRACE_HOURS * HOUR_MS
      );
    };
    const waiting: { removal: Removal; reason: string }[] = [];
    let due: Removal[] = [];

    for (const removal of this.removals) {
      const missingSince = since(removal);
      const held = [
        ...removal.heldLibraries,
        ...removal.libraries
          .filter((key) => this.libraryLooksGone(key))
          .map(
            (key) =>
              `library ${key.split(':')[1]} on ${serverName(key.split(':')[0] as MediaServerKind)}`
          ),
      ];
      const heldTooLong =
        missingSince !== undefined &&
        now - missingSince >= LIBRARY_HOLD_DAYS * DAY_MS;
      if (cancelled) {
        waiting.push({ removal, reason: 'the sync was stopped' });
      } else if (held.length && !heldTooLong) {
        waiting.push({
          removal,
          reason: `${[...new Set(held)].join(', ')} looks unavailable in this sync`,
        });
      } else if (removal.agreed || confirmed(removal)) {
        due.push(removal);
      } else {
        waiting.push({
          removal,
          reason: `the evidence is not conclusive; a sync at least ${MISSING_GRACE_HOURS} hours after it went missing marks it removed if it is still gone`,
        });
      }
    }

    // Many titles going on first sight at once: hold them for a later sync.
    const firstSight = due.filter((removal) => !confirmed(removal));
    const titles = new Set(firstSight.map((removal) => removal.media.id));
    if (titles.size > MASS_REMOVAL_LIMIT) {
      logger.warn(
        `${titles.size} titles went missing from the library in one sync, more than the ${MASS_REMOVAL_LIMIT} marked removed at once; they are kept until a sync at least ${MISSING_GRACE_HOURS} hours later confirms it. Check the media server's libraries and storage.`,
        {
          label: 'AvailabilitySync',
          titles: firstSight.map((removal) => this.removalName(removal)),
        }
      );
      due = due.filter((removal) => !firstSight.includes(removal));
      for (const removal of firstSight) {
        waiting.push({
          removal,
          reason: 'too many titles went missing at once',
        });
      }
    }

    // A title waiting keeps its library items: they are how the next sync
    // knows which library it was in.
    const keepItems = new Set(waiting.map(({ removal }) => removal.media.id));

    for (const { removal, reason } of waiting) {
      const { media, is4k } = removal;
      const column = missingColumn(is4k);
      const missingSince = since(removal);
      if (!removal.seasons && missingSince === undefined) {
        media[column] = new Date(now);
        await getRepository(Media).update(media.id, {
          [column]: media[column],
        });
      }
      // Seasons wait on their own marks, not the show's.
      for (const season of removal.seasons ? this.seasonsOf(removal) : []) {
        if (markOf(season[column]) === undefined) {
          season[column] = new Date(now);
          await getRepository(Season).update(season.id, {
            [column]: season[column],
          });
        }
      }
      logger.info(
        `The ${this.removalName(removal)} was not found, but is not marked removed yet: ${reason}. Missing since ${new Date(
          missingSince ?? now
        ).toISOString()}.`,
        { label: 'AvailabilitySync', why: removal.why }
      );
    }

    // Each title read again: a scan may have changed it since it was
    // checked, and what was decided then no longer holds.
    const byTitle = new Map<number, Removal[]>();
    for (const removal of due) {
      byTitle.set(removal.media.id, [
        ...(byTitle.get(removal.media.id) ?? []),
        removal,
      ]);
    }
    for (const [mediaId, removals] of byTitle) {
      const fresh = await getRepository(Media).findOne({
        where: { id: mediaId },
        relations: { seasons: true },
      });
      if (
        !fresh ||
        removals.some((removal) => this.snapshot(fresh) !== removal.snapshot)
      ) {
        logger.info(
          `The ${removals.map((removal) => this.removalName(removal)).join(' and ')} changed since this sync checked it (a scan found it?); it is checked again next time.`,
          { label: 'AvailabilitySync' }
        );
        continue;
      }
      for (const removal of removals) {
        logger.info(
          `Marking the ${this.removalName(removal)} removed from the library: ${
            removal.agreed
              ? 'every server agrees it is gone'
              : `still missing since ${new Date(since(removal)!).toISOString()}`
          }.`,
          { label: 'AvailabilitySync', why: removal.why }
        );
        await removal.apply(fresh);
      }
    }

    if (!cancelled) {
      for (const { mediaId, server, itemId } of this.forgotten) {
        if (!keepItems.has(mediaId)) {
          await getRepository(MediaLibraryItem).delete({
            mediaId,
            server,
            itemId,
          });
        }
      }
    }
    this.removals = [];
    this.forgotten = [];
  }

  /**
   * Saves the sync's changes to a title. Server ids are left out unless the
   * sync cleared them (`clearing`): writing back the copy read before would
   * restore ids of a server removed since.
   */
  private async saveTitle(
    media: Media,
    clearing: ReturnType<typeof serverIdColumns> = []
  ): Promise<void> {
    const kept = serverIdColumns()
      .filter((column) => !clearing.includes(column))
      .map((column) => [column, media[column]] as const);
    // Undefined columns aren't written.
    for (const [column] of kept) {
      (media as unknown as Record<string, unknown>)[column] = undefined;
    }
    try {
      await getRepository(Media).save(media);
    } finally {
      for (const [column, value] of kept) {
        (media as unknown as Record<string, unknown>)[column] = value;
      }
    }
  }

  private async *loadAvailableMediaPaginated(pageSize: number) {
    let lastId = 0;
    const mediaRepository = getRepository(Media);
    const whereOptions = [
      { status: MediaStatus.AVAILABLE },
      { status: MediaStatus.PARTIALLY_AVAILABLE },
      { status4k: MediaStatus.AVAILABLE },
      { status4k: MediaStatus.PARTIALLY_AVAILABLE },
      { seasons: { status: MediaStatus.AVAILABLE } },
      { seasons: { status: MediaStatus.PARTIALLY_AVAILABLE } },
      { seasons: { status4k: MediaStatus.AVAILABLE } },
      { seasons: { status4k: MediaStatus.PARTIALLY_AVAILABLE } },
    ];

    let page: Pick<Media, 'id'>[];

    // Page by id, not offset: titles marked deleted leave the set, and an
    // offset would skip as many others. Only ids: a condition on seasons
    // also drops the seasons that don't meet it from the title, and saving
    // the title would then detach them. Each title is read as it is checked.
    do {
      page = await mediaRepository.find({
        select: { id: true },
        where: whereOptions.map((where) => ({
          ...where,
          mediaType: In(VIDEO_MEDIA_TYPES),
          id: MoreThan(lastId),
        })),
        loadEagerRelations: false,
        order: { id: 'ASC' },
        take: pageSize,
      });
      for (const { id } of page) {
        lastId = id;
        const media = await mediaRepository.findOne({ where: { id } });
        if (media) yield media;
      }
    } while (page.length > 0);
  }

  /**
   * Sets up a server client and checks it answers; false (reason logged) if
   * not.
   */
  private async connect(server: MediaServerKind): Promise<boolean> {
    if (server === 'plex') {
      // Plex uses the owner's Plex token.
      const admin = await getRepository(User).findOne({
        select: { id: true, plexToken: true },
        where: { id: 1 },
      });
      // Without Plex, every title Radarr and Sonarr lack would look deleted.
      if (!admin?.plexToken) {
        logger.error('Plex admin is not configured.', {
          label: 'AvailabilitySync',
        });
        return false;
      }

      const client = new PlexAPI({ plexToken: admin.plexToken });
      try {
        await client.getStatus();
      } catch (e) {
        logger.error('Sync interrupted: Plex cannot be reached.', {
          label: 'AvailabilitySync',
          errorMessage: e.message,
        });
        return false;
      }
      this.plexClient = client;
      return true;
    }

    // Silo uses its API key; it must speak the API Seerr AI knows. One that
    // answers in another API major is left out: its titles are kept as they
    // are while the other servers are checked. One that can't be reached
    // stops the sync, as any server does.
    if (server === 'silo') {
      const client = siloClient();
      try {
        await recordSiloInfo(await client.getCompatibleInfo());
      } catch (e) {
        if (e instanceof SiloIncompatibleError) {
          logger.warn(
            `${e.message} Its titles are kept as they are; the other servers are checked.`,
            { label: 'AvailabilitySync' }
          );
          this.silo = undefined;
          return true;
        }
        logger.error('Sync interrupted: Silo cannot be reached.', {
          label: 'AvailabilitySync',
          errorMessage: e instanceof Error ? e.message : String(e),
        });
        return false;
      }
      this.silo = new SiloAvailability(
        client,
        this.enable4kMovie,
        this.enable4kShow
      );
      return true;
    }

    // Jellyfin and Emby use their API key, as their admin (jellyfinAdmin).
    const name = serverName(server);
    const admin = await jellyfinAdmin(server);
    if (!admin) {
      logger.error(`${name} admin is not configured.`, {
        label: 'AvailabilitySync',
      });
      return false;
    }

    const client = new JellyfinAPI(
      hostnameFor(server),
      jellyfinFamily(server).apiKey,
      admin.deviceId,
      server
    );
    client.setUserId(admin.userId);

    try {
      await client.getSystemInfo();
    } catch (e) {
      logger.error(`Sync interrupted: ${name} cannot be reached.`, {
        label: 'AvailabilitySync',
        status: e.statusCode,
        error: e.name,
        errorMessage: e.errorCode,
      });
      return false;
    }
    this.jellyfinClients[server] = client;
    return true;
  }

  /** What each connected server says about one version of a title. */
  private async checkServers(
    media: Media,
    is4k: boolean
  ): Promise<ServerCheck[]> {
    const checks: ServerCheck[] = [];
    for (const server of this.servers) {
      checks.push(
        server === 'plex'
          ? await this.mediaExistsInPlex(media, is4k)
          : server === 'silo'
            ? await this.mediaExistsInSilo(media, is4k)
            : await this.mediaExistsInJellyfin(server, media, is4k)
      );
    }
    return checks;
  }

  /**
   * Clears a server's id for a version it lost but another server still has,
   * so the title page offers no dead Play button. The title stays available;
   * the server's next scan restores the id if the title returns. A server that
   * still has it in another library links that item instead.
   */
  private async clearStaleIds(
    media: Media,
    is4k: boolean,
    checks: ServerCheck[]
  ): Promise<void> {
    const holders = checks.filter((check) => check.exists);
    if (!holders.length) {
      return;
    }
    for (const { server, liveId } of checks.filter((check) => check.gone)) {
      const column = MEDIA_ID[server][is4k ? 1 : 0];
      if (!media[column]) {
        continue;
      }
      // Still in another library: link that item instead.
      media[column] = liveId ?? null;
      await getRepository(Media).update(media.id, { [column]: liveId ?? null });
      if (liveId) {
        logger.info(
          `${serverName(server)} no longer has the ${is4k ? '4K' : 'non-4K'} ${
            media.mediaType === 'movie' ? 'movie' : 'show'
          } [TMDB ID ${media.tmdbId}] in one library; it now links to the copy in another.`,
          { label: 'AvailabilitySync' }
        );
        continue;
      }
      logger.info(
        `${serverName(server)} no longer has the ${is4k ? '4K' : 'non-4K'} ${
          media.mediaType === 'movie' ? 'movie' : 'show'
        } [TMDB ID ${media.tmdbId}]; its link there is removed. It is still on ${holders
          .map((check) => serverName(check.server))
          .join(', ')}.`,
        { label: 'AvailabilitySync' }
      );
    }
  }

  /** Connected server names, for messages. */
  private serverNames(): string {
    return this.servers.map(serverName).join(', ');
  }

  /**
   * Marks a version deleted. `listed`: Radarr or Sonarr still has the title
   * (with no files), so an approved request for it is still on its way.
   */
  private async mediaUpdater(
    media: Media,
    is4k: boolean,
    listed = false
  ): Promise<void> {
    try {
      // An approved request still in flight keeps the external metadata.
      let isMediaProcessing = false;

      const requestRepository = getRepository(MediaRequest);

      const requests = await requestRepository
        .createQueryBuilder('request')
        .leftJoinAndSelect('request.media', 'media')
        .where('(media.id = :id)', {
          id: media.id,
        })
        .andWhere(
          '(request.is4k = :is4k AND request.status = :requestStatus)',
          {
            requestStatus: MediaRequestStatus.APPROVED,
            is4k: is4k,
          }
        )
        .getMany();

      // Only a title Radarr or Sonarr had (a stored id) and no longer has is
      // known to be gone there; one never sent stays as it was.
      const wasSent =
        !!media[is4k ? 'externalServiceId4k' : 'externalServiceId'];
      if (requests.length && (listed || !wasSent)) {
        isMediaProcessing = true;
      } else if (requests.length) {
        // Gone from Radarr or Sonarr too: nothing more will arrive. What was
        // on its way counts as deleted with the rest, which closes its
        // requests (MediaSubscriber), so the title can be requested again.
        for (const season of media.seasons ?? []) {
          const column = is4k ? 'status4k' : 'status';
          if (
            season[column] === MediaStatus.PROCESSING ||
            season[column] === MediaStatus.PENDING
          ) {
            season[column] = MediaStatus.DELETED;
          }
        }
      }

      // Mark this version deleted; clear its columns unless processing. Radarr
      // or Sonarr still listing it keeps its link there, so the title page
      // doesn't say it isn't in Sonarr when it is.
      media[is4k ? 'status4k' : 'status'] = MediaStatus.DELETED;
      media[missingColumn(is4k)] = null;
      await recordMediaDeletion(media.tmdbId, media.mediaType);
      const keepArr = isMediaProcessing || listed;
      media[is4k ? 'serviceId4k' : 'serviceId'] = keepArr
        ? media[is4k ? 'serviceId4k' : 'serviceId']
        : null;
      media[is4k ? 'externalServiceId4k' : 'externalServiceId'] = keepArr
        ? media[is4k ? 'externalServiceId4k' : 'externalServiceId']
        : null;
      media[is4k ? 'externalServiceSlug4k' : 'externalServiceSlug'] = keepArr
        ? media[is4k ? 'externalServiceSlug4k' : 'externalServiceSlug']
        : null;
      // Gone from every server: clear all their ids.
      const clearing = isMediaProcessing
        ? []
        : MEDIA_SERVER_KINDS.map((kind) => MEDIA_ID[kind][is4k ? 1 : 0]);
      for (const column of clearing) {
        media[column] = null;
      }
      logger.debug(
        `The ${is4k ? '4K' : 'non-4K'} ${
          media.mediaType === 'movie' ? 'movie' : 'show'
        } [TMDB ID ${media.tmdbId}] was not found in any ${
          media.mediaType === 'movie' ? 'Radarr' : 'Sonarr'
        } instance or on ${this.serverNames()}. Status will be changed to deleted.`,
        { label: 'AvailabilitySync' }
      );

      await this.saveTitle(media, clearing);
    } catch (ex) {
      logger.warn(
        `Failure updating the ${is4k ? '4K' : 'non-4K'} ${
          media.mediaType === 'tv' ? 'show' : 'movie'
        } [TMDB ID ${media.tmdbId}].`,
        {
          errorMessage: ex.message,
          label: 'AvailabilitySync',
        }
      );
    }
  }

  private async seasonUpdater(
    media: Media,
    seasons: Map<number, boolean>,
    is4k: boolean
  ): Promise<void> {
    // Seasons that no longer exist.
    const seasonsPendingRemoval = new Map(
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      [...seasons].filter(([_, exists]) => !exists)
    );
    const seasonKeys = [...seasonsPendingRemoval.keys()];
    // Specials can still be marked DELETED below, but don't demote the show.
    const nonSpecialSeasonKeys = seasonKeys.filter((key) => key !== 0);

    try {
      const removed: number[] = [];
      for (const mediaSeason of media.seasons) {
        if (
          seasonsPendingRemoval.has(mediaSeason.seasonNumber) &&
          (mediaSeason[is4k ? 'status4k' : 'status'] ===
            MediaStatus.AVAILABLE ||
            mediaSeason[is4k ? 'status4k' : 'status'] ===
              MediaStatus.PARTIALLY_AVAILABLE)
        ) {
          mediaSeason[is4k ? 'status4k' : 'status'] = MediaStatus.DELETED;
          mediaSeason[missingColumn(is4k)] = null;
          removed.push(mediaSeason.seasonNumber);
        }
      }
      if (removed.length) {
        logger.info(
          `Marking season(s) [${removed.join(', ')}] of the ${versionName(
            media,
            is4k
          )} [TMDB ID ${media.tmdbId}] removed from the library: no episode files on ${this.serverNames()} (by its stored items or its ids) or in Sonarr.`,
          { label: 'AvailabilitySync' }
        );
      }

      if (
        nonSpecialSeasonKeys.length > 0 &&
        media[is4k ? 'status4k' : 'status'] === MediaStatus.AVAILABLE
      ) {
        media[is4k ? 'status4k' : 'status'] = MediaStatus.PARTIALLY_AVAILABLE;
        logger.debug(
          `Marking the ${
            is4k ? '4K' : 'non-4K'
          } show [TMDB ID ${media.tmdbId}] as PARTIALLY_AVAILABLE because season(s) [${nonSpecialSeasonKeys}] was not found in any ${
            media.mediaType === 'tv' ? 'Sonarr' : 'Radarr'
          } instance or on ${this.serverNames()}.`,
          { label: 'AvailabilitySync' }
        );
      }

      media.lastSeasonChange = new Date();
      await this.saveTitle(media);
    } catch (ex) {
      logger.debug(
        `Failure updating the ${
          is4k ? '4K' : 'non-4K'
        } season(s) [${seasonKeys}], TMDB ID ${media.tmdbId}.`,
        {
          errorMessage: ex.message,
          label: 'AvailabilitySync',
        }
      );
    }
  }

  /** The Radarr or Sonarr servers of a version, the one it is linked to first. */
  private arrServers<T extends RadarrSettings | SonarrSettings>(
    servers: T[],
    media: Media,
    is4k: boolean
  ): T[] {
    const linked = media[is4k ? 'serviceId4k' : 'serviceId'];
    return servers
      .filter((server) => server.is4k === is4k)
      .sort((a, b) => Number(b.id === linked) - Number(a.id === linked));
  }

  /**
   * Whether a Radarr server of this version has the movie with its file
   * (`exists`), or at all (`listed`). A stored id that is gone is looked up
   * again by TMDB id, so a movie removed and added again is found.
   */
  private async mediaExistsInRadarr(
    media: Media,
    is4k: boolean
  ): Promise<ArrCheck> {
    let existsInRadarr = false;
    let listed = false;
    let errored = false;
    const notes: string[] = [];

    const hasSameServerInBothModes = this.radarrServers.some((a) =>
      this.radarrServers.some(
        (b) =>
          a.is4k !== b.is4k && a.hostname === b.hostname && a.port === b.port
      )
    );

    // The movie exists if any Radarr server of this version has it.
    const storedId = is4k ? media.externalServiceId4k : media.externalServiceId;
    for (const server of this.arrServers(this.radarrServers, media, is4k)) {
      const radarrAPI = new RadarrAPI({
        apiKey: server.apiKey,
        url: RadarrAPI.buildUrl(server, '/api/v3'),
      });

      try {
        let radarr: RadarrMovie | undefined;

        if (storedId) {
          radarr = await radarrAPI
            .getMovie({ id: storedId })
            .catch(async (e: Error) => {
              if (!notFound(e)) {
                throw e;
              }
              return this.relinked(media, is4k, server.id, !listed, () =>
                radarrAPI.getMovieByTmdbId(media.tmdbId)
              );
            });
        }

        if (radarr && radarr.tmdbId !== media.tmdbId) {
          notes.push(`${server.name}: not listed`);
          continue;
        }
        if (radarr) {
          listed = true;
        }
        notes.push(
          `${server.name}: ${
            !radarr
              ? 'not listed'
              : radarr.hasFile
                ? 'has its file'
                : 'listed without a file'
          }`
        );

        if (radarr && radarr.hasFile) {
          const resolution =
            radarr?.movieFile?.mediaInfo?.resolution?.split('x');
          const is4kMovie =
            resolution?.length === 2 && Number(resolution[0]) >= 2000;

          if (hasSameServerInBothModes && resolution?.length === 2) {
            // One server for both: tell versions apart by resolution.
            existsInRadarr = is4k ? is4kMovie : !is4kMovie;
          } else {
            // Dedicated server with a file: it counts.
            existsInRadarr = true;
          }
        }
      } catch (ex) {
        if (!notFound(ex)) {
          existsInRadarr = true;
          listed = true;
          errored = true;
          notes.push(`${server.name}: could not answer (${ex.message})`);
          logger.debug(
            `Failure retrieving the ${is4k ? '4K' : 'non-4K'} movie [TMDB ID ${
              media.tmdbId
            }] from Radarr.`,
            {
              errorMessage: ex.message,
              label: 'AvailabilitySync',
            }
          );
        } else {
          notes.push(`${server.name}: not listed`);
        }
      }

      if (existsInRadarr) break;
    }

    return {
      exists: existsInRadarr,
      listed,
      note: notes.join(', ') || 'not listed',
      errored,
    };
  }

  /**
   * A title whose stored Radarr/Sonarr id is gone, looked up by its own id:
   * if it was removed and added again, it is used, and linked under its new
   * id (`link`) unless another server still has it under the stored one.
   */
  private async relinked<T extends { id?: number; titleSlug?: string }>(
    media: Media,
    is4k: boolean,
    serverId: number,
    link: boolean,
    lookup: () => Promise<T>
  ): Promise<T | undefined> {
    // Not found is an answer ("Series not found", "Movie not found" or a
    // 404); any other failure, such as a refused connection, is not.
    const found = await lookup().catch((e: Error) => {
      if (notFound(e) || /not found/i.test(e.message)) {
        return undefined;
      }
      throw e;
    });
    if (!found?.id) {
      return undefined;
    }
    if (!link) {
      return found;
    }
    // An id only means something with the server it is on.
    const linked: Partial<Media> = is4k
      ? {
          serviceId4k: serverId,
          externalServiceId4k: found.id,
          externalServiceSlug4k: found.titleSlug,
        }
      : {
          serviceId: serverId,
          externalServiceId: found.id,
          externalServiceSlug: found.titleSlug,
        };
    Object.assign(media, linked);
    await getRepository(Media).update(media.id, linked);
    logger.info(
      `Found the ${is4k ? '4K' : 'non-4K'} ${
        media.mediaType === 'movie' ? 'movie' : 'show'
      } [TMDB ID ${media.tmdbId}] again under a new id.`,
      { label: 'AvailabilitySync' }
    );
    return found;
  }

  /**
   * For a version with no Radarr or Sonarr link: whether one of them has it
   * anyway, looked up by the title's own id (and linked if so). Undefined
   * when it is linked, which the regular check covers. Asked only for a
   * title no media server has, as the lookup is slow.
   */
  private async unlinkedArr(
    media: Media,
    is4k: boolean
  ): Promise<ArrCheck | undefined> {
    if (media[is4k ? 'externalServiceId4k' : 'externalServiceId']) {
      return undefined;
    }
    const notes: string[] = [];
    let listed = false;
    const movie = media.mediaType === 'movie';
    for (const server of this.arrServers<RadarrSettings | SonarrSettings>(
      movie ? this.radarrServers : this.sonarrServers,
      media,
      is4k
    )) {
      try {
        if (movie) {
          const radarr = await this.relinked(
            media,
            is4k,
            server.id,
            !listed,
            () =>
              new RadarrAPI({
                apiKey: server.apiKey,
                url: RadarrAPI.buildUrl(server, '/api/v3'),
              }).getMovieByTmdbId(media.tmdbId)
          );
          if (radarr) {
            listed = true;
            if (radarr.hasFile) {
              notes.push(`${server.name}: has its file`);
              return { exists: true, listed, note: notes.join(', ') };
            }
          }
          notes.push(
            `${server.name}: ${radarr ? 'listed without a file' : 'not listed'}`
          );
        } else {
          const tvdbId = media.tvdbId;
          if (tvdbId == null) {
            continue;
          }
          const sonarr = await this.relinked(
            media,
            is4k,
            server.id,
            !listed,
            () =>
              new SonarrAPI({
                apiKey: server.apiKey,
                url: SonarrAPI.buildUrl(server, '/api/v3'),
              }).getSeriesByTvdbId(tvdbId)
          );
          const files = sonarr?.statistics?.episodeFileCount ?? 0;
          if (sonarr) {
            listed = true;
            if (files > 0) {
              notes.push(`${server.name}: has ${files} episode file(s)`);
              return { exists: true, listed, note: notes.join(', ') };
            }
          }
          notes.push(
            `${server.name}: ${sonarr ? 'listed with no episode files' : 'not listed'}`
          );
        }
      } catch (e) {
        // Can't tell: keep the title, as for any Radarr or Sonarr error.
        notes.push(
          `${server.name}: could not answer (${e instanceof Error ? e.message : String(e)})`
        );
        return {
          exists: true,
          listed: true,
          note: notes.join(', '),
          errored: true,
        };
      }
    }
    return { exists: false, listed, note: notes.join(', ') || 'not listed' };
  }

  private async mediaExistsInSonarr(
    media: Media,
    is4k: boolean
  ): Promise<{
    existsInSonarr: boolean;
    listed: boolean;
    note: string;
    errored: boolean;
    seasonsMap: Map<number, boolean>;
  }> {
    let existsInSonarr = false;
    let listed = false;
    let errored = false;
    const notes: string[] = [];
    // The available seasons a Sonarr server has files of.
    const seasonsMap: Map<number, boolean> = new Map();
    const available = [...this.keptSeasons(media, is4k).keys()];

    // The series exists if any Sonarr server of this version has it.
    const storedId = is4k ? media.externalServiceId4k : media.externalServiceId;
    for (const server of this.arrServers(this.sonarrServers, media, is4k)) {
      const sonarrAPI = new SonarrAPI({
        apiKey: server.apiKey,
        url: SonarrAPI.buildUrl(server, '/api/v3'),
      });

      try {
        let sonarr: SonarrSeries | undefined;

        if (storedId) {
          sonarr = await sonarrAPI
            .getSeriesById(storedId)
            .catch(async (e: Error) => {
              if (!notFound(e) || media.tvdbId == null) {
                throw e;
              }
              const tvdbId = media.tvdbId;
              return this.relinked(media, is4k, server.id, !listed, () =>
                sonarrAPI.getSeriesByTvdbId(tvdbId)
              );
            });
        }

        if (sonarr && media.tvdbId != null && sonarr.tvdbId !== media.tvdbId) {
          notes.push(`${server.name}: not listed`);
          continue;
        }
        const files = sonarr?.statistics?.episodeFileCount ?? 0;
        notes.push(
          `${server.name}: ${
            !sonarr
              ? 'not listed'
              : files > 0
                ? `has ${files} episode file(s)`
                : 'listed with no episode files'
          }`
        );

        if (sonarr) {
          listed = true;
          if (files > 0) {
            existsInSonarr = true;
          }
          for (const { seasonNumber, statistics } of sonarr.seasons ?? []) {
            if (
              (statistics?.episodeFileCount ?? 0) > 0 &&
              available.includes(seasonNumber)
            ) {
              seasonsMap.set(seasonNumber, true);
            }
          }
        }
      } catch (ex) {
        if (!notFound(ex)) {
          existsInSonarr = true;
          listed = true;
          errored = true;
          notes.push(`${server.name}: could not answer (${ex.message})`);
          logger.debug(
            `Failure retrieving the ${is4k ? '4K' : 'non-4K'} show [TMDB ID ${
              media.tmdbId
            }] from Sonarr.`,
            {
              errorMessage: ex.message,
              label: 'AvailabilitySync',
            }
          );
        }
      }
    }

    return {
      existsInSonarr,
      listed,
      note: notes.join(', ') || 'not listed',
      errored,
      // One couldn't answer: its seasons are kept, as the show is.
      seasonsMap: errored ? this.keptSeasons(media, is4k) : seasonsMap,
    };
  }

  /**
   * A title's item ids on a server for one version: the stored id first,
   * then the items the scans found in its other libraries. A show can sit in
   * several libraries, say seasons 1 and 2 in a 1080p library and season 3 in
   * a 4K one, each with its own item, while the id column holds only one.
   */
  private async itemIds(
    server: MediaServerKind,
    media: Media,
    is4k: boolean
  ): Promise<string[]> {
    if (this.libraryItems?.mediaId !== media.id) {
      const rows = await getRepository(MediaLibraryItem).find({
        select: { server: true, is4k: true, itemId: true, libraryId: true },
        where: { mediaId: media.id },
      });
      this.libraryItems = { mediaId: media.id, rows, all: [...rows] };
    }
    const stored = media[MEDIA_ID[server][is4k ? 1 : 0]];
    const found = this.libraryItems.rows
      .filter((row) => row.server === server && row.is4k === is4k)
      .map((row) => row.itemId);
    return [...new Set([...(stored ? [stored] : []), ...found])];
  }

  /**
   * A server has no such item any more: the title is no longer in that
   * library. The library's next full scan would forget it too.
   */
  private async forgetItem(
    server: MediaServerKind,
    media: Media,
    itemId: string
  ): Promise<void> {
    if (this.libraryItems?.mediaId === media.id) {
      this.libraryItems.rows = this.libraryItems.rows.filter(
        (row) => row.server !== server || row.itemId !== itemId
      );
    }
    // Forgotten when the run ends, unless the title waits on a library that
    // looks unavailable: its items there are how the next sync knows.
    this.forgotten.push({ mediaId: media.id, server, itemId });
  }

  /**
   * Whether one Plex item holds this version of a title. Throws when Plex
   * can't answer for it; a 404 means the item is gone. Caches the show's
   * seasons for seasonExistsInPlex. `strict`, for an item a lookup found
   * rather than one a scan linked: only files of this version count, and an
   * item whose version can't be told doesn't.
   */
  private async plexItemHas(
    media: Media,
    ratingKey: string,
    is4k: boolean,
    strict = false
  ): Promise<boolean | 'another' | undefined> {
    const plexMedia = await this.plexClient?.getMetadata(ratingKey);

    // Matched to another title since (a re-match, or Fix Match): judged by
    // the ids of a movie or show item, never an episode's (a HAMA movie).
    if (
      plexMedia &&
      plexMedia.type === (media.mediaType === 'movie' ? 'movie' : 'show') &&
      namesAnotherTitle(
        titleIds(media),
        plexItemIds(plexMedia as unknown as PlexLibraryItem)
      ) === true
    ) {
      return 'another';
    }

    if (media.mediaType === 'tv') {
      this.plexSeasonsCache[ratingKey] =
        await this.plexClient?.getChildrenMetadata(ratingKey);
    }

    // An answer with nothing in it (Plex mid-scan, or a library being
    // refreshed) says nothing: a gone item is a 404.
    if (!plexMedia) {
      return undefined;
    }

    if (media.mediaType === 'movie') {
      // A movie item can hold 1080p and 4K versions; it counts for the
      // version it has.
      if (!plexMedia.Media?.length) {
        return strict ? undefined : true;
      }
      return is4k
        ? plexMedia.Media.some((mediaItem) => (mediaItem.width ?? 0) >= 2000)
        : !this.enable4kMovie ||
            plexMedia.Media.some((mediaItem) => (mediaItem.width ?? 0) < 2000);
    }

    // A show's version is its episodes'. With no 4K kept apart, any show
    // item is the non-4K one.
    if (!is4k && (!this.enable4kShow || !strict)) {
      return true;
    }
    return (
      (await this.plexShowHas(ratingKey, is4k)) ?? (strict ? undefined : true)
    );
  }

  /**
   * Whether a Plex show item has an episode of this version (4K: 2000 pixels
   * wide or more). Undefined when that can't be told: no episode could be
   * read, or a season couldn't.
   */
  private async plexShowHas(
    ratingKey: string,
    is4k: boolean
  ): Promise<boolean | undefined> {
    const seasons = this.plexSeasonsCache[ratingKey];
    if (!seasons?.length) {
      return undefined;
    }
    let verified = false;
    let failed = false;
    for (const season of seasons) {
      try {
        const episodes = await this.plexClient?.getChildrenMetadata(
          season.ratingKey
        );
        const widths =
          episodes?.flatMap((episode) =>
            (episode.Media ?? []).map((mediaItem) => mediaItem.width ?? 0)
          ) ?? [];
        if (widths.length) {
          verified = true;
        }
        if (widths.some((width) => (is4k ? width >= 2000 : width < 2000))) {
          return true;
        }
      } catch {
        // Can't fetch this season's episodes: check the others.
        failed = true;
      }
    }
    return verified && !failed ? false : undefined;
  }

  private async mediaExistsInPlex(
    media: Media,
    is4k: boolean
  ): Promise<ServerCheck> {
    const stored = media[is4k ? 'ratingKey4k' : 'ratingKey'];
    // Items Plex answered for, to check seasons in.
    const answered: string[] = [];
    const notes: string[] = [];
    let existsInPlex = false;
    // Found by an answer, not kept for want of one.
    let firm = false;
    let gone = false;
    let liveId: string | undefined;
    let preventSeasonSearch = false;

    // Found in any library: exists, so no removal.
    const itemIds = await this.itemIds('plex', media, is4k);
    for (const ratingKey of itemIds) {
      const library = this.libraryOf('plex', media, ratingKey);
      try {
        const has = await this.plexItemHas(media, ratingKey, is4k);
        if (has === undefined) {
          // An empty answer: keep it, as for any Plex error.
          notes.push(`item ${ratingKey} answered empty`);
          existsInPlex = true;
          preventSeasonSearch = true;
          continue;
        }
        this.countAnswer(library, false);
        if (has === 'another') {
          // Plex matched this item to another title since: it is not this
          // title's any more.
          notes.push(`item ${ratingKey} now holds another title`);
          gone ||= ratingKey === stored;
          await this.forgetItem('plex', media, ratingKey);
          continue;
        }
        if (has) {
          existsInPlex = true;
          firm = true;
          liveId ??= ratingKey;
        } else {
          notes.push(`item ${ratingKey} has no ${is4k ? '4K' : 'non-4K'} copy`);
        }
        answered.push(ratingKey);
      } catch (ex) {
        if (notFound(ex)) {
          this.countAnswer(library, true);
          notes.push(`404 on item ${ratingKey}`);
          gone ||= ratingKey === stored;
          await this.forgetItem('plex', media, ratingKey);
        } else {
          existsInPlex = true;
          preventSeasonSearch = true;
          logger.debug(
            `Failure retrieving the ${is4k ? '4K' : 'non-4K'} ${
              media.mediaType === 'tv' ? 'show' : 'movie'
            } [TMDB ID ${media.tmdbId}] from Plex.`,
            {
              errorMessage: ex.message,
              label: 'AvailabilitySync',
            }
          );
        }
      }
    }
    if (!itemIds.length) {
      notes.push('no item linked');
    }

    // Plex couldn't answer for the show (non-404 error): keep seasons as
    // they are. Otherwise every season reads as gone, and those Sonarr has
    // no files for would be marked deleted.
    let seasonsMap = preventSeasonSearch
      ? this.keptSeasons(media, is4k)
      : await this.plexSeasons(media, is4k, answered);

    // Not where its ids say (or a season isn't): Plex may have it under
    // another item. Look it up by its own ids, for a version it has.
    let unsure = false;
    let heldLibraries: string[] = [];
    if (
      !preventSeasonSearch &&
      this.versionPresent(media, is4k) &&
      (!existsInPlex || this.seasonMissing(media, is4k, seasonsMap))
    ) {
      const lookup = await this.lookUp('plex', media);
      // A show listed without a single season says nothing about them.
      unsure =
        this.lookupUnsure(lookup) ||
        (media.mediaType === 'tv' &&
          answered.some((id) => !this.plexSeasonsCache[id]?.length));
      heldLibraries = lookup.held;
      let found = false;
      for (const item of lookup.items) {
        if (
          answered.includes(item.itemId) ||
          this.otherVersionsItem('plex', media, is4k, item.itemId)
        ) {
          continue;
        }
        if (itemIds.includes(item.itemId)) {
          this.stillListed('plex', media, item.itemId, notes);
          existsInPlex = true;
          preventSeasonSearch = true;
          gone &&= item.itemId !== stored;
          continue;
        }
        try {
          const has = await this.plexItemHas(media, item.itemId, is4k, true);
          if (has === undefined) {
            // Its version can't be told yet (no episodes read): its "not
            // found" is no answer.
            unsure = true;
            continue;
          }
          if (has !== true) {
            continue;
          }
        } catch (ex) {
          if (!notFound(ex)) {
            // Can't tell: keep it, as for any Plex error.
            existsInPlex = true;
            preventSeasonSearch = true;
          }
          continue;
        }
        found = true;
        existsInPlex = true;
        firm = true;
        answered.push(item.itemId);
        const replace = !liveId;
        await this.relink('plex', media, is4k, item, replace);
        if (replace) {
          liveId = item.itemId;
          gone = false;
        }
      }
      notes.push(this.lookupNote(lookup, found));
      if (found || preventSeasonSearch) {
        seasonsMap = preventSeasonSearch
          ? this.keptSeasons(media, is4k)
          : await this.plexSeasons(media, is4k, answered);
      }
    }

    const check: ServerCheck = {
      server: 'plex',
      exists: existsInPlex,
      gone,
      ...(gone && liveId ? { liveId } : {}),
      notes,
      unsure,
      heldLibraries,
      errored: existsInPlex && !firm,
    };

    return media.mediaType === 'tv' ? { ...check, seasonsMap } : check;
  }

  /**
   * An item whose own id answered "gone" is in its library's listing all the
   * same: the server contradicts itself, so it is kept for this sync.
   */
  private stillListed(
    server: MediaServerKind,
    media: Media,
    itemId: string,
    notes: string[]
  ): void {
    notes.push(`item ${itemId} is listed all the same`);
    this.forgotten = this.forgotten.filter(
      (item) =>
        item.mediaId !== media.id ||
        item.server !== server ||
        item.itemId !== itemId
    );
  }

  /** What a lookup by a title's ids found, for the log. */
  private lookupNote(
    lookup: { error?: string; searched: number; unmatched: number },
    found: boolean
  ): string {
    if (found) {
      return 'found by its ids under another item';
    }
    if (lookup.error) {
      return `looking it up by its ids failed (${lookup.error})`;
    }
    if (!lookup.searched) {
      return 'no enabled library to look it up in';
    }
    return `not found by its ids in ${lookup.searched} ${
      lookup.searched === 1 ? 'library' : 'libraries'
    }${
      lookup.unmatched
        ? `, which hold ${lookup.unmatched} item(s) without ids it could be`
        : ''
    }`;
  }

  /**
   * Whether a lookup's "not found" can't be relied on: a library couldn't
   * be read, none was searched, or one holds items without ids.
   */
  private lookupUnsure(lookup: {
    error?: string;
    searched: number;
    unmatched: number;
  }): boolean {
    return !!lookup.error || !lookup.searched || lookup.unmatched > 0;
  }

  /**
   * Whether an item is linked as the title's other version (non-4K for 4K):
   * a lookup finds both, and only the item's own files tell them apart.
   */
  private otherVersionsItem(
    server: MediaServerKind,
    media: Media,
    is4k: boolean,
    itemId: string
  ): boolean {
    const split =
      media.mediaType === 'movie' ? this.enable4kMovie : this.enable4kShow;
    if (split) {
      // Told apart by its files: plexItemHas and jellyfinItemHas check.
      return false;
    }
    return (
      media[MEDIA_ID[server][is4k ? 0 : 1]] === itemId ||
      (this.libraryItems?.mediaId === media.id &&
        this.libraryItems.rows.some(
          (row) =>
            row.server === server && row.is4k !== is4k && row.itemId === itemId
        ))
    );
  }

  /** The available seasons of a version, all kept as they are. */
  private keptSeasons(media: Media, is4k: boolean): Map<number, boolean> {
    return new Map(
      (media.seasons ?? [])
        .filter(
          (season) =>
            season[is4k ? 'status4k' : 'status'] === MediaStatus.AVAILABLE ||
            season[is4k ? 'status4k' : 'status'] ===
              MediaStatus.PARTIALLY_AVAILABLE
        )
        .map((season) => [season.seasonNumber, true])
    );
  }

  /** Whether a show's version has an available season the map lacks. */
  private seasonMissing(
    media: Media,
    is4k: boolean,
    seasonsMap: Map<number, boolean>
  ): boolean {
    return (
      media.mediaType === 'tv' &&
      [...this.keptSeasons(media, is4k).keys()].some(
        (season) => !seasonsMap.get(season)
      )
    );
  }

  /** The available seasons of a version these Plex items have. */
  private async plexSeasons(
    media: Media,
    is4k: boolean,
    ratingKeys: string[]
  ): Promise<Map<number, boolean>> {
    const seasonsMap: Map<number, boolean> = new Map();
    if (media.mediaType !== 'tv') {
      return seasonsMap;
    }
    for (const seasonNumber of this.keptSeasons(media, is4k).keys()) {
      const season = media.seasons.find(
        (season) => season.seasonNumber === seasonNumber
      );
      if (season && (await this.seasonExistsInPlex(ratingKeys, season, is4k))) {
        seasonsMap.set(seasonNumber, true);
      }
    }
    return seasonsMap;
  }

  /** The library ("plex:3") the scans found an item of a title in. */
  private libraryOf(
    server: MediaServerKind,
    media: Media,
    itemId: string
  ): string | undefined {
    if (this.libraryItems?.mediaId !== media.id) {
      return undefined;
    }
    const row = this.libraryItems.rows.find(
      (row) => row.server === server && row.itemId === itemId
    );
    return row ? `${server}:${row.libraryId}` : undefined;
  }

  /** Counts an item checked by stored id in its library, and if it 404'd. */
  private countAnswer(library: string | undefined, gone: boolean): void {
    if (!library) {
      return;
    }
    const answers = this.libraryAnswers.get(library) ?? {
      checked: 0,
      gone: 0,
    };
    answers.checked += 1;
    if (gone) {
      answers.gone += 1;
    }
    this.libraryAnswers.set(library, answers);
  }

  /** A server's film and series libraries, as set up in Seerr AI. */
  private librariesOf(server: MediaServerKind): Library[] {
    if (server === 'plex') {
      return getSettings().plex.libraries;
    }
    if (server === 'silo') {
      return siloSettings().libraries;
    }
    return jellyfinFamily(server).libraries;
  }

  /** A library indexed by its titles' ids, read once per sync. */
  private index(
    server: MediaServerKind,
    library: Library,
    kind: 'movie' | 'show'
  ): Promise<LibraryIndex> {
    const key = `${server}:${library.id}:${kind}`;
    let index = this.indexes.get(key);
    if (!index) {
      index = (async (): Promise<LibraryIndex> => {
        if (server === 'plex') {
          if (!this.plexClient) throw new Error('Plex is not connected');
          return indexPlexLibrary(this.plexClient, library);
        }
        if (server === 'silo') {
          const found = await indexSiloLibrary(siloClient(), library, kind);
          for (const [id, item] of found.items) {
            this.siloItems.set(id, item);
          }
          return found;
        }
        const client = this.jellyfinClients[server];
        if (!client) throw new Error(`${serverName(server)} is not connected`);
        return indexJellyfinLibrary(client, library);
      })();
      this.indexes.set(key, index);
    }
    return index;
  }

  /**
   * A title looked up by its own ids in every enabled library of its type
   * on a server. `error`: a library couldn't be read, so "not found" isn't
   * an answer. `held`: libraries that list far fewer titles than the scans
   * recorded in them, as when their storage is offline.
   */
  private async lookUp(
    server: MediaServerKind,
    media: Media
  ): Promise<{
    items: IndexedItem[];
    error?: string;
    held: string[];
    searched: number;
    unmatched: number;
  }> {
    const kind = media.mediaType === 'movie' ? 'movie' : 'show';
    const ids = titleIds(media);
    if (!Object.keys(ids).length) {
      return {
        items: [],
        error: 'it has no ids',
        held: [],
        searched: 0,
        unmatched: 0,
      };
    }
    const items: IndexedItem[] = [];
    const held: string[] = [];
    let error: string | undefined;
    let searched = 0;
    let unmatched = 0;
    for (const library of this.librariesOf(server).filter(
      (library) =>
        library.enabled &&
        (library.type === kind ||
          (server === 'silo' && library.type === 'mixed'))
    )) {
      let index: LibraryIndex;
      try {
        index = await this.index(server, library, kind);
      } catch (e) {
        error = `${library.name}: ${e instanceof Error ? e.message : String(e)}`;
        continue;
      }
      searched += 1;
      unmatched += index.unmatched;
      const recorded =
        this.recordedTitles.get(
          `${server}:${MediaLibraryItem.key(server, library.id)}`
        ) ?? 0;
      if (recorded >= LIBRARY_MIN_TITLES && index.count * 2 < recorded) {
        held.push(`library ${library.name} on ${serverName(server)}`);
      }
      items.push(...findIn(index, ids));
    }
    return { items, error, held, searched, unmatched };
  }

  /**
   * Links the item a lookup found a title under, as a scan would: the
   * library it is in, and (`replace`) the title's id on the server.
   */
  private async relink(
    server: MediaServerKind,
    media: Media,
    is4k: boolean,
    item: IndexedItem,
    replace: boolean
  ): Promise<void> {
    const libraryId = MediaLibraryItem.key(server, item.libraryId);
    await getRepository(MediaLibraryItem).upsert(
      { mediaId: media.id, server, libraryId, is4k, itemId: item.itemId },
      ['mediaId', 'server', 'libraryId', 'is4k']
    );
    if (this.libraryItems?.mediaId === media.id) {
      this.libraryItems.rows = [
        ...this.libraryItems.rows.filter(
          (row) =>
            row.server !== server ||
            row.libraryId !== libraryId ||
            row.is4k !== is4k
        ),
        { server, libraryId, is4k, itemId: item.itemId },
      ];
    }
    const column = MEDIA_ID[server][is4k ? 1 : 0];
    const old = media[column];
    if (!replace || old === item.itemId) {
      logger.info(
        `${serverName(server)} also has the ${versionName(media, is4k)} [TMDB ID ${media.tmdbId}] as item ${item.itemId}, found by its ids; it is linked too.`,
        { label: 'AvailabilitySync' }
      );
      return;
    }
    media[column] = item.itemId;
    await getRepository(Media).update(media.id, { [column]: item.itemId });
    logger.info(
      `${serverName(server)} has the ${versionName(media, is4k)} [TMDB ID ${media.tmdbId}] under a new item, found by its ids: relinked from ${old ?? 'none'} to ${item.itemId}. It stays available.`,
      { label: 'AvailabilitySync' }
    );
  }

  /** Whether any of these Plex items has episode files of a season. */
  private async seasonExistsInPlex(
    ratingKeys: string[],
    season: Season,
    is4k: boolean
  ): Promise<boolean> {
    for (const ratingKey of ratingKeys) {
      const seasonMeta = this.plexSeasonsCache[ratingKey]?.find(
        (plexSeason) => plexSeason.index === season.seasonNumber
      );
      if (!seasonMeta) {
        continue;
      }

      const cacheKey = `${is4k ? '4k' : 'std'}-${seasonMeta.ratingKey}`;

      if (!(cacheKey in this.plexEpisodeExistsCache)) {
        let seasonExistsInPlex: boolean;
        try {
          // Plex can keep empty season entries; verify episode files exist.
          const episodes = await this.plexClient?.getChildrenMetadata(
            seasonMeta.ratingKey
          );

          const episodeVersions =
            episodes?.flatMap((episode) => episode.Media ?? []) ?? [];

          if (is4k) {
            seasonExistsInPlex = episodeVersions.some(
              (mediaItem) => (mediaItem.width ?? 0) >= 2000
            );
          } else if (this.enable4kShow) {
            seasonExistsInPlex = episodeVersions.some(
              (mediaItem) => (mediaItem.width ?? 0) < 2000
            );
          } else {
            seasonExistsInPlex = episodeVersions.length > 0;
          }
        } catch {
          // Can't fetch episodes: assume it exists to avoid false removal.
          seasonExistsInPlex = true;
        }

        this.plexEpisodeExistsCache[cacheKey] = seasonExistsInPlex;
      }

      if (this.plexEpisodeExistsCache[cacheKey]) {
        return true;
      }
    }

    return false;
  }

  /**
   * Silo: a title's id missing from Silo's listing is gone. When Silo can't
   * answer, the title and its seasons are kept as they are. A title gone by
   * its id is looked up by its own ids.
   */
  private async mediaExistsInSilo(
    media: Media,
    is4k: boolean
  ): Promise<ServerCheck> {
    const kept = () => this.keptSeasons(media, is4k);
    if (!this.silo) {
      return {
        server: 'silo',
        exists: true,
        gone: false,
        seasonsMap: kept(),
        notes: ['left out of this sync (an API Seerr AI does not know)'],
        unsure: true,
        errored: true,
      };
    }
    let result: ServerCheck;
    try {
      const check = await this.silo.check(media, is4k);
      result = {
        server: 'silo',
        exists: check.exists,
        gone: check.gone,
        unsure: check.unsure,
        notes: [
          check.exists
            ? check.unsure
              ? 'has it, with no episodes recorded'
              : 'has it'
            : check.gone
              ? `item ${media[is4k ? 'siloMediaId4k' : 'siloMediaId']} is gone`
              : media[is4k ? 'siloMediaId4k' : 'siloMediaId']
                ? `item ${media[is4k ? 'siloMediaId4k' : 'siloMediaId']} has no ${is4k ? '4K' : 'non-4K'} copy`
                : 'no item linked',
        ],
        ...(check.seasons
          ? {
              seasonsMap: new Map(
                [...check.seasons].map((season) => [season, true])
              ),
            }
          : {}),
      };
    } catch (e) {
      logger.debug(
        `Failure retrieving the ${is4k ? '4K' : 'non-4K'} ${
          media.mediaType === 'tv' ? 'show' : 'movie'
        } [TMDB ID ${media.tmdbId}] from Silo.`,
        {
          errorMessage: e instanceof Error ? e.message : String(e),
          label: 'AvailabilitySync',
        }
      );
      return {
        server: 'silo',
        exists: true,
        gone: false,
        notes: ['could not answer'],
        errored: true,
        ...(media.mediaType === 'tv' ? { seasonsMap: kept() } : {}),
      };
    }
    if (result.exists || !this.versionPresent(media, is4k)) {
      return result;
    }

    // Not under its id: Silo may list it under another.
    const lookup = await this.lookUp('silo', media);
    const stored = media[is4k ? 'siloMediaId4k' : 'siloMediaId'];
    let found = false;
    let foundSeasons: Set<number> | undefined;
    let unsure = this.lookupUnsure(lookup);
    if (result.gone && lookup.items.some((item) => item.itemId === stored)) {
      // Listed all the same: Silo contradicts itself, so it is kept.
      return {
        ...result,
        exists: true,
        gone: false,
        errored: true,
        ...(media.mediaType === 'tv' ? { seasonsMap: kept() } : {}),
      };
    }
    for (const item of lookup.items) {
      const catalogItem = this.siloItems.get(item.itemId);
      if (
        !catalogItem ||
        item.itemId === stored ||
        this.otherVersionsItem('silo', media, is4k, item.itemId)
      ) {
        continue;
      }
      if (media.mediaType === 'tv') {
        // A series' versions are its episodes', as the scans recorded them.
        let seasons: Set<number> | undefined;
        try {
          seasons = await this.silo.seriesSeasons(item.itemId, is4k);
        } catch {
          unsure = true;
          continue;
        }
        if (seasons === undefined && (is4k || this.enable4kShow)) {
          // None recorded yet: its version can't be told.
          unsure = true;
          continue;
        }
        if (seasons && !seasons.size) {
          continue;
        }
        foundSeasons = seasons;
      } else if (!this.silo.versionsHave(catalogItem.versions ?? [], is4k)) {
        continue;
      }
      found = true;
      await this.relink('silo', media, is4k, item, true);
      break;
    }
    result.notes = [...(result.notes ?? []), this.lookupNote(lookup, found)];
    result.unsure = unsure;
    result.heldLibraries = lookup.held;
    if (found) {
      // Its seasons are those of its recorded episodes; without any, they
      // are kept until the next Silo scan reads them.
      result.exists = true;
      result.gone = false;
      if (media.mediaType === 'tv') {
        result.seasonsMap = foundSeasons
          ? new Map([...foundSeasons].map((season) => [season, true]))
          : kept();
      }
    }
    return result;
  }

  private async mediaExistsInJellyfin(
    server: JellyfinFamilyKind,
    media: Media,
    is4k: boolean
  ): Promise<ServerCheck> {
    const stored = media[MEDIA_ID[server][is4k ? 1 : 0]];
    const client = this.jellyfinClients[server];
    const name = serverName(server);
    // Items the server answered for, to check seasons in.
    const answered: string[] = [];
    const notes: string[] = [];
    let existsInJellyfin = false;
    // Found by an answer, not kept for want of one.
    let firm = false;
    let gone = false;
    let liveId: string | undefined;
    let preventSeasonSearch = false;

    // Found in any library: exists, so no removal.
    const itemIds = client ? await this.itemIds(server, media, is4k) : [];
    for (const id of itemIds) {
      const library = this.libraryOf(server, media, id);
      try {
        const jellyfinMedia = await client?.getItemData(id);
        // Answered without the item: the id is stale.
        if (jellyfinMedia === undefined) {
          this.countAnswer(library, true);
          notes.push(`item ${id} is gone`);
          gone ||= id === stored;
          await this.forgetItem(server, media, id);
          continue;
        }
        this.countAnswer(library, false);

        if (media.mediaType === 'tv') {
          this.jellyfinSeasonsCache[`${server}:${id}`] =
            (await client?.getSeasons(id)) ?? [];
        }

        existsInJellyfin = true;
        firm = true;
        liveId ??= id;
        answered.push(id);
      } catch (ex) {
        // A 500 for a deleted item comes back as undefined (getItemData).
        if (notFound(ex)) {
          this.countAnswer(library, true);
          notes.push(`item ${id} is gone (${ex.message})`);
          gone ||= id === stored;
          await this.forgetItem(server, media, id);
        } else {
          existsInJellyfin = true;
          preventSeasonSearch = true;
          logger.debug(
            `Failure retrieving the ${is4k ? '4K' : 'non-4K'} ${
              media.mediaType === 'tv' ? 'show' : 'movie'
            } [TMDB ID ${media.tmdbId}] from ${name}.`,
            {
              errorMessage: ex.message,
              label: 'AvailabilitySync',
            }
          );
        }
      }
    }
    if (client && !itemIds.length) {
      notes.push('no item linked');
    }

    // Couldn't answer for the show (non-404 error): keep seasons as they
    // are. Otherwise every season reads as gone, and those Sonarr has no
    // files for would be marked deleted.
    let seasonsMap = preventSeasonSearch
      ? this.keptSeasons(media, is4k)
      : await this.jellyfinSeasons(server, media, is4k, answered);

    // Not where its ids say: the server may have it under another item.
    // Looked up for a version it has.
    let unsure = false;
    let heldLibraries: string[] = [];
    if (
      client &&
      !preventSeasonSearch &&
      this.versionPresent(media, is4k) &&
      (!existsInJellyfin || this.seasonMissing(media, is4k, seasonsMap))
    ) {
      const lookup = await this.lookUp(server, media);
      // A series listed without a single season says nothing about them.
      unsure =
        this.lookupUnsure(lookup) ||
        (media.mediaType === 'tv' &&
          answered.some(
            (id) => !this.jellyfinSeasonsCache[`${server}:${id}`]?.length
          ));
      heldLibraries = lookup.held;
      let found = false;
      for (const item of lookup.items) {
        if (
          answered.includes(item.itemId) ||
          this.otherVersionsItem(server, media, is4k, item.itemId)
        ) {
          continue;
        }
        if (itemIds.includes(item.itemId)) {
          this.stillListed(server, media, item.itemId, notes);
          existsInJellyfin = true;
          preventSeasonSearch = true;
          gone &&= item.itemId !== stored;
          continue;
        }
        try {
          const data = await client.getItemData(item.itemId);
          if (!data) {
            continue;
          }
          if (media.mediaType === 'tv') {
            this.jellyfinSeasonsCache[`${server}:${item.itemId}`] =
              (await client.getSeasons(item.itemId)) ?? [];
          }
          const has = await this.jellyfinItemHas(server, media, data, is4k);
          if (has === undefined) {
            // Its version can't be told: no video stream to measure.
            unsure = true;
            continue;
          }
          if (!has) {
            continue;
          }
        } catch (ex) {
          if (!notFound(ex)) {
            existsInJellyfin = true;
            preventSeasonSearch = true;
          }
          continue;
        }
        found = true;
        existsInJellyfin = true;
        firm = true;
        answered.push(item.itemId);
        const replace = !liveId;
        await this.relink(server, media, is4k, item, replace);
        if (replace) {
          liveId = item.itemId;
          gone = false;
        }
      }
      notes.push(this.lookupNote(lookup, found));
      if (found || preventSeasonSearch) {
        seasonsMap = preventSeasonSearch
          ? this.keptSeasons(media, is4k)
          : await this.jellyfinSeasons(server, media, is4k, answered);
      }
    }

    const check: ServerCheck = {
      server,
      exists: existsInJellyfin,
      gone,
      ...(gone && liveId ? { liveId } : {}),
      notes,
      unsure,
      heldLibraries,
      errored: existsInJellyfin && !firm,
    };

    return media.mediaType === 'tv' ? { ...check, seasonsMap } : check;
  }

  /**
   * Whether a Jellyfin or Emby item's video is of this version, by its width
   * as the scans tell 4K: a file with no video stream counts as non-4K, as
   * there. Undefined without media info.
   */
  private jellyfinVersion(
    item: JellyfinLibraryItemExtended,
    is4k: boolean
  ): boolean | undefined {
    const sources = item.MediaSources ?? [];
    if (!sources.length) {
      return undefined;
    }
    const widths = sources.flatMap((source) =>
      (source.MediaStreams ?? [])
        .filter((stream) => stream.Type === 'Video')
        .map((stream) => stream.Width ?? 0)
    );
    if (!widths.length) {
      return !is4k;
    }
    return widths.some((width) => (is4k ? width > 2000 : width <= 2000));
  }

  /**
   * Whether a Jellyfin or Emby item found by a title's ids holds this
   * version. With the 4K version kept apart, only its files tell: a movie's
   * video, a series' episodes' (its seasons cached first). Undefined when
   * they can't be told.
   */
  private async jellyfinItemHas(
    server: JellyfinFamilyKind,
    media: Media,
    item: JellyfinLibraryItemExtended,
    is4k: boolean
  ): Promise<boolean | undefined> {
    const split =
      media.mediaType === 'tv' ? this.enable4kShow : this.enable4kMovie;
    if (!split) {
      return true;
    }
    if (media.mediaType === 'movie') {
      return this.jellyfinVersion(item, is4k);
    }
    let verified = false;
    for (const season of this.jellyfinSeasonsCache[`${server}:${item.Id}`] ??
      []) {
      const episodes = await this.jellyfinClients[server]?.getEpisodes(
        item.Id,
        season.Id,
        { includeMediaInfo: true }
      );
      for (const episode of episodes ?? []) {
        const version = this.jellyfinVersion(episode, is4k);
        if (version) {
          return true;
        }
        verified ||= version === false;
      }
    }
    return verified ? false : undefined;
  }

  /** The available seasons of a version these series items have. */
  private async jellyfinSeasons(
    server: JellyfinFamilyKind,
    media: Media,
    is4k: boolean,
    seriesIds: string[]
  ): Promise<Map<number, boolean>> {
    const seasonsMap: Map<number, boolean> = new Map();
    if (media.mediaType !== 'tv') {
      return seasonsMap;
    }
    for (const seasonNumber of this.keptSeasons(media, is4k).keys()) {
      const season = media.seasons.find(
        (season) => season.seasonNumber === seasonNumber
      );
      if (
        season &&
        (await this.seasonExistsInJellyfin(server, seriesIds, season, is4k))
      ) {
        seasonsMap.set(seasonNumber, true);
      }
    }
    return seasonsMap;
  }

  /**
   * Whether any of these series items has episode files of a season, of this
   * version when the 4K one is kept apart.
   */
  private async seasonExistsInJellyfin(
    server: JellyfinFamilyKind,
    seriesIds: string[],
    season: Season,
    is4k: boolean
  ): Promise<boolean> {
    for (const seriesId of seriesIds) {
      const seasonMeta = this.jellyfinSeasonsCache[
        `${server}:${seriesId}`
      ]?.find(
        (jellyfinSeason) => jellyfinSeason.IndexNumber === season.seasonNumber
      );
      if (!seasonMeta) {
        continue;
      }

      const cacheKey = `${is4k ? '4k' : 'std'}-${server}:${seriesId}-${seasonMeta.Id}`;

      if (!(cacheKey in this.jellyfinEpisodeExistsCache)) {
        let seasonExistsInJellyfin: boolean;
        try {
          // Jellyfin keeps season entries after all episodes are deleted;
          // verify files exist. getEpisodes already drops virtual episodes.
          const episodes = await this.jellyfinClients[server]?.getEpisodes(
            seriesId,
            seasonMeta.Id,
            { includeMediaInfo: true }
          );

          seasonExistsInJellyfin =
            !!episodes?.length &&
            (!this.enable4kShow ||
              episodes.some(
                (episode) => this.jellyfinVersion(episode, is4k) !== false
              ));
        } catch {
          // Can't fetch episodes: assume it exists to avoid false removal.
          seasonExistsInJellyfin = true;
        }

        this.jellyfinEpisodeExistsCache[cacheKey] = seasonExistsInJellyfin;
      }

      if (this.jellyfinEpisodeExistsCache[cacheKey]) {
        return true;
      }
    }

    return false;
  }
}

const availabilitySync = new AvailabilitySync();

export default availabilitySync;
