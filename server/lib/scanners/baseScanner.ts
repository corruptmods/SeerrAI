import TheMovieDb from '@server/api/themoviedb';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import type { MediaServerKind } from '@server/constants/server';
import { MEDIA_ID, MEDIA_SERVER_KINDS } from '@server/constants/server';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import MediaRequest from '@server/entity/MediaRequest';
import Season from '@server/entity/Season';
import SeasonRequest from '@server/entity/SeasonRequest';
import { isBeingSent } from '@server/lib/arrSend';
import downloadTracker from '@server/lib/downloadtracker';
import type {
  QualitySlot,
  QualitySource,
  SeenQuality,
  StoredQuality,
} from '@server/lib/mediaQuality';
import { recordQuality } from '@server/lib/mediaQuality';
import type { LibraryItems } from '@server/lib/scanners/libraryItems';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import AsyncLock from '@server/utils/asyncLock';
import axios from 'axios';
import { randomUUID } from 'crypto';

// Default scan rates; subclasses can override them.
const BUNDLE_SIZE = 20;
const UPDATE_RATE = 4 * 1000;

export type StatusBase = {
  running: boolean;
  progress: number;
  total: number;
};

export interface RunnableScanner<T> {
  run: () => Promise<void>;
  status: () => T & StatusBase;
}

export interface MediaIds {
  tmdbId: number;
  imdbId?: string;
  tvdbId?: number;
  isHama?: boolean;
}

interface ProcessOptions {
  is4k?: boolean;
  mediaAddedAt?: Date;
  /** The media server that listed the title, and its item id there. */
  mediaServer?: MediaServerKind;
  itemId?: string;
  /** Plex's id for the title; same as mediaServer 'plex' plus itemId. */
  ratingKey?: string;
  imdbId?: string;
  serviceId?: number;
  externalServiceId?: number;
  externalServiceSlug?: string;
  title?: string;
  processing?: boolean;
  hasFile?: boolean;
  /**
   * A movie: what this media server or Radarr saw of the side being
   * processed (is4k). Null clears it, as for a Radarr movie with no file.
   */
  quality?: SeenQuality | null;
  /** A series: what this media server saw of its episodes, by side. */
  qualities?: Partial<Record<QualitySlot, SeenQuality>>;
}

export interface ProcessableSeason {
  seasonNumber: number;
  totalEpisodes: number;
  episodes: number;
  episodes4k: number;
  is4kOverride?: boolean;
  processing?: boolean;
  /** Numbers of the episodes a media server lists, where the scan knows them. */
  listed?: Set<number>;
}

/**
 * Scans never change a blocklisted title.
 *
 * Blocklisting removes it from Radarr or Sonarr and deletes its files, but
 * Plex can keep listing a deleted file until its trash is emptied; a scan
 * would then mark the title available again, silently undoing the blocklist.
 */
export const isBlocklisted = (media: Media): boolean =>
  media.status === MediaStatus.BLOCKLISTED ||
  media.status4k === MediaStatus.BLOCKLISTED;

/**
 * Whether a lookup failed for want of an answer (TMDB down or limiting
 * requests), not because the title isn't there.
 */
export const unanswered = (ex: unknown): boolean => {
  let error = ex;
  while (error instanceof Error && !axios.isAxiosError(error)) {
    error = error.cause;
  }
  return axios.isAxiosError(error) && error.response?.status !== 404;
};

/** The media server item a scan found, if it came from a media server. */
const serverItemOf = ({
  mediaServer,
  itemId,
  ratingKey,
}: ProcessOptions): { kind: MediaServerKind; id: string } | undefined => {
  if (mediaServer) {
    return itemId ? { kind: mediaServer, id: itemId } : undefined;
  }
  return ratingKey ? { kind: 'plex', id: ratingKey } : undefined;
};

/**
 * Whose quality a movie scan reports: the listing media server's, else
 * Radarr's (the only *arr scan that passes one).
 */
const qualitySourceOf = (options: ProcessOptions): QualitySource | undefined =>
  serverItemOf(options)?.kind ??
  (options.serviceId !== undefined ? 'radarr' : undefined);

/**
 * One lock shared by every scanner: Plex, Jellyfin, Emby, Radarr and Sonarr
 * scans can find the same title at once, and concurrent creates would add
 * it twice.
 */
const sharedLock = new AsyncLock();

class BaseScanner<T> {
  private bundleSize;
  private updateRate;
  protected progress = 0;
  protected items: T[] = [];
  protected totalSize?: number = 0;
  protected scannerName: string;
  protected enable4kMovie = false;
  protected enable4kShow = false;
  protected sessionId: string;
  protected running = false;
  // Only the *arr scanners know whether a title is still being pursued.
  protected declineRequestsOnStatusReset = false;
  private statusResetCandidates = new Map<
    string,
    { mediaId: number; is4k: boolean }
  >();
  private seasonResetCandidates = new Map<
    string,
    {
      mediaId: number;
      is4k: boolean;
      seasonNumbers: Set<number>;
      scannedSeasons: ProcessableSeason[];
    }
  >();
  readonly asyncLock = sharedLock;
  readonly tmdb = new TheMovieDb();
  /** Media server scans: records the library each title is found in. */
  protected libraryItems?: LibraryItems;

  protected constructor(
    scannerName: string,
    {
      updateRate,
      bundleSize,
    }: {
      updateRate?: number;
      bundleSize?: number;
    } = {}
  ) {
    this.scannerName = scannerName;
    this.bundleSize = bundleSize ?? BUNDLE_SIZE;
    this.updateRate = updateRate ?? UPDATE_RATE;
  }

  private async getExisting(tmdbId: number, mediaType: MediaType) {
    const mediaRepository = getRepository(Media);

    const existing = await mediaRepository.findOne({
      where: { tmdbId: tmdbId, mediaType },
    });

    return existing;
  }

  protected async processMovie(
    tmdbId: number,
    options: ProcessOptions = {}
  ): Promise<void> {
    const {
      is4k = false,
      mediaAddedAt,
      imdbId,
      serviceId,
      externalServiceId,
      externalServiceSlug,
      processing = false,
      title = 'Unknown Title',
      hasFile = true,
    } = options;
    const item = serverItemOf(options);
    const mediaRepository = getRepository(Media);

    await this.asyncLock.dispatch(tmdbId, async () => {
      const existing = await this.getExisting(tmdbId, MediaType.MOVIE);

      if (existing && isBlocklisted(existing)) {
        return;
      }
      this.listed(existing, 'movie', is4k, !!item);

      if (existing) {
        let changedExisting = false;
        const statusField = is4k ? 'status4k' : 'status';
        const previousStatus = existing[statusField];
        const abandonedEntry = !processing && !hasFile;
        // One server cannot speak for the others; settled after the whole run.
        const deferredReset =
          this.declineRequestsOnStatusReset &&
          abandonedEntry &&
          previousStatus === MediaStatus.PROCESSING;

        if (deferredReset) {
          this.recordStatusReset(existing.id, is4k);
        }

        if (previousStatus !== MediaStatus.AVAILABLE && !deferredReset) {
          existing[statusField] =
            !processing && hasFile
              ? MediaStatus.AVAILABLE
              : abandonedEntry && previousStatus === MediaStatus.PROCESSING
                ? MediaStatus.UNKNOWN
                : processing
                  ? previousStatus === MediaStatus.DELETED
                    ? MediaStatus.DELETED
                    : MediaStatus.PROCESSING
                  : previousStatus;

          if (existing[statusField] !== previousStatus) {
            if (mediaAddedAt) {
              existing.mediaAddedAt = mediaAddedAt;
            }
            changedExisting = true;
          }
        }

        if (!changedExisting && !existing.mediaAddedAt && mediaAddedAt) {
          existing.mediaAddedAt = mediaAddedAt;
          changedExisting = true;
        }

        if (item) {
          const idColumn = MEDIA_ID[item.kind][is4k ? 1 : 0];
          if (existing[idColumn] !== item.id) {
            existing[idColumn] = item.id;
            changedExisting = true;
          }
        }

        if (imdbId && !existing.imdbId) {
          existing.imdbId = imdbId;
          changedExisting = true;
        }

        const qualitySource = qualitySourceOf(options);
        if (qualitySource) {
          const quality = recordQuality(
            existing.quality,
            qualitySource,
            is4k ? '4k' : 'standard',
            options.quality
          );
          if (quality !== existing.quality) {
            existing.quality = quality;
            changedExisting = true;
          }
        }

        // Letting an abandoned entry claim these would make them scan-order dependent.
        if (!deferredReset) {
          if (
            serviceId !== undefined &&
            existing[is4k ? 'serviceId4k' : 'serviceId'] !== serviceId
          ) {
            existing[is4k ? 'serviceId4k' : 'serviceId'] = serviceId;
            changedExisting = true;
          }

          if (
            externalServiceId !== undefined &&
            existing[is4k ? 'externalServiceId4k' : 'externalServiceId'] !==
              externalServiceId
          ) {
            existing[is4k ? 'externalServiceId4k' : 'externalServiceId'] =
              externalServiceId;
            changedExisting = true;
          }

          if (
            externalServiceSlug !== undefined &&
            existing[is4k ? 'externalServiceSlug4k' : 'externalServiceSlug'] !==
              externalServiceSlug
          ) {
            existing[is4k ? 'externalServiceSlug4k' : 'externalServiceSlug'] =
              externalServiceSlug;
            changedExisting = true;
          }
        }

        if (changedExisting) {
          await mediaRepository.save(existing);
          await this.releaseElsewhere(existing, is4k);
          this.log(
            `Media for ${title} exists. Changes were detected and the title will be updated.`,
            'info'
          );
        } else {
          this.log(`Title already exists and no changes detected for ${title}`);
        }
        await this.place(existing, item, is4k);
      } else {
        if (!processing && !hasFile) {
          return;
        }

        const newMedia = new Media();
        newMedia.tmdbId = tmdbId;
        newMedia.imdbId = imdbId;

        newMedia.status =
          !is4k && !processing
            ? MediaStatus.AVAILABLE
            : !is4k && processing
              ? MediaStatus.PROCESSING
              : MediaStatus.UNKNOWN;
        newMedia.status4k =
          is4k && this.enable4kMovie && !processing
            ? MediaStatus.AVAILABLE
            : is4k && this.enable4kMovie && processing
              ? MediaStatus.PROCESSING
              : MediaStatus.UNKNOWN;
        newMedia.mediaType = MediaType.MOVIE;
        newMedia.serviceId = !is4k ? serviceId : undefined;
        newMedia.serviceId4k = is4k ? serviceId : undefined;
        newMedia.externalServiceId = !is4k ? externalServiceId : undefined;
        newMedia.externalServiceId4k = is4k ? externalServiceId : undefined;
        newMedia.externalServiceSlug = !is4k ? externalServiceSlug : undefined;
        newMedia.externalServiceSlug4k = is4k ? externalServiceSlug : undefined;

        if (mediaAddedAt) {
          newMedia.mediaAddedAt = mediaAddedAt;
        }

        const qualitySource = qualitySourceOf(options);
        if (qualitySource && (!is4k || this.enable4kMovie)) {
          newMedia.quality = recordQuality(
            null,
            qualitySource,
            is4k ? '4k' : 'standard',
            options.quality
          );
        }

        if (item) {
          const [idColumn, idColumn4k] = MEDIA_ID[item.kind];
          newMedia[idColumn] = !is4k ? item.id : undefined;
          newMedia[idColumn4k] =
            is4k && this.enable4kMovie ? item.id : undefined;
        }

        await mediaRepository.save(newMedia);
        await this.releaseElsewhere(newMedia, is4k);
        await this.place(newMedia, item, is4k);
        this.log(`Saved new media: ${title}`);
      }
    });
  }

  /**
   * Processes a show from its seasons' total and available episode counts.
   * Unlike processMovie there is no `is4k` option: 4K and non-4K status are
   * handled together.
   *
   * With 4K disabled, put all episode counts in the standard fields, not the
   * 4K ones.
   */
  protected async processShow(
    tmdbId: number,
    tvdbId: number | undefined,
    seasons: ProcessableSeason[],
    options: ProcessOptions = {}
  ): Promise<void> {
    const {
      mediaAddedAt,
      serviceId,
      externalServiceId,
      externalServiceSlug,
      is4k = false,
      title = 'Unknown Title',
    } = options;
    const item = serverItemOf(options);
    const mediaRepository = getRepository(Media);

    await this.asyncLock.dispatch(tmdbId, async () => {
      const media = await this.getExisting(tmdbId, MediaType.TV);

      if (media && isBlocklisted(media)) {
        return;
      }
      this.listed(media, 'series', is4k, !!item, seasons);
      // A media server reports both qualities of a series at once.
      if (
        !is4k &&
        this.enable4kShow &&
        seasons.some((season) => season.episodes4k > 0)
      ) {
        this.listed(media, 'series', true, !!item, seasons);
      }

      const newSeasons: Season[] = [];

      const currentStandardSeasonsAvailable = (
        media?.seasons.filter(
          (season) => season.status === MediaStatus.AVAILABLE
        ) ?? []
      ).length;

      const current4kSeasonsAvailable = (
        media?.seasons.filter(
          (season) => season.status4k === MediaStatus.AVAILABLE
        ) ?? []
      ).length;

      for (const rawSeason of seasons) {
        // Files can't promote a season the provider reports as empty.
        // Zeroing the counts leaves any existing status for availabilitySync to judge.
        const season =
          rawSeason.totalEpisodes > 0
            ? rawSeason
            : { ...rawSeason, episodes: 0, episodes4k: 0 };

        const existingSeason = media?.seasons.find(
          (es) => es.seasonNumber === season.seasonNumber
        );

        // Set the server's item id here, where episode counts are known. Only
        // the listing server's id is written; other servers' ids and Sonarr
        // scans (which have none) leave ids unchanged.
        if (media && item) {
          const [idColumn, idColumn4k] = MEDIA_ID[item.kind];
          if (season.episodes > 0 && media[idColumn] !== item.id) {
            media[idColumn] = item.id;
          }
          if (
            season.episodes4k > 0 &&
            this.enable4kShow &&
            media[idColumn4k] !== item.id
          ) {
            media[idColumn4k] = item.id;
          }
        }

        if (existingSeason) {
          // One server cannot speak for the others; settled after the whole run.
          const deferStandardReset =
            this.declineRequestsOnStatusReset &&
            !season.is4kOverride &&
            !season.processing &&
            season.episodes === 0 &&
            existingSeason.status === MediaStatus.PROCESSING;
          const defer4kReset =
            this.declineRequestsOnStatusReset &&
            !!season.is4kOverride &&
            !season.processing &&
            season.episodes4k === 0 &&
            existingSeason.status4k === MediaStatus.PROCESSING;

          if (media && (deferStandardReset || defer4kReset)) {
            this.recordSeasonReset(
              media.id,
              defer4kReset,
              season.seasonNumber,
              seasons
            );
          }

          // An available season stays available, so competing scanners
          // don't flip it.
          existingSeason.status =
            (season.totalEpisodes === season.episodes && season.episodes > 0) ||
            existingSeason.status === MediaStatus.AVAILABLE
              ? MediaStatus.AVAILABLE
              : season.episodes > 0
                ? MediaStatus.PARTIALLY_AVAILABLE
                : !season.is4kOverride &&
                    season.processing &&
                    existingSeason.status !== MediaStatus.DELETED
                  ? MediaStatus.PROCESSING
                  : !season.is4kOverride &&
                      !deferStandardReset &&
                      !season.processing &&
                      season.episodes === 0 &&
                      existingSeason.status === MediaStatus.PROCESSING
                    ? MediaStatus.UNKNOWN
                    : existingSeason.status;

          // Same for 4K, only when 4K is enabled.
          existingSeason.status4k =
            (this.enable4kShow &&
              season.episodes4k === season.totalEpisodes &&
              season.episodes4k > 0) ||
            existingSeason.status4k === MediaStatus.AVAILABLE
              ? MediaStatus.AVAILABLE
              : this.enable4kShow && season.episodes4k > 0
                ? MediaStatus.PARTIALLY_AVAILABLE
                : season.is4kOverride &&
                    season.processing &&
                    existingSeason.status4k !== MediaStatus.DELETED
                  ? MediaStatus.PROCESSING
                  : season.is4kOverride &&
                      !defer4kReset &&
                      !season.processing &&
                      season.episodes4k === 0 &&
                      existingSeason.status4k === MediaStatus.PROCESSING
                    ? MediaStatus.UNKNOWN
                    : existingSeason.status4k;
        } else {
          newSeasons.push(
            new Season({
              seasonNumber: season.seasonNumber,
              status:
                season.totalEpisodes === season.episodes && season.episodes > 0
                  ? MediaStatus.AVAILABLE
                  : season.episodes > 0
                    ? MediaStatus.PARTIALLY_AVAILABLE
                    : !season.is4kOverride && season.processing
                      ? MediaStatus.PROCESSING
                      : MediaStatus.UNKNOWN,
              status4k:
                this.enable4kShow &&
                season.totalEpisodes === season.episodes4k &&
                season.episodes4k > 0
                  ? MediaStatus.AVAILABLE
                  : this.enable4kShow && season.episodes4k > 0
                    ? MediaStatus.PARTIALLY_AVAILABLE
                    : season.is4kOverride && season.processing
                      ? MediaStatus.PROCESSING
                      : MediaStatus.UNKNOWN,
            })
          );
        }
      }

      if (media) {
        media.seasons = [...media.seasons, ...newSeasons];

        const newStandardSeasonsAvailable = (
          media.seasons.filter(
            (season) => season.status === MediaStatus.AVAILABLE
          ) ?? []
        ).length;

        const new4kSeasonsAvailable = (
          media.seasons.filter(
            (season) => season.status4k === MediaStatus.AVAILABLE
          ) ?? []
        ).length;

        // A newly available season updates lastSeasonChange, which triggers
        // notifications.
        if (newStandardSeasonsAvailable > currentStandardSeasonsAvailable) {
          this.log(
            `Detected ${
              newStandardSeasonsAvailable - currentStandardSeasonsAvailable
            } new standard season(s) for ${title}`,
            'debug'
          );
          media.lastSeasonChange = new Date();

          if (mediaAddedAt) {
            media.mediaAddedAt = mediaAddedAt;
          }
        }

        if (new4kSeasonsAvailable > current4kSeasonsAvailable) {
          this.log(
            `Detected ${
              new4kSeasonsAvailable - current4kSeasonsAvailable
            } new 4K season(s) for ${title}`,
            'debug'
          );
          media.lastSeasonChange = new Date();
        }

        if (!media.mediaAddedAt && mediaAddedAt) {
          media.mediaAddedAt = mediaAddedAt;
        }

        const abandonedEntry =
          this.declineRequestsOnStatusReset &&
          media[is4k ? 'status4k' : 'status'] === MediaStatus.PROCESSING &&
          !seasons.some(
            (season) =>
              season.processing || season[is4k ? 'episodes4k' : 'episodes'] > 0
          );

        // Letting an abandoned entry claim these would make them scan-order dependent.
        if (!abandonedEntry && serviceId !== undefined) {
          media[is4k ? 'serviceId4k' : 'serviceId'] = serviceId;
        }

        if (!abandonedEntry && externalServiceId !== undefined) {
          media[is4k ? 'externalServiceId4k' : 'externalServiceId'] =
            externalServiceId;
        }

        if (!abandonedEntry && externalServiceSlug !== undefined) {
          media[is4k ? 'externalServiceSlug4k' : 'externalServiceSlug'] =
            externalServiceSlug;
        }

        const previousStatus = media.status;
        const previousStatus4k = media.status4k;

        media.status = this.rollUpShowStatus(media, seasons, false);
        media.status4k = this.rollUpShowStatus(media, seasons, true);
        media.quality = this.withShowQuality(media.quality, item, options);
        await mediaRepository.save(media);
        await this.releaseElsewhere(media, is4k);
        // A media server's scan covers both versions at once.
        if (item) await this.releaseElsewhere(media, true);
        await this.placeShow(media, item, seasons);
        this.log(`Updating existing title: ${title}`);

        if (
          previousStatus === MediaStatus.PROCESSING &&
          media.status === MediaStatus.UNKNOWN
        ) {
          this.recordStatusReset(media.id, false);
        }

        if (
          previousStatus4k === MediaStatus.PROCESSING &&
          media.status4k === MediaStatus.UNKNOWN
        ) {
          this.recordStatusReset(media.id, true);
        }
      } else {
        // New media: derive overall availability from the new seasons, not
        // the scanner input.
        const nonSpecialNewSeasons = newSeasons.filter(
          (s) => s.seasonNumber !== 0
        );

        const newSeasonsForRollup = nonSpecialNewSeasons.filter(
          (s) =>
            (seasons.find((season) => season.seasonNumber === s.seasonNumber)
              ?.totalEpisodes ?? 0) > 0
        );
        const isAllStandardSeasonsAvailable =
          newSeasonsForRollup.length > 0 &&
          newSeasonsForRollup.every((s) => s.status === MediaStatus.AVAILABLE);

        const isAll4kSeasonsAvailable =
          newSeasonsForRollup.length > 0 &&
          newSeasonsForRollup.every(
            (s) => s.status4k === MediaStatus.AVAILABLE
          );

        // tvdbId is unique across titles, but titles are found by tmdbId: a
        // TVDB id another title holds (two TMDB entries mapped to one TVDB
        // series) would fail the insert on every scan, so the show would
        // never show as here. Save it without, as a request does.
        const tvdbTaken =
          tvdbId !== undefined &&
          (await mediaRepository.exists({ where: { tvdbId } }));
        if (tvdbTaken) {
          this.log(
            `Another title already holds TVDB ID ${tvdbId}; saving ${title} without it.`,
            'warn',
            { tmdbId, tvdbId }
          );
        }

        const newMedia = new Media({
          mediaType: MediaType.TV,
          seasons: newSeasons,
          tmdbId,
          tvdbId: tvdbTaken ? undefined : tvdbId,
          mediaAddedAt,
          serviceId: !is4k ? serviceId : undefined,
          serviceId4k: is4k ? serviceId : undefined,
          externalServiceId: !is4k ? externalServiceId : undefined,
          externalServiceId4k: is4k ? externalServiceId : undefined,
          externalServiceSlug: !is4k ? externalServiceSlug : undefined,
          externalServiceSlug4k: is4k ? externalServiceSlug : undefined,
          quality: this.withShowQuality(null, item, options),
          ...(item && {
            [MEDIA_ID[item.kind][0]]: newSeasons.some(
              (sn) =>
                sn.status === MediaStatus.PARTIALLY_AVAILABLE ||
                sn.status === MediaStatus.AVAILABLE
            )
              ? item.id
              : undefined,
            [MEDIA_ID[item.kind][1]]:
              this.enable4kShow &&
              newSeasons.some(
                (sn) =>
                  sn.status4k === MediaStatus.PARTIALLY_AVAILABLE ||
                  sn.status4k === MediaStatus.AVAILABLE
              )
                ? item.id
                : undefined,
          }),
          status: isAllStandardSeasonsAvailable
            ? MediaStatus.AVAILABLE
            : newSeasons.some(
                  (season) =>
                    season.status === MediaStatus.PARTIALLY_AVAILABLE ||
                    season.status === MediaStatus.AVAILABLE
                )
              ? MediaStatus.PARTIALLY_AVAILABLE
              : newSeasons.some(
                    (season) => season.status === MediaStatus.PROCESSING
                  )
                ? MediaStatus.PROCESSING
                : MediaStatus.UNKNOWN,
          status4k:
            isAll4kSeasonsAvailable && this.enable4kShow
              ? MediaStatus.AVAILABLE
              : this.enable4kShow &&
                  newSeasons.some(
                    (season) =>
                      season.status4k === MediaStatus.PARTIALLY_AVAILABLE ||
                      season.status4k === MediaStatus.AVAILABLE
                  )
                ? MediaStatus.PARTIALLY_AVAILABLE
                : newSeasons.some(
                      (season) => season.status4k === MediaStatus.PROCESSING
                    )
                  ? MediaStatus.PROCESSING
                  : MediaStatus.UNKNOWN,
        });
        await mediaRepository.save(newMedia);
        await this.releaseElsewhere(newMedia, is4k);
        if (item) await this.releaseElsewhere(newMedia, true);
        await this.placeShow(newMedia, item, seasons);
        this.log(`Saved ${title}`);
      }
    });
  }

  /** A series' stored quality with what the listing media server saw. */
  private withShowQuality(
    stored: StoredQuality | null | undefined,
    item: { kind: MediaServerKind } | undefined,
    { qualities }: ProcessOptions
  ): StoredQuality | null | undefined {
    if (!item || !qualities) {
      return stored;
    }
    const standard = recordQuality(
      stored,
      item.kind,
      'standard',
      qualities.standard ?? null
    );
    return recordQuality(
      standard,
      item.kind,
      '4k',
      (this.enable4kShow && qualities['4k']) || null
    );
  }

  private rollUpShowStatus(
    media: Media,
    scannedSeasons: ProcessableSeason[],
    is4k: boolean
  ): MediaStatus {
    const statusKey = is4k ? 'status4k' : 'status';
    const qualityEnabled = !is4k || this.enable4kShow;

    const nonSpecialSeasons = media.seasons.filter((s) => s.seasonNumber !== 0);

    // DB-only seasons block the rollup unless UNKNOWN (orphan placeholders
    // can never be revisited by a scan and would pin the show forever).
    const countsTowardsRollup = (s: Season): boolean => {
      const scannedSeason = scannedSeasons.find(
        (season) => season.seasonNumber === s.seasonNumber
      );

      if (scannedSeason) {
        return scannedSeason.totalEpisodes > 0;
      }

      return s[statusKey] !== MediaStatus.UNKNOWN;
    };

    const seasonsForRollup = nonSpecialSeasons.filter(countsTowardsRollup);
    const isAllSeasonsAvailable =
      seasonsForRollup.length > 0 &&
      seasonsForRollup.every((s) => s[statusKey] === MediaStatus.AVAILABLE);

    return isAllSeasonsAvailable && qualityEnabled
      ? MediaStatus.AVAILABLE
      : qualityEnabled &&
          media.seasons.some(
            (season) =>
              season[statusKey] === MediaStatus.PARTIALLY_AVAILABLE ||
              season[statusKey] === MediaStatus.AVAILABLE
          )
        ? MediaStatus.PARTIALLY_AVAILABLE
        : (!scannedSeasons.length &&
              media[statusKey] !== MediaStatus.DELETED) ||
            media.seasons.some(
              (season) => season[statusKey] === MediaStatus.PROCESSING
            )
          ? MediaStatus.PROCESSING
          : media[statusKey] === MediaStatus.DELETED
            ? MediaStatus.DELETED
            : MediaStatus.UNKNOWN;
  }

  /**
   * Whether a request for this title (in this quality) failed. Such a title
   * keeps its status through cleanup: reset to Unknown, it would offer a new
   * request that its failed one refuses as a duplicate, instead of the
   * failed request's Retry.
   */
  protected hasFailedRequest(media: Media, is4k: boolean): boolean {
    return (media.requests ?? []).some(
      (request) =>
        request.is4k === is4k && request.status === MediaRequestStatus.FAILED
    );
  }

  /**
   * Resets a title no Radarr or Sonarr has, and declines its requests. Read
   * again first: asking the servers takes a while, and saving what was read
   * before would undo what changed since. False if it is no longer waiting.
   */
  protected async resetOrphan(
    mediaId: number,
    is4k: boolean
  ): Promise<boolean> {
    const mediaRepository = getRepository(Media);
    const statusField = is4k ? 'status4k' : 'status';
    const media = await mediaRepository.findOne({
      where: { id: mediaId },
      relations: { requests: true },
    });
    if (
      media?.[statusField] !== MediaStatus.PROCESSING ||
      // Still on its way there, such as waiting for another try.
      (media.requests ?? []).some((request) => isBeingSent(request.id))
    ) {
      return false;
    }
    media[statusField] = MediaStatus.UNKNOWN;
    for (const season of media.seasons) {
      if (season[statusField] === MediaStatus.PROCESSING) {
        season[statusField] = MediaStatus.UNKNOWN;
      }
    }
    await mediaRepository.save(media);
    await this.declineOrphanedRequests(media, is4k);
    return true;
  }

  /**
   * Declines APPROVED requests bound to media that has been orphaned before completion.
   * DECLINED clears the duplicate-request guard so the user can re-request it.
   * Callers must load the requests relation on the media.
   */
  protected async declineOrphanedRequests(
    media: Media,
    is4k: boolean,
    reason = 'not found in any Sonarr/Radarr server'
  ): Promise<void> {
    if (media.requests === undefined) {
      throw new Error(
        `declineOrphanedRequests called for media ${media.id} without the 'requests' relation loaded`
      );
    }

    const orphanedRequests = (media.requests ?? []).filter(
      (request) =>
        request.is4k === is4k && request.status === MediaRequestStatus.APPROVED
    );

    for (const request of orphanedRequests) {
      await this.declineRequest(media, request, reason);
    }
  }

  private async declineRequest(
    media: Media,
    request: MediaRequest,
    reason: string
  ): Promise<void> {
    request.status = MediaRequestStatus.DECLINED;
    // The AfterUpdate notification hook needs the media relation.
    request.media = media;
    await getRepository(MediaRequest).save(request);
    this.log(
      `Declined orphaned ${
        media.mediaType === MediaType.MOVIE ? 'movie' : 'series'
      } request ${request.id} for ${media.tmdbId} ${reason}.`,
      'info'
    );
  }

  private recordStatusReset(mediaId: number, is4k: boolean): void {
    if (!this.declineRequestsOnStatusReset) {
      return;
    }

    this.statusResetCandidates.set(`${mediaId}:${is4k}`, { mediaId, is4k });
  }

  private recordSeasonReset(
    mediaId: number,
    is4k: boolean,
    seasonNumber: number,
    scannedSeasons: ProcessableSeason[]
  ): void {
    const key = `${mediaId}:${is4k}`;
    const candidate = this.seasonResetCandidates.get(key) ?? {
      mediaId,
      is4k,
      seasonNumbers: new Set<number>(),
      scannedSeasons,
    };

    candidate.seasonNumbers.add(seasonNumber);
    candidate.scannedSeasons = scannedSeasons;
    this.seasonResetCandidates.set(key, candidate);
  }

  // Runs once the caller can answer for every server, not just the current one.
  protected async resolveStatusResets(
    isAbandoned: (media: Media, is4k: boolean, seasonNumber?: number) => boolean
  ): Promise<void> {
    const mediaRepository = getRepository(Media);

    for (const { mediaId, is4k } of this.statusResetCandidates.values()) {
      const media = await mediaRepository.findOne({
        where: { id: mediaId },
        relations: { requests: true },
      });

      if (!media || !isAbandoned(media, is4k)) {
        continue;
      }

      const statusField = is4k ? 'status4k' : 'status';

      // A show's status only ever changes through its season rollup.
      if (
        media.mediaType === MediaType.MOVIE &&
        media[statusField] === MediaStatus.PROCESSING
      ) {
        media[statusField] = MediaStatus.UNKNOWN;
        await mediaRepository.save(media);
      } else if (media[statusField] !== MediaStatus.UNKNOWN) {
        // Something finished or deleted it mid-run; it is no longer ours to reset.
        continue;
      }

      await this.declineOrphanedRequests(
        media,
        is4k,
        'reset to UNKNOWN after the Sonarr/Radarr entry went unmonitored with nothing downloaded'
      );
    }

    const requestRepository = getRepository(MediaRequest);
    const seasonRequestRepository = getRepository(SeasonRequest);

    for (const {
      mediaId,
      is4k,
      seasonNumbers,
      scannedSeasons,
    } of this.seasonResetCandidates.values()) {
      // Loaded without requests so the save cannot cascade back the season requests removed below.
      const media = await mediaRepository.findOne({ where: { id: mediaId } });

      if (!media) {
        continue;
      }

      const statusField = is4k ? 'status4k' : 'status';
      const abandoned = new Set<number>();
      let resetSeason = false;

      for (const season of media.seasons) {
        if (
          !seasonNumbers.has(season.seasonNumber) ||
          !isAbandoned(media, is4k, season.seasonNumber)
        ) {
          continue;
        }

        if (season[statusField] === MediaStatus.PROCESSING) {
          season[statusField] = MediaStatus.UNKNOWN;
          resetSeason = true;
        } else if (season[statusField] !== MediaStatus.UNKNOWN) {
          continue;
        }

        abandoned.add(season.seasonNumber);
      }

      if (abandoned.size === 0) {
        continue;
      }

      if (resetSeason) {
        media[statusField] = this.rollUpShowStatus(media, scannedSeasons, is4k);
      }

      const requests = await requestRepository.find({
        where: {
          media: { id: mediaId },
          is4k,
          status: MediaRequestStatus.APPROVED,
        },
      });
      const affected = requests.filter((request) =>
        request.seasons.some((s) => abandoned.has(s.seasonNumber))
      );
      const toDecline =
        media[statusField] === MediaStatus.UNKNOWN
          ? requests
          : affected.filter((request) =>
              request.seasons.every((s) => abandoned.has(s.seasonNumber))
            );

      for (const request of affected) {
        if (toDecline.includes(request)) {
          continue;
        }

        const removed = request.seasons.filter((s) =>
          abandoned.has(s.seasonNumber)
        );
        const remaining = request.seasons.filter(
          (s) => !abandoned.has(s.seasonNumber)
        );
        const removedNumbers = removed.map((s) => s.seasonNumber).join(', ');

        await seasonRequestRepository.remove(removed);
        this.log(
          `Removed season(s) ${removedNumbers} from series request ${request.id} for ${media.tmdbId} after Sonarr stopped pursuing them.`,
          'info'
        );

        // MediaSubscriber only runs when a media column changes, so nothing else would complete it.
        if (remaining.every((s) => s.status === MediaRequestStatus.COMPLETED)) {
          request.seasons = remaining;
          request.status = MediaRequestStatus.COMPLETED;
          await requestRepository.save(request);
        }
      }

      if (resetSeason) {
        await mediaRepository.save(media);
      }

      for (const request of toDecline) {
        await this.declineRequest(
          media,
          request,
          'after Sonarr stopped pursuing its requested seasons'
        );
      }
    }
  }

  /**
   * The media server lists this title, so downloads Radarr or Sonarr
   * imported for it before this scan began stop showing as on their way. An
   * episode it doesn't list yet stays, so the scan soon looks again.
   */
  private listed(
    media: Media | null | undefined,
    kind: 'movie' | 'series',
    is4k: boolean,
    fromMediaServer: boolean,
    seasons: ProcessableSeason[] = []
  ) {
    if (!media || !fromMediaServer) return;
    const serverId = is4k ? media.serviceId4k : media.serviceId;
    const externalId = is4k
      ? media.externalServiceId4k
      : media.externalServiceId;
    if (serverId == null || externalId == null) return;
    downloadTracker.forgetImported(
      kind,
      serverId,
      externalId,
      this.runStartedAt || Date.now(),
      (number, episode) => {
        const season = seasons.find((s) => s.seasonNumber === number);
        // All there by count, however its episodes are numbered.
        const whole =
          !!season &&
          (is4k ? season.episodes4k : season.episodes) >= season.totalEpisodes;
        return whole ? true : season?.listed?.has(episode);
      }
    );
  }

  private runStartedAt = 0;

  /** Records the library holding this item, if it is the title's item now. */
  private async place(
    media: Media,
    item: { kind: MediaServerKind; id: string } | undefined,
    is4k: boolean
  ) {
    if (!item || this.libraryItems?.server !== item.kind) return;
    if (media[MEDIA_ID[item.kind][is4k ? 1 : 0]] !== item.id) return;
    await this.libraryItems.place(media.id, is4k, item.id);
  }

  /** place() for a series, for each quality this scan found episodes of. */
  private async placeShow(
    media: Media,
    item: { kind: MediaServerKind; id: string } | undefined,
    seasons: ProcessableSeason[]
  ) {
    // As for the item ids: seasons TMDB reports as empty don't count.
    const found = seasons.filter((season) => season.totalEpisodes > 0);
    if (found.some((season) => season.episodes > 0)) {
      await this.place(media, item, false);
    }
    if (this.enable4kShow && found.some((season) => season.episodes4k > 0)) {
      await this.place(media, item, true);
    }
  }

  /**
   * A media server item belongs to one title. When the server rematches a
   * file to a different title, the old title loses the item; otherwise both
   * show as available. An old title that Sonarr or Radarr never had and no
   * other media server lists goes back to unknown; one they have keeps its
   * status for the availability sync to judge.
   */
  private async releaseElsewhere(media: Media, is4k: boolean) {
    const statusKey = is4k ? 'status4k' : 'status';
    const serviceKey = is4k ? 'serviceId4k' : 'serviceId';
    const repository = getRepository(Media);
    const keys = MEDIA_SERVER_KINDS.map((kind) => MEDIA_ID[kind][is4k ? 1 : 0]);
    for (const key of keys) {
      const id = media[key];
      if (!id) continue;
      const others = await repository.find({
        where: { mediaType: media.mediaType, [key]: id },
        relations: { seasons: true },
      });
      for (const other of others) {
        if (other.id === media.id || other.tmdbId === media.tmdbId) continue;
        other[key] = null as never;
        if (other[serviceKey] == null && !keys.some((k) => other[k])) {
          other[statusKey] = MediaStatus.UNKNOWN;
          for (const season of other.seasons ?? []) {
            season[statusKey] = MediaStatus.UNKNOWN;
          }
        }
        await repository.save(other);
        this.log(
          `The media server's item ${id} is now TMDB ${media.tmdbId}, no longer TMDB ${other.tmdbId}`,
          'info'
        );
      }
    }
  }

  /**
   * Call from a child class when a run starts. Returns the session id that
   * endRun needs.
   */
  protected startRun(): string {
    const settings = getSettings();
    const sessionId = randomUUID();
    this.sessionId = sessionId;
    this.runStartedAt = Date.now();
    this.statusResetCandidates.clear();
    this.seasonResetCandidates.clear();

    this.log('Scan starting', 'info', { sessionId });

    this.enable4kMovie = settings.radarr.some((radarr) => radarr.is4k);
    if (this.enable4kMovie) {
      this.log(
        'At least one 4K Radarr server was detected. 4K movie detection is now enabled',
        'info'
      );
    }

    this.enable4kShow = settings.sonarr.some((sonarr) => sonarr.is4k);
    if (this.enable4kShow) {
      this.log(
        'At least one 4K Sonarr server was detected. 4K series detection is now enabled',
        'info'
      );
    }

    this.running = true;

    return sessionId;
  }

  /** Call at the end of a run to clean up. */
  protected endRun(sessionId: string): void {
    if (this.sessionId === sessionId) {
      this.running = false;
    }
  }

  public cancel(): void {
    this.running = false;
  }

  protected async loop(
    processFn: (item: T) => Promise<void>,
    {
      start = 0,
      end = this.bundleSize,
      sessionId,
    }: {
      start?: number;
      end?: number;
      sessionId?: string;
    } = {}
  ): Promise<void> {
    const slicedItems = this.items.slice(start, end);

    if (!this.running) {
      throw new Error('Sync was aborted.');
    }

    if (this.sessionId !== sessionId) {
      throw new Error('New session was started. Old session aborted.');
    }

    if (start < this.items.length) {
      this.progress = start;
      await this.processItems(processFn, slicedItems);

      await new Promise<void>((resolve, reject) =>
        setTimeout(() => {
          this.loop(processFn, {
            start: start + this.bundleSize,
            end: end + this.bundleSize,
            sessionId,
          })
            .then(() => resolve())
            .catch((e) => reject(new Error(e.message)));
        }, this.updateRate)
      );
    }
  }

  private async processItems(
    processFn: (items: T) => Promise<void>,
    items: T[]
  ) {
    await Promise.all(
      items.map(async (item) => {
        await processFn(item);
      })
    );
  }

  protected log(
    message: string,
    level: 'info' | 'error' | 'debug' | 'warn' = 'debug',
    optional?: Record<string, unknown>
  ): void {
    logger[level](message, { label: this.scannerName, ...optional });
  }

  get protectedUpdateRate(): number {
    return this.updateRate;
  }

  get protectedBundleSize(): number {
    return this.bundleSize;
  }
}

export default BaseScanner;
