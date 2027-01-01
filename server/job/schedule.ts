import blocklistedTagsProcessor from '@server/job/blocklistedTagsProcessor';
import agent from '@server/lib/agent';
import animeCheck, { animeCheckEnabled } from '@server/lib/animeCheck';
import availabilitySync from '@server/lib/availabilitySync';
import catchNew from '@server/lib/backfill/catchNew';
import backfill from '@server/lib/backfill/engine';
import { maintenanceStatus, runDbMaintenance } from '@server/lib/dbMaintenance';
import downloadCheck from '@server/lib/downloadCheck';
import downloadTracker from '@server/lib/downloadtracker';
import episodeSync from '@server/lib/episodeSync';
import futureSeasons from '@server/lib/futureSeasons';
import healthAlerts from '@server/lib/healthAlerts';
import ImageProxy, { IMAGE_CACHES } from '@server/lib/imageproxy';
import matchWatch from '@server/lib/matchWatch';
import type { MediaServerKind } from '@server/lib/mediaServers';
import { connectedServers, serverName } from '@server/lib/mediaServers';
import { musicReady } from '@server/lib/music/access';
import blockedImports from '@server/lib/music/blockedImports';
import directSongs from '@server/lib/music/directSongs';
import songFetcher from '@server/lib/music/songFetch';
import notificationReconciler from '@server/lib/notificationReconciler';
import playlists from '@server/lib/playlists';
import { plexListSync } from '@server/lib/plexLists';
import plexMatchCheck from '@server/lib/plexMatchCheck';
import plexUserImport from '@server/lib/plexUserImport';
import {
  qualityCheckRunning,
  runQualityCheck,
} from '@server/lib/quality/check';
import refreshToken from '@server/lib/refreshToken';
import { jellyfinScanners } from '@server/lib/scanners/jellyfin';
import { musicFullScan, musicSync } from '@server/lib/scanners/music';
import { plexFullScanner, plexRecentScanner } from '@server/lib/scanners/plex';
import { radarrScanner } from '@server/lib/scanners/radarr';
import { siloFullScanner, siloRecentScanner } from '@server/lib/scanners/silo';
import { sonarrScanner } from '@server/lib/scanners/sonarr';
import type { JobId } from '@server/lib/settings';
import Settings, { getSettings } from '@server/lib/settings';
import { finishSiloReset } from '@server/lib/siloConnect';
import { siloHistorySync } from '@server/lib/siloHistory';
import userAccessCheck from '@server/lib/userAccessCheck';
import watchlistSync from '@server/lib/watchlistsync';
import logger from '@server/logger';
import schedule from 'node-schedule';

interface ScheduledJob {
  id: JobId;
  /**
   * The media server this job uses; registered only while it's connected
   * (refreshMediaServerJobs).
   */
  server?: MediaServerKind;
  /** A music job, registered only while music is set up and enabled. */
  music?: boolean;
  job: schedule.Job;
  name: string;
  type: 'process' | 'command';
  interval: 'seconds' | 'minutes' | 'hours' | 'days' | 'fixed';
  cronSchedule: string;
  running?: () => boolean;
  cancelFn?: () => void;
  /** Switched off in its settings: listed as off, and never runs. */
  off?: () => boolean;
}

export const scheduledJobs: ScheduledJob[] = [];

/**
 * Wraps a job's work so anything it throws is logged and dropped: an unhandled
 * rejection stops the server. Logs only message and stack, since API client
 * errors carry the request, API key included.
 */
export const runJob =
  (name: string, work: () => unknown) => async (): Promise<void> => {
    try {
      await work();
    } catch (e) {
      logger.error(`Scheduled job failed: ${name}`, {
        label: 'Jobs',
        errorMessage: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      });
    }
  };

/** A job to register: a ScheduledJob without what its schedule gives it. */
type JobSpec = Omit<ScheduledJob, 'job' | 'cronSchedule'> & {
  /** Logs each start at this level; not logged when left out. */
  log?: 'info' | 'debug';
  run: () => unknown;
};

/**
 * Schedules a job as saved in settings, or by its default when the saved
 * schedule can't be read (blank would run it every minute).
 */
const scheduled = ({ log, run, ...spec }: JobSpec): ScheduledJob => {
  const work = runJob(spec.name, () => {
    if (log) {
      logger[log](`Starting scheduled job: ${spec.name}`, { label: 'Jobs' });
    }
    return run();
  });
  const saved: unknown = getSettings().jobs[spec.id]?.schedule;
  const job =
    typeof saved === 'string' && saved.trim()
      ? schedule.scheduleJob(saved, work)
      : null;
  if (job) {
    return { ...spec, cronSchedule: saved as string, job };
  }

  const cronSchedule = new Settings().jobs[spec.id].schedule;
  logger.error(`Invalid schedule for ${spec.name}; using its default`, {
    label: 'Jobs',
    schedule: saved,
    default: cronSchedule,
  });
  return {
    ...spec,
    cronSchedule,
    job: schedule.scheduleJob(cronSchedule, work),
  };
};

/** The full and recently added scanners of Jellyfin, Emby or Silo. */
const scannersOf = (kind: Exclude<MediaServerKind, 'plex'>) =>
  kind === 'silo'
    ? { full: siloFullScanner, recent: siloRecentScanner }
    : jellyfinScanners(kind);

const recentScanner = (kind: MediaServerKind) =>
  kind === 'plex' ? plexRecentScanner : scannersOf(kind).recent;

/** Jobs for one media server, registered while it's connected. */
const mediaServerJobs = (kind: MediaServerKind): JobSpec[] => {
  if (kind === 'plex') {
    return [
      {
        id: 'plex-recently-added-scan',
        server: 'plex',
        name: 'Plex Recently Added Scan',
        type: 'process',
        interval: 'minutes',
        log: 'info',
        run: () => plexRecentScanner.run(),
        running: () => plexRecentScanner.status().running,
        cancelFn: () => plexRecentScanner.cancel(),
      },
      {
        id: 'plex-full-scan',
        server: 'plex',
        name: 'Plex Full Library Scan',
        type: 'process',
        interval: 'hours',
        log: 'info',
        run: () => plexFullScanner.run(),
        running: () => plexFullScanner.status().running,
        cancelFn: () => plexFullScanner.cancel(),
      },
      {
        id: 'plex-refresh-token',
        server: 'plex',
        name: 'Plex Refresh Token',
        type: 'process',
        interval: 'fixed',
        log: 'info',
        run: () => refreshToken.run(),
      },
      // Creates accounts for new Plex friends when Add Plex users is
      // on.
      {
        id: 'plex-user-import',
        server: 'plex',
        name: 'Plex User Import',
        type: 'process',
        interval: 'hours',
        log: 'debug',
        run: () => plexUserImport.run(),
      },
    ];
  }

  const name = serverName(kind);
  const scanners = scannersOf(kind);
  // Silo's play history is copied here (lib/siloHistory).
  const history: JobSpec[] =
    kind === 'silo'
      ? [
          {
            id: 'silo-history-sync',
            server: 'silo',
            name: 'Silo Watch History Sync',
            type: 'process',
            interval: 'minutes',
            // A different Silo's reset left part-way is finished first.
            run: () => finishSiloReset().then(() => siloHistorySync.run()),
            running: () => siloHistorySync.running(),
          },
        ]
      : [];
  const recentId = `${kind}-recently-added-scan` as const;
  const fullId = `${kind}-full-scan` as const;

  return [
    {
      id: recentId,
      server: kind,
      name: `${name} Recently Added Scan`,
      type: 'process',
      interval: 'minutes',
      log: 'info',
      run: () => scanners.recent.run(),
      running: () => scanners.recent.status().running,
      cancelFn: () => scanners.recent.cancel(),
    },
    {
      id: fullId,
      server: kind,
      name: `${name} Full Library Scan`,
      type: 'process',
      interval: 'hours',
      run: () => {
        logger.info(`Starting scheduled job: ${name} Full Scan`, {
          label: 'Jobs',
        });
        return scanners.full.run();
      },
      running: () => scanners.full.status().running,
      cancelFn: () => scanners.full.cancel(),
    },
    ...history,
  ];
};

/**
 * Music jobs, registered while music is set up and enabled. Each run reads
 * every connected server's music libraries and Lidarr.
 */
const musicJobs = (): JobSpec[] => {
  if (!musicReady()) {
    return [];
  }
  return [
    {
      id: 'music-sync',
      music: true,
      name: 'Music Sync',
      type: 'process',
      interval: 'minutes',
      log: 'debug',
      // Then Lidarr downloads stuck before import, for requested songs
      // (lib/music/blockedImports).
      run: () => musicSync.run().finally(() => blockedImports.run()),
      running: () => musicSync.status().running,
      cancelFn: () => musicSync.cancel(),
    },
    {
      id: 'music-full-scan',
      music: true,
      name: 'Music Full Scan',
      type: 'process',
      interval: 'hours',
      log: 'info',
      run: () => musicFullScan.run(),
      running: () => musicFullScan.status().running,
      cancelFn: () => musicFullScan.cancel(),
    },
    {
      id: 'playlist-sync',
      music: true,
      name: 'Playlist Sync',
      type: 'process',
      interval: 'hours',
      log: 'debug',
      run: () => playlists.sync(),
      running: () => playlists.isRunning(),
    },
  ];
};

/**
 * Registers jobs for exactly the connected media servers, so scans start or
 * stop without a restart when a server is added or removed. Existing jobs are
 * rescheduled from their saved schedules; a running scan on a still-connected
 * server continues, one on a removed server is stopped.
 */
export const refreshMediaServerJobs = (): void => {
  const servers = connectedServers();

  for (let i = scheduledJobs.length - 1; i >= 0; i--) {
    const job = scheduledJobs[i];
    if (!job.server) continue;
    job.job.cancel();
    if (!servers.includes(job.server)) {
      job.cancelFn?.();
    }
    scheduledJobs.splice(i, 1);
  }

  scheduledJobs.unshift(...servers.flatMap(mediaServerJobs).map(scheduled));
};

/** Set by startJobs; no jobs are registered before then. */
let started = false;

/**
 * Registers music jobs only while music is set up and enabled. Called when a
 * Lidarr is added, changed or removed, or music is toggled globally. A running
 * music scan stops when music is disabled.
 */
export const refreshMusicJobs = (): void => {
  if (!started) {
    return;
  }
  const music = musicReady();
  for (let i = scheduledJobs.length - 1; i >= 0; i--) {
    const job = scheduledJobs[i];
    if (!job.music) continue;
    job.job.cancel();
    if (!music) {
      job.cancelFn?.();
    }
    scheduledJobs.splice(i, 1);
  }
  scheduledJobs.push(...musicJobs().map(scheduled));
};

const addJob = (spec: JobSpec): void => {
  scheduledJobs.push(scheduled(spec));
};

export const startJobs = (): void => {
  // On restart (e.g. a media server set up later), replace scheduled jobs
  // rather than duplicating them. Running jobs finish; only future runs are
  // cancelled.
  if (started) {
    scheduledJobs.forEach((scheduledJob) => scheduledJob.job.cancel());
    scheduledJobs.length = 0;
  }
  started = true;

  // Each connected media server's scans, primary first.
  refreshMediaServerJobs();

  refreshMusicJobs();

  // Watchlist sync: Plex watchlists, and public Trakt watchlists on any media
  // server, then Plex lists with auto-request on. The id is kept so saved
  // schedules carry over. Edited in minutes since it runs every few.
  addJob({
    id: 'plex-watchlist-sync',
    name: 'Watchlist Sync',
    type: 'process',
    interval: 'minutes',
    log: 'info',
    // Plex lists with auto-request on, after the watchlists.
    run: () => watchlistSync.syncWatchlist().then(() => plexListSync.run()),
    running: () => watchlistSync.running || plexListSync.running,
  });

  addJob({
    id: 'radarr-scan',
    name: 'Radarr Scan',
    type: 'process',
    interval: 'hours',
    log: 'info',
    run: () => radarrScanner.run(),
    running: () => radarrScanner.status().running,
    cancelFn: () => radarrScanner.cancel(),
  });

  addJob({
    id: 'sonarr-scan',
    name: 'Sonarr Scan',
    type: 'process',
    interval: 'hours',
    log: 'info',
    run: () => sonarrScanner.run(),
    running: () => sonarrScanner.status().running,
    cancelFn: () => sonarrScanner.cancel(),
  });

  // Checks media is still in the media server, Sonarr and Radarr libraries.
  addJob({
    id: 'availability-sync',
    name: 'Media Availability Sync',
    type: 'process',
    interval: 'hours',
    log: 'info',
    run: () => availabilitySync.run(),
    running: () => availabilitySync.running,
    cancelFn: () => availabilitySync.cancel(),
  });

  // Also checks just-imported requested titles on each media server, in case
  // one was matched to another title (lib/matchWatch).
  addJob({
    id: 'download-sync',
    name: 'Download Sync',
    type: 'command',
    interval: 'seconds',
    log: 'debug',
    run: async () => {
      try {
        await downloadTracker.updateDownloads();
      } finally {
        // Reads the media servers, not the queues, so it runs even if a queue
        // can't be read.
        await matchWatch.run();
      }
    },
  });
  downloadTracker.onEachImport((imported) => matchWatch.noteImports(imported));

  // A minute after a Radarr or Sonarr import, run every connected server's
  // recently added scan (retrying each minute a few times until it lists the
  // title), so it shows available before the next scheduled scan. Music Sync
  // runs with them. One failing scan doesn't hold up the others.
  downloadTracker.whenImported(async () => {
    const scanners: { run: () => Promise<void> }[] = connectedServers()
      .map(recentScanner)
      .filter((scanner) => !scanner.status().running);
    // Music Sync reads every server's newly added music, and Lidarr's.
    if (musicReady() && !musicSync.status().running) {
      scanners.push(musicSync);
    }
    if (!scanners.length) return;
    logger.info('Downloads were imported; running the recently added scan', {
      label: 'Jobs',
      awaiting: downloadTracker.awaitingListing().slice(0, 5),
    });
    await Promise.allSettled(scanners.map((scanner) => scanner.run()));
  });

  // Per-episode availability from Sonarr.
  addJob({
    id: 'episode-sync',
    name: 'Episode Sync',
    type: 'process',
    interval: 'minutes',
    log: 'debug',
    run: () => episodeSync.run(),
  });

  // Requests followed series' new seasons as they premiere.
  addJob({
    id: 'future-seasons',
    name: 'Future Season Requests',
    type: 'process',
    interval: 'hours',
    log: 'debug',
    run: () => futureSeasons.run(),
  });

  // Catches availability and failure notifications the subscribers missed.
  addJob({
    id: 'notification-reconcile',
    name: 'Notification Reconcile',
    type: 'process',
    interval: 'minutes',
    log: 'debug',
    run: () => notificationReconciler.run(),
  });

  addJob({
    id: 'download-sync-reset',
    name: 'Download Sync Reset',
    type: 'command',
    interval: 'hours',
    log: 'info',
    run: () => downloadTracker.resetDownloadTracker(),
  });

  addJob({
    id: 'image-cache-cleanup',
    name: 'Image Cache Cleanup',
    type: 'process',
    interval: 'hours',
    log: 'info',
    // Evict images unseen for a month past expiry, from every source, then
    // least recently used ones to stay under the limit. Expired images seen
    // since are kept and revalidated on next request.
    run: async () => {
      for (const source of IMAGE_CACHES) {
        await ImageProxy.clearCache(source);
      }
      await ImageProxy.trimToLimit();
    },
  });

  addJob({
    id: 'process-blocklisted-tags',
    name: 'Process Blocklisted Tags',
    type: 'process',
    interval: 'days',
    log: 'info',
    run: () => blocklistedTagsProcessor.run(),
    running: () => blocklistedTagsProcessor.status().running,
    cancelFn: () => blocklistedTagsProcessor.cancel(),
  });

  // Report only: Sonarr series and Radarr movies whose anime status disagrees
  // with Seerr's. Changes nothing. Off while anime is off or the check is
  // switched off (Settings → Services → Anime).
  addJob({
    id: 'anime-check',
    name: 'Anime Check',
    type: 'process',
    interval: 'days',
    run: () => {
      if (!animeCheckEnabled()) {
        return;
      }
      logger.info('Starting scheduled job: Anime Check', { label: 'Jobs' });
      return animeCheck.run();
    },
    running: () => animeCheck.status().running,
    cancelFn: () => animeCheck.cancel(),
    off: () => !animeCheckEnabled(),
  });

  // Finds stuck series and searches a few each run. No-op until enabled and set
  // up in Settings → Backfill.
  addJob({
    id: 'backfill-scan',
    name: 'Backfill Scan',
    type: 'process',
    interval: 'hours',
    log: 'info',
    run: () => backfill.scan(),
    running: () => backfill.status().running,
    cancelFn: () => backfill.cancel(),
  });

  // Advances approved backfills: downloading, importing, cleaning up.
  addJob({
    id: 'backfill-monitor',
    name: 'Backfill Downloads',
    type: 'process',
    interval: 'fixed',
    run: async () => {
      // Also songs taken from albums, via Backfill's indexers and client;
      // each runs regardless of the other failing.
      const [series, songs] = await Promise.allSettled([
        backfill.tick(),
        songFetcher.tick(),
      ]);
      // After the other songs, which share slskd; it logs its own trouble.
      void directSongs.tick().catch((e) =>
        logger.warn('Songs saved directly could not move along', {
          label: 'Jobs',
          errorMessage: e instanceof Error ? e.message : String(e),
        })
      );
      // Catch New Episodes paces itself (every 15 minutes) and logs its
      // own trouble; it never holds up the downloads.
      void catchNew.tick().catch((e) =>
        logger.warn('Catch New Episodes could not look', {
          label: 'Catch New Episodes',
          errorMessage: e instanceof Error ? e.message : String(e),
        })
      );
      // What the daily limit held back starts as it frees up (hourly).
      void agent.takeLater().catch((e) =>
        logger.warn('Could not start what the admin agent kept for later', {
          label: 'Jobs',
          errorMessage: e instanceof Error ? e.message : String(e),
        })
      );
      // Downloads the admin agent gave up on get a later round (hourly).
      void agent.retryGaveUp().catch((e) =>
        logger.warn('Could not give the admin agent a later round', {
          label: 'Jobs',
          errorMessage: e instanceof Error ? e.message : String(e),
        })
      );
      // Only the first failure is thrown, so log the other.
      if (series.status === 'rejected' && songs.status === 'rejected') {
        logger.error('Songs taken from albums could not move along', {
          label: 'Jobs',
          errorMessage:
            songs.reason instanceof Error
              ? songs.reason.message
              : String(songs.reason),
        });
      }
      for (const result of [series, songs]) {
        if (result.status === 'rejected') throw result.reason;
      }
    },
    running: () => backfill.monitorStatus().running || songFetcher.isRunning(),
  });

  // Checks Radarr and Sonarr grabs and stuck imports (lib/downloadCheck). No-op
  // until enabled in Settings → Backfill; needs nothing else from Backfill.
  addJob({
    id: 'download-check',
    name: 'Download Check',
    type: 'process',
    interval: 'seconds',
    run: () => downloadCheck.run(),
    running: () => downloadCheck.status().running,
  });

  // Quality profiles (Settings → Quality). No-op until an admin manages a
  // server there or enables Backfill's step-down.
  addJob({
    id: 'quality-check',
    name: 'Quality Profiles Check',
    type: 'process',
    interval: 'hours',
    run: runQualityCheck,
    running: qualityCheckRunning,
  });

  // Report only: folders a media server matched to a different title than
  // Sonarr or Radarr has (Settings → Health), on every connected server. The id
  // is kept so saved schedules carry over.
  if (connectedServers().length) {
    addJob({
      id: 'plex-match-check',
      name: 'Match Check',
      type: 'process',
      interval: 'days',
      log: 'info',
      run: () => plexMatchCheck.run(),
      running: () => plexMatchCheck.status().running,
      cancelFn: () => plexMatchCheck.cancel(),
    });
  }

  // Removes people the media server no longer has, when that's on.
  addJob({
    id: 'user-access-check',
    name: 'User Access Check',
    type: 'process',
    interval: 'hours',
    run: () => userAccessCheck.run(),
    running: () => userAccessCheck.running,
  });

  // Alerts admins when a connected service newly has a problem listed on the
  // Health page.
  addJob({
    id: 'health-watch',
    name: 'Health Alerts',
    type: 'process',
    interval: 'minutes',
    run: () => healthAlerts.run(),
    running: () => false,
  });

  addJob({
    id: 'database-maintenance',
    name: 'Database Maintenance',
    type: 'process',
    interval: 'days',
    log: 'info',
    // Maintenance logs its own failure.
    run: () => runDbMaintenance().catch(() => undefined),
    running: () => maintenanceStatus().running,
  });

  logger.info('Scheduled jobs loaded', { label: 'Jobs' });
};
