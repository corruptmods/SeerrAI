import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import type { DownloadingItem } from '@server/lib/downloadtracker';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  downloadsOf,
  getRequestDownloadStatus,
  refreshIntervalHelper,
  watchMedia,
  watchMusic,
  watchRequest,
} from './refreshIntervalHelper';

const createDownloadItem = (
  overrides: Partial<DownloadingItem> & Pick<DownloadingItem, 'downloadId'>
): DownloadingItem => ({
  mediaType: MediaType.TV,
  externalId: 1,
  size: 1000,
  sizeLeft: 500,
  status: 'downloading',
  stage: 'downloading',
  timeLeft: '00:05:00',
  estimatedCompletionTime: new Date('2026-01-01T00:00:00Z'),
  title: 'Test Show',
  ...overrides,
});

const getRequestStatus = (
  downloadStatus: DownloadingItem[] | undefined,
  seasonNumbers: number[]
) => {
  const downloadItem = getRequestDownloadStatus(downloadStatus, seasonNumbers);

  return {
    downloadItem,
    inProgress: downloadItem.length > 0,
  };
};

describe('getRequestDownloadStatus', () => {
  it('returns an empty array when downloadStatus is undefined', () => {
    const status = getRequestStatus(undefined, [1]);

    assert.deepEqual(status.downloadItem, []);
    assert.equal(status.inProgress, false);
  });

  it('returns all items when seasonNumbers is empty', () => {
    const movieDownload = createDownloadItem({
      downloadId: 'movie-1',
      mediaType: MediaType.MOVIE,
    });
    const tvDownload = createDownloadItem({
      downloadId: 'tv-1',
      episode: {
        id: 1,
        seasonNumber: 2,
        episodeNumber: 3,
        absoluteEpisodeNumber: 3,
      },
    });
    const downloads = [movieDownload, tvDownload];

    const status = getRequestStatus(downloads, []);

    assert.deepEqual(status.downloadItem, downloads);
    assert.equal(status.inProgress, true);
  });

  it('returns only items whose episode season matches the request seasons', () => {
    const seasonOne = createDownloadItem({
      downloadId: 's1',
      episode: {
        id: 1,
        seasonNumber: 1,
        episodeNumber: 1,
        absoluteEpisodeNumber: 1,
      },
    });
    const seasonThree = createDownloadItem({
      downloadId: 's3',
      episode: {
        id: 3,
        seasonNumber: 3,
        episodeNumber: 1,
        absoluteEpisodeNumber: 10,
      },
    });
    const downloads = [seasonOne, seasonThree];

    const status = getRequestStatus(downloads, [3]);

    assert.deepEqual(status.downloadItem, [seasonThree]);
    assert.equal(status.inProgress, true);
  });

  it('returns an empty array when no items match the request seasons', () => {
    const seasonThree = createDownloadItem({
      downloadId: 's3',
      episode: {
        id: 3,
        seasonNumber: 3,
        episodeNumber: 1,
        absoluteEpisodeNumber: 10,
      },
    });

    const status = getRequestStatus([seasonThree], [1, 2]);

    assert.deepEqual(status.downloadItem, []);
    assert.equal(status.inProgress, false);
  });

  it('keeps an item Sonarr could not place in a season', () => {
    /*
     * The queue is already narrowed to this series by externalId, so an entry
     * with no episode data is a season pack for it and must be kept.
     */
    const seasonPack = createDownloadItem({
      downloadId: 'season-pack',
    });
    const seasonTwo = createDownloadItem({
      downloadId: 's2',
      episode: {
        id: 2,
        seasonNumber: 2,
        episodeNumber: 4,
        absoluteEpisodeNumber: 4,
      },
    });

    const status = getRequestStatus([seasonPack, seasonTwo], [2]);

    assert.deepEqual(status.downloadItem, [seasonPack, seasonTwo]);
    assert.equal(status.inProgress, true);
  });

  it('still drops an episode from a season nobody requested', () => {
    const seasonFive = createDownloadItem({
      downloadId: 's5',
      episode: {
        id: 5,
        seasonNumber: 5,
        episodeNumber: 1,
        absoluteEpisodeNumber: 1,
      },
    });

    const status = getRequestStatus([seasonFive], [1, 2]);

    assert.deepEqual(status.downloadItem, []);
    assert.equal(status.inProgress, false);
  });
});

describe('refreshIntervalHelper', () => {
  type Page = { downloadStatus?: DownloadingItem[]; waiting?: boolean };
  const downloading: Page = {
    downloadStatus: [createDownloadItem({ downloadId: 'a' })],
  };

  it('starts checking for a page that arrived mid-download', () => {
    // SWR passes nothing before its own first fetch and sets its first timer then.
    const interval = refreshIntervalHelper<Page>((page) => page, downloading);
    assert.equal(interval(undefined), 5_000);
  });

  it('goes by the latest answer once there is one', () => {
    const interval = refreshIntervalHelper<Page>((page) => page, downloading);
    assert.equal(interval({ downloadStatus: [] }), 0);
    assert.equal(interval({ downloadStatus: [], waiting: true }), 30_000);
  });

  it('leaves a page with nothing on its way alone', () => {
    assert.equal(refreshIntervalHelper<Page>((page) => page)(undefined), 0);
  });
});

describe('watching a title for a download to start', () => {
  const interval = refreshIntervalHelper(watchMedia);

  it('keeps checking while it is requested or here only in part', () => {
    // A card loaded before Backfill (or Radarr) started downloading.
    assert.equal(interval({ status: MediaStatus.PROCESSING }), 30_000);
    assert.equal(interval({ status: MediaStatus.PARTIALLY_AVAILABLE }), 30_000);
    assert.equal(
      interval({
        status: MediaStatus.AVAILABLE,
        status4k: MediaStatus.PROCESSING,
      }),
      30_000
    );
  });

  it('keeps checking while a season is on its way', () => {
    assert.equal(
      interval({
        status: MediaStatus.AVAILABLE,
        seasons: [
          { status: MediaStatus.AVAILABLE },
          { status: MediaStatus.PROCESSING },
        ],
      }),
      30_000
    );
    assert.equal(
      interval({
        status: MediaStatus.AVAILABLE,
        seasons: [{ status: MediaStatus.AVAILABLE }],
      }),
      0
    );
  });

  it('checks often while downloading, and not at all once it is here', () => {
    assert.equal(
      interval({
        status: MediaStatus.AVAILABLE,
        downloadStatus: [createDownloadItem({ downloadId: 'x' })],
      }),
      5_000
    );
    assert.equal(interval({ status: MediaStatus.AVAILABLE }), 0);
    assert.equal(interval(undefined), 0);
  });
});

describe('watching a request', () => {
  const interval = refreshIntervalHelper(watchRequest);

  it('keeps checking while the request is still on its way', () => {
    assert.equal(
      interval({
        status: MediaRequestStatus.APPROVED,
        media: { status: MediaStatus.PARTIALLY_AVAILABLE },
      }),
      30_000
    );
  });

  it('stops once the request is done, though the series is only part here', () => {
    // Season 1 requested and available, season 2 never requested: the series
    // stays partly available and there is nothing to wait for.
    assert.equal(
      interval({
        status: MediaRequestStatus.COMPLETED,
        media: { status: MediaStatus.PARTIALLY_AVAILABLE },
      }),
      0
    );
    assert.equal(
      interval({
        status: MediaRequestStatus.DECLINED,
        media: { status: MediaStatus.PROCESSING },
      }),
      0
    );
  });

  it('leaves a second copy of what is already here alone', () => {
    const done = {
      status: MediaRequestStatus.COMPLETED,
      type: 'tv',
      seasons: [{ seasonNumber: 1 }],
      media: {
        status: MediaStatus.AVAILABLE,
        downloadStatus: [createDownloadItem({ downloadId: 'y' })],
      },
    };
    assert.deepEqual(downloadsOf(done), []);
    assert.equal(interval(done), 0);
  });

  it('shows a download while the request is not done, or its files are gone', () => {
    const item = createDownloadItem({ downloadId: 'y' });
    for (const [status, here] of [
      [MediaRequestStatus.APPROVED, MediaStatus.PARTIALLY_AVAILABLE],
      [MediaRequestStatus.COMPLETED, MediaStatus.DELETED],
    ] as const) {
      const request = {
        status,
        type: 'movie',
        media: { status: here, downloadStatus: [item] },
      };
      assert.deepEqual(downloadsOf(request), [item]);
      assert.equal(interval(request), 5_000);
    }
  });

  it('goes by the 4K copy for a 4K request', () => {
    const item = createDownloadItem({ downloadId: 'y' });
    assert.deepEqual(
      downloadsOf({
        status: MediaRequestStatus.COMPLETED,
        type: 'movie',
        is4k: true,
        media: {
          status: MediaStatus.AVAILABLE,
          status4k: MediaStatus.PROCESSING,
          downloadStatus4k: [item],
        },
      }),
      [item]
    );
  });
});

describe('watching an album or artist', () => {
  const follow = refreshIntervalHelper(watchMusic);

  it('checks often while downloading', () => {
    assert.equal(
      follow({
        status: MediaStatus.PROCESSING,
        downloads: [createDownloadItem({ downloadId: 'a' })],
      }),
      5_000
    );
  });

  it('keeps checking while it is on its way or here only in part', () => {
    assert.equal(follow({ status: MediaStatus.PROCESSING }), 30_000);
    assert.equal(follow({ status: MediaStatus.PARTIALLY_AVAILABLE }), 30_000);
    assert.equal(
      follow({ status: MediaStatus.UNKNOWN, onItsWay: true }),
      30_000
    );
  });

  it('leaves one that is here, or not asked for, alone', () => {
    assert.equal(follow({ status: MediaStatus.AVAILABLE }), 0);
    assert.equal(follow({ status: MediaStatus.UNKNOWN }), 0);
    assert.equal(follow({}), 0);
  });
});
