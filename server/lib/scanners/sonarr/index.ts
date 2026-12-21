import { getMetadataProvider } from '@server/api/metadata';
import type { SonarrSeries } from '@server/api/servarr/sonarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import TheMovieDb from '@server/api/themoviedb';
import type {
  TmdbTvDetails,
  TmdbTvScanDetails,
} from '@server/api/themoviedb/interfaces';
import { MediaStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { detectAnime } from '@server/lib/animeDecision';
import { settleAwaitingSeasons } from '@server/lib/awaitingSeasons';
import type {
  ProcessableSeason,
  RunnableScanner,
  StatusBase,
} from '@server/lib/scanners/baseScanner';
import BaseScanner from '@server/lib/scanners/baseScanner';
import type { SonarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import { uniqWith } from 'lodash';

type SyncStatus = StatusBase & {
  currentServer: SonarrSettings;
  servers: SonarrSettings[];
};

class SonarrScanner
  extends BaseScanner<SonarrSeries>
  implements RunnableScanner<SyncStatus>
{
  protected declineRequestsOnStatusReset = true;
  private servers: SonarrSettings[];
  private currentServer: SonarrSettings;
  private sonarrApi: SonarrAPI;
  private scannedTvdbIds: Set<number> = new Set();
  private scanned4kTvdbIds: Set<number> = new Set();
  // Keyed by TMDB id: after TheTVDB merges or renumbers a series, Sonarr's
  // TVDB id differs from the one Seerr stored.
  private scannedTmdbIds: Set<number> = new Set();
  private scanned4kTmdbIds: Set<number> = new Set();
  // Season numbers keyed on tmdbId, as media.tvdbId can be null. Excludes unmonitored seasons.
  private processingTmdbIds: Map<number, Set<number>> = new Map();
  private processing4kTmdbIds: Map<number, Set<number>> = new Map();
  // Series Sonarr lists no seasons for, so it can't say they were abandoned.
  private unlistedTmdbIds: Set<number> = new Set();
  private unlisted4kTmdbIds: Set<number> = new Set();
  // A lookup can fail before its tmdbId is known, so failures are matched via other servers' lookups.
  private failedTvdbIds: Set<number> = new Set();
  private failed4kTvdbIds: Set<number> = new Set();
  private tmdbIdsByTvdbId: Map<number, number> = new Map();
  private didScanStandard = false;
  private didScan4k = false;
  private serverReturnedEmpty = false;
  private server4kReturnedEmpty = false;

  constructor() {
    super('Sonarr Scan', { bundleSize: 50 });
  }

  public status(): SyncStatus {
    return {
      running: this.running,
      progress: this.progress,
      total: this.items.length,
      currentServer: this.currentServer,
      servers: this.servers,
    };
  }

  public async run(): Promise<void> {
    const settings = getSettings();
    const sessionId = this.startRun();
    this.scannedTvdbIds.clear();
    this.scanned4kTvdbIds.clear();
    this.scannedTmdbIds.clear();
    this.scanned4kTmdbIds.clear();
    this.processingTmdbIds.clear();
    this.processing4kTmdbIds.clear();
    this.unlistedTmdbIds.clear();
    this.unlisted4kTmdbIds.clear();
    this.failedTvdbIds.clear();
    this.failed4kTvdbIds.clear();
    this.tmdbIdsByTvdbId.clear();
    this.didScanStandard = false;
    this.didScan4k = false;
    this.serverReturnedEmpty = false;
    this.server4kReturnedEmpty = false;

    try {
      this.servers = uniqWith(settings.sonarr, (sonarrA, sonarrB) => {
        return (
          sonarrA.hostname === sonarrB.hostname &&
          sonarrA.port === sonarrB.port &&
          sonarrA.baseUrl === sonarrB.baseUrl
        );
      });

      // Servers that didn't answer: nothing is known of what they have.
      const unread = new Set<(typeof this.servers)[number]>();
      for (const server of this.servers) {
        this.currentServer = server;
        if (server.syncEnabled) {
          this.log(
            `Beginning to process Sonarr server: ${server.name}`,
            'info'
          );

          this.sonarrApi = new SonarrAPI({
            apiKey: server.apiKey,
            url: SonarrAPI.buildUrl(server, '/api/v3'),
          });

          try {
            this.items = await this.sonarrApi.getSeries();
          } catch (e) {
            // Only this server is passed over: the others still have news.
            unread.add(server);
            this.log(
              `Could not read Sonarr server ${server.name}. Skipping it.`,
              'error',
              { errorMessage: e instanceof Error ? e.message : String(e) }
            );
            continue;
          }

          const server4k = this.enable4kShow && server.is4k;
          if (server4k) {
            this.didScan4k = true;
          } else {
            this.didScanStandard = true;
          }

          if (this.items.length === 0) {
            if (server4k) {
              this.server4kReturnedEmpty = true;
            } else {
              this.serverReturnedEmpty = true;
            }
            this.log(
              `Sonarr server ${server.name} returned no series. Orphan cleanup for this profile type will be skipped.`,
              'warn'
            );
          }

          await this.loop(this.processSonarrSeries.bind(this), { sessionId });
        } else {
          this.log(`Sync not enabled. Skipping Sonarr server: ${server.name}`);
        }
      }

      // Clean up only if every server of this type syncs and answered;
      // otherwise orphaned media can’t be told from media on an unscanned
      // server (e.g. separate instances for anime, regional content or
      // languages).
      const allStandardScanned = this.servers
        .filter((s) => !this.enable4kShow || !s.is4k)
        .every((s) => s.syncEnabled && !unread.has(s));
      const all4kScanned = this.servers
        .filter((s) => this.enable4kShow && s.is4k)
        .every((s) => s.syncEnabled && !unread.has(s));

      if (!allStandardScanned) {
        this.didScanStandard = false;
      }
      if (!all4kScanned) {
        this.didScan4k = false;
      }

      if (this.serverReturnedEmpty) {
        this.didScanStandard = false;
      }
      if (this.server4kReturnedEmpty) {
        this.didScan4k = false;
      }

      await this.resolveStatusResets((media, is4k, seasonNumber) => {
        const scanComplete = is4k ? this.didScan4k : this.didScanStandard;
        const failedToScan = [
          ...(is4k ? this.failed4kTvdbIds : this.failedTvdbIds),
        ].some((tvdbId) => this.tmdbIdsByTvdbId.get(tvdbId) === media.tmdbId);
        const processingIds = is4k
          ? this.processing4kTmdbIds
          : this.processingTmdbIds;
        const unlisted = is4k ? this.unlisted4kTmdbIds : this.unlistedTmdbIds;

        return (
          scanComplete &&
          !failedToScan &&
          !unlisted.has(media.tmdbId) &&
          (seasonNumber === undefined
            ? !processingIds.has(media.tmdbId)
            : !processingIds.get(media.tmdbId)?.has(seasonNumber))
        );
      });

      await this.cleanupOrphanedShows();
      this.log('Sonarr scan complete', 'info');
    } catch (e) {
      this.log('Scan interrupted', 'error', { errorMessage: e.message });
    } finally {
      this.endRun(sessionId);
    }
  }

  private async processSonarrSeries(sonarrSeries: SonarrSeries) {
    const server4k = this.enable4kShow && this.currentServer.is4k;
    if (server4k) {
      this.scanned4kTvdbIds.add(sonarrSeries.tvdbId);
    } else {
      this.scannedTvdbIds.add(sonarrSeries.tvdbId);
    }

    try {
      const mediaRepository = getRepository(Media);
      const processableSeasons: ProcessableSeason[] = [];
      let tvShow: TmdbTvScanDetails | TmdbTvDetails;

      // The title sent to this Sonarr series first: a title saved without
      // its TVDB id (another title holds it) is only found this way, and the
      // TVDB id would find that other title instead.
      const media =
        (await mediaRepository.findOne({
          where: {
            mediaType: MediaType.TV,
            [server4k ? 'serviceId4k' : 'serviceId']: this.currentServer.id,
            [server4k ? 'externalServiceId4k' : 'externalServiceId']:
              sonarrSeries.id,
          },
        })) ??
        (await mediaRepository.findOne({
          where: { tvdbId: sonarrSeries.tvdbId },
        }));

      if (!media || !media.tmdbId) {
        tvShow = await this.tmdb.getShowByTvdbIdForScan({
          tvdbId: sonarrSeries.tvdbId,
        });
      } else {
        tvShow = await this.tmdb.getTvShowForScan({ tvId: media.tmdbId });
      }

      const tmdbId = tvShow.id;
      (server4k ? this.scanned4kTmdbIds : this.scannedTmdbIds).add(tmdbId);
      this.tmdbIdsByTvdbId.set(sonarrSeries.tvdbId, tmdbId);
      const metadataProvider = detectAnime(tvShow)
        ? await getMetadataProvider('anime')
        : await getMetadataProvider('tv');

      if (!(metadataProvider instanceof TheMovieDb)) {
        tvShow = await metadataProvider.getTvShow({ tvId: tmdbId });
      }

      const settings = getSettings();

      // A series just added to Sonarr may have no seasons until TheTVDB
      // supplies them. If monitored, treat them as coming; reading them as
      // unmonitored would decline its request.
      const seasonsNotListedYet =
        sonarrSeries.seasons.length === 0 && sonarrSeries.monitored;
      // Requested before Sonarr listed them: coming, and monitored now if
      // Sonarr has started listing them.
      const awaiting = await settleAwaitingSeasons({
        sonarr: this.sonarrApi,
        series: sonarrSeries,
        tmdbId,
        serverId: this.currentServer.id,
        is4k: server4k,
      });

      const filteredSeasons = tvShow.seasons
        .filter(
          (sn) => settings.main.enableSpecialEpisodes || sn.season_number !== 0
        )
        .map((season) => {
          const sonarrSeason = sonarrSeries.seasons.find(
            (s) => s.seasonNumber === season.season_number
          );
          if (!sonarrSeason) {
            return {
              seasonNumber: season.season_number,
              episodeCount: season.episode_count,
              monitored:
                seasonsNotListedYet || awaiting.has(season.season_number),
              statistics: {
                episodeFileCount: 0,
                totalEpisodeCount: season.episode_count,
              },
            };
          } else if (awaiting.has(season.season_number)) {
            return { ...sonarrSeason, monitored: true };
          } else {
            return sonarrSeason;
          }
        });

      for (const season of filteredSeasons) {
        const totalAvailableEpisodes = season.statistics?.episodeFileCount ?? 0;

        processableSeasons.push({
          seasonNumber: season.seasonNumber,
          episodes: !server4k ? totalAvailableEpisodes : 0,
          episodes4k: server4k ? totalAvailableEpisodes : 0,
          totalEpisodes: season.statistics?.totalEpisodeCount ?? 0,
          processing: season.monitored && totalAvailableEpisodes === 0,
          is4kOverride: server4k,
        });
      }

      const processing = server4k
        ? this.processing4kTmdbIds
        : this.processingTmdbIds;

      // With no seasons listed, Sonarr can't say the series was abandoned, so
      // its request is never declined for that.
      if (sonarrSeries.seasons.length === 0) {
        (server4k ? this.unlisted4kTmdbIds : this.unlistedTmdbIds).add(tmdbId);
      }

      for (const season of processableSeasons) {
        if (season.processing) {
          processing.set(
            tmdbId,
            (processing.get(tmdbId) ?? new Set<number>()).add(
              season.seasonNumber
            )
          );
        }
      }

      await this.processShow(tmdbId, sonarrSeries.tvdbId, processableSeasons, {
        serviceId: this.currentServer.id,
        externalServiceId: sonarrSeries.id,
        externalServiceSlug: sonarrSeries.titleSlug,
        title: sonarrSeries.title,
        is4k: server4k,
      });
    } catch (e) {
      (server4k ? this.failed4kTvdbIds : this.failedTvdbIds).add(
        sonarrSeries.tvdbId
      );
      const message = String(e.message ?? '');
      const notInTmdb =
        message.includes('No show returned from API') ||
        message.includes('Failed to fetch TV show scan details');

      this.log(
        notInTmdb
          ? 'Skipping series TMDB has no record of'
          : 'Failed to process Sonarr media',
        notInTmdb ? 'debug' : 'error',
        {
          errorMessage: e.message,
          title: sonarrSeries.title,
        }
      );
    }
  }

  private async existsInAnyServer(
    tvdbId: number,
    is4k: boolean
  ): Promise<boolean> {
    const servers = this.servers.filter(
      (server) =>
        server.syncEnabled && (this.enable4kShow && server.is4k) === is4k
    );

    for (const server of servers) {
      try {
        const api = new SonarrAPI({
          apiKey: server.apiKey,
          url: SonarrAPI.buildUrl(server, '/api/v3'),
        });
        const series = await api.getLibrarySeriesByTvdbId(tvdbId);

        if (series.some((show) => show.tvdbId === tvdbId)) {
          return true;
        }
      } catch (e) {
        this.log(
          `Could not confirm series ${tvdbId} against Sonarr server ${server.name}. Skipping cleanup for it.`,
          'warn',
          { errorMessage: e.message }
        );
        return true;
      }
    }

    return false;
  }

  private async cleanupOrphanedShows(): Promise<void> {
    const mediaRepository = getRepository(Media);

    if (this.didScanStandard) {
      const processingShows = await mediaRepository.find({
        where: { mediaType: MediaType.TV, status: MediaStatus.PROCESSING },
        relations: { seasons: true, requests: true },
      });

      for (const media of processingShows) {
        if (
          media.tvdbId &&
          !this.scannedTvdbIds.has(media.tvdbId) &&
          !this.scannedTmdbIds.has(media.tmdbId)
        ) {
          if (
            this.hasFailedRequest(media, false) ||
            (await this.existsInAnyServer(media.tvdbId, false))
          ) {
            continue;
          }

          media.status = MediaStatus.UNKNOWN;
          for (const season of media.seasons) {
            if (season.status === MediaStatus.PROCESSING) {
              season.status = MediaStatus.UNKNOWN;
            }
          }
          await mediaRepository.save(media);
          await this.declineOrphanedRequests(media, false);
          this.log(
            `Show ${media.tmdbId} (tvdb: ${media.tvdbId}) not found in any Sonarr server. Status reset to UNKNOWN.`,
            'info'
          );
        }
      }
    } else {
      this.log(
        'Skipping orphaned show cleanup: no standard Sonarr servers were scanned.',
        'info'
      );
    }

    if (this.didScan4k) {
      const processing4kShows = await mediaRepository.find({
        where: { mediaType: MediaType.TV, status4k: MediaStatus.PROCESSING },
        relations: { seasons: true, requests: true },
      });

      for (const media of processing4kShows) {
        if (
          media.tvdbId &&
          !this.scanned4kTvdbIds.has(media.tvdbId) &&
          !this.scanned4kTmdbIds.has(media.tmdbId)
        ) {
          if (
            this.hasFailedRequest(media, true) ||
            (await this.existsInAnyServer(media.tvdbId, true))
          ) {
            continue;
          }

          media.status4k = MediaStatus.UNKNOWN;
          for (const season of media.seasons) {
            if (season.status4k === MediaStatus.PROCESSING) {
              season.status4k = MediaStatus.UNKNOWN;
            }
          }
          await mediaRepository.save(media);
          await this.declineOrphanedRequests(media, true);
          this.log(
            `Show ${media.tmdbId} (tvdb: ${media.tvdbId}) not found in any 4K Sonarr server. 4K status reset to UNKNOWN.`,
            'info'
          );
        }
      }
    } else if (this.enable4kShow) {
      this.log(
        'Skipping orphaned 4K show cleanup: no 4K Sonarr servers were scanned.',
        'info'
      );
    }
  }
}

export const sonarrScanner = new SonarrScanner();
