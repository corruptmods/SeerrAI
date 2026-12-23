import RadarrAPI from '@server/api/servarr/radarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import type { User } from '@server/entity/User';
import backfill from '@server/lib/backfill/engine';
import downloadTracker from '@server/lib/downloadtracker';
import { lidarrApi } from '@server/lib/music/access';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';

/*
 * Cancels a download an admin sees stuck (no peers, never getting a torrent's
 * details): it is removed from the download client with its files. Radarr's,
 * Sonarr's and Lidarr's grabs are removed from their queues and the release
 * blocklisted, so it isn't grabbed again; they then search for another unless
 * told not to. Backfill's own downloads end their job, and it looks for another
 * release in the same way.
 */

export class DownloadNotFoundError extends Error {}

export interface CancelledDownload {
  /** Where it was removed from, e.g. "Radarr (Films)" or "Backfill". */
  removedFrom: string[];
}

export const cancelDownload = async (
  downloadId: string,
  { search, user }: { search: boolean; user?: User }
): Promise<CancelledDownload> => {
  const id = downloadId.trim();
  // Imported titles awaiting a media server's match carry a made-up id.
  if (!id || id.startsWith('match:')) {
    throw new DownloadNotFoundError('This is not a download.');
  }
  // Read the queues afresh: a download grabbed in the last minute isn't
  // tracked yet, and one already gone shouldn't be "cancelled".
  await downloadTracker.updateDownloads();
  const { backfillJobs, servers } = downloadTracker.locate(id);
  if (!backfillJobs.length && !servers.length) {
    throw new DownloadNotFoundError(
      'That download is no longer in any queue; it may have finished or been removed already.'
    );
  }

  const settings = getSettings();
  const removedFrom: string[] = [];
  const failures: string[] = [];
  const how = { blocklist: true, skipRedownload: !search };
  const lower = id.toLowerCase();
  const queueIds = (records: { id: number; downloadId?: string }[]) =>
    records
      .filter((record) => record.downloadId?.toLowerCase() === lower)
      .map((record) => record.id);

  for (const { kind, serverId } of servers) {
    const lidarr =
      kind === 'lidarr'
        ? settings.lidarr.find((s) => s.id === serverId)
        : undefined;
    const server =
      kind === 'radarr'
        ? settings.radarr.find((s) => s.id === serverId)
        : kind === 'sonarr'
          ? settings.sonarr.find((s) => s.id === serverId)
          : lidarr;
    if (!server) continue;
    const label = `${kind === 'radarr' ? 'Radarr' : kind === 'sonarr' ? 'Sonarr' : 'Lidarr'} (${server.name})`;
    try {
      const api = lidarr
        ? lidarrApi(lidarr)
        : kind === 'radarr'
          ? new RadarrAPI({
              apiKey: server.apiKey,
              url: RadarrAPI.buildUrl(server, '/api/v3'),
            })
          : new SonarrAPI({
              apiKey: server.apiKey,
              url: SonarrAPI.buildUrl(server, '/api/v3'),
            });
      // A season pack is one queue item per episode, all one download.
      const ids = queueIds(await api.getQueue({}));
      if (!ids.length) continue;
      await api.removeFromQueue(ids, how);
      removedFrom.push(label);
    } catch (e) {
      failures.push(`${label}: ${e.message}`);
    }
  }

  for (const jobId of backfillJobs) {
    try {
      await backfill.end(jobId, user, { search });
      removedFrom.push('Backfill');
    } catch (e) {
      failures.push(`Backfill: ${e.message}`);
    }
  }

  if (!removedFrom.length) {
    throw new Error(
      failures.join('; ') ||
        'That download is no longer in any queue; it may have finished or been removed already.'
    );
  }

  downloadTracker.markCancelled(id);
  logger.info(`Download cancelled by ${user?.displayName ?? 'an admin'}`, {
    label: 'Downloads',
    removedFrom,
    search,
    failures: failures.length ? failures : undefined,
  });
  return { removedFrom };
};
