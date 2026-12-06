import {
  DownloadNotFoundError,
  cancelDownload,
} from '@server/lib/cancelDownload';
import downloadTracker from '@server/lib/downloadtracker';
import type { SonarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import axios from 'axios';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

/*
 * An admin cancels a download stuck in the client: Sonarr removes every queue
 * item of it (a season pack is one per episode) with its files, blocklisted,
 * and it doesn't then show as imported when it leaves the queue.
 */

let queue: Record<string, unknown>[] = [];
let removed: { ids: number[]; params: Record<string, unknown> }[] = [];

const record = (id: number, downloadId: string, episode: number) => ({
  id,
  seriesId: 1286,
  episodeId: 145875 + episode,
  episode: {
    id: 145875 + episode,
    seasonNumber: 1,
    episodeNumber: episode,
    absoluteEpisodeNumber: 0,
  },
  title: 'Harbour.Lights.S01.1080p.WEB-DL-GRP',
  // Nothing left: had it left on its own, it would count as imported.
  size: 500,
  sizeleft: 0,
  timeleft: '00:00:00',
  status: 'completed',
  trackedDownloadStatus: 'ok',
  trackedDownloadState: 'importPending',
  downloadId,
  protocol: 'torrent',
});

beforeEach(async () => {
  await downloadTracker.resetDownloadTracker();
  queue = [];
  removed = [];
  const settings = getSettings();
  settings.downloadClients = [];
  settings.radarr = [];
  settings.lidarr = [];
  settings.sonarr = [
    {
      id: 0,
      name: 'Sonarr',
      hostname: 'sonarr',
      port: 8989,
      apiKey: 'x',
      useSsl: false,
      is4k: false,
      isDefault: true,
      syncEnabled: true,
    } as unknown as SonarrSettings,
  ];
  const fake = {
    interceptors: {
      request: { use: () => 0 },
      response: { use: () => 0 },
    },
    get: async (url: string) =>
      url === '/history/since'
        ? { data: [] }
        : { data: { records: queue, totalRecords: queue.length } },
    post: async () => ({ data: {} }),
    delete: async (
      url: string,
      config: { data: { ids: number[] }; params: Record<string, unknown> }
    ) => {
      assert.equal(url, '/queue/bulk');
      removed.push({ ids: config.data.ids, params: config.params });
      queue = queue.filter((r) => !config.data.ids.includes(r.id as number));
      return { data: {} };
    },
  };
  mock.method(axios, 'create', () => fake);
});

afterEach(() => {
  mock.restoreAll();
});

describe('cancelling a download', () => {
  it('removes every queue item of it from Sonarr, blocklisted', async () => {
    queue = [
      record(11, 'PACKHASH', 1),
      record(12, 'PACKHASH', 2),
      record(13, 'OTHERHASH', 3),
    ];
    await downloadTracker.updateDownloads();

    const result = await cancelDownload('packhash', { search: false });

    assert.deepEqual(result.removedFrom, ['Sonarr (Sonarr)']);
    assert.deepEqual(removed, [
      {
        ids: [11, 12],
        params: {
          removeFromClient: true,
          changeCategory: false,
          blocklist: true,
          skipRedownload: true,
        },
      },
    ]);
    // Gone at once, and not held as imported once the queue drops it.
    await downloadTracker.updateDownloads();
    assert.deepEqual(
      downloadTracker.getSeriesProgress(0, 1286).map((i) => i.downloadId),
      ['OTHERHASH']
    );
  });

  it('lets Sonarr search for another when asked', async () => {
    queue = [record(11, 'PACKHASH', 1)];
    await cancelDownload('PACKHASH', { search: true });
    assert.equal(removed[0].params.skipRedownload, false);
    assert.equal(removed[0].params.blocklist, true);
  });

  it('refuses what is in no queue', async () => {
    queue = [record(11, 'PACKHASH', 1)];
    await assert.rejects(
      cancelDownload('GONEHASH', { search: false }),
      DownloadNotFoundError
    );
    await assert.rejects(
      cancelDownload('match:Plex:1286', { search: false }),
      DownloadNotFoundError
    );
    assert.deepEqual(removed, []);
  });
});
