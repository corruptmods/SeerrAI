import type { SonarrSeries } from '@server/api/servarr/sonarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import { MediaStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Episode from '@server/entity/Episode';
import Media from '@server/entity/Media';
import Season from '@server/entity/Season';
import episodeSync from '@server/lib/episodeSync';
import type { SonarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

/*
 * Episode Sync reads Sonarr's series list once per pass, and a series'
 * episodes only when its counts changed since the last sync.
 */

setupTestDb();

let series: SonarrSeries[] = [];
let episodeCalls: number[] = [];
let failing = new Set<number>();
const episodesOf: Record<
  number,
  { seasonNumber: number; episodeNumber: number; hasFile: boolean }[]
> = {};

Object.defineProperty(SonarrAPI.prototype, 'getSeries', {
  configurable: true,
  writable: true,
  value: async () => series,
});
Object.defineProperty(SonarrAPI.prototype, 'getEpisodes', {
  configurable: true,
  writable: true,
  value: async (id: number) => {
    episodeCalls.push(id);
    if (failing.has(id)) {
      throw new Error('Sonarr fell over');
    }
    return episodesOf[id] ?? [];
  },
});

const seriesWith = (id: number, files: number, episodes = 3, sizeOnDisk = 0) =>
  ({
    id,
    title: `Series ${id}`,
    seasons: [
      {
        seasonNumber: 1,
        monitored: true,
        statistics: {
          episodeFileCount: files,
          episodeCount: episodes,
          totalEpisodeCount: episodes,
          sizeOnDisk,
          percentOfEpisodes: 0,
        },
      },
    ],
  }) as unknown as SonarrSeries;

const show = async (tmdbId: number, sonarrId: number) => {
  const media = await getRepository(Media).save(
    new Media({
      tmdbId,
      mediaType: MediaType.TV,
      status: MediaStatus.PARTIALLY_AVAILABLE,
      serviceId: 0,
      externalServiceId: sonarrId,
    })
  );
  await getRepository(Season).save(
    new Season({
      seasonNumber: 1,
      status: MediaStatus.PARTIALLY_AVAILABLE,
      media: Promise.resolve(media),
    } as never)
  );
  return media;
};

const availableOf = async (media: Media) =>
  getRepository(Episode).count({
    where: {
      season: { media: { id: media.id } },
      status: MediaStatus.AVAILABLE,
    },
  });

beforeEach(() => {
  getSettings().sonarr = [
    {
      id: 0,
      name: 'Sonarr',
      hostname: '127.0.0.1',
      port: 8989,
      apiKey: 'k',
      useSsl: false,
      is4k: false,
      isDefault: true,
    } as SonarrSettings,
  ];
  episodeCalls = [];
  failing = new Set();
  Reflect.set(episodeSync, 'synced', new Map());
  Reflect.set(episodeSync, 'readAt', new Map());
});

const files = (count: number) =>
  [1, 2, 3].map((episodeNumber) => ({
    seasonNumber: 1,
    episodeNumber,
    hasFile: episodeNumber <= count,
  }));

describe('Episode Sync', () => {
  it('reads a series once, then again only when its counts move', async () => {
    const media = await show(70001, 501);
    series = [seriesWith(501, 1)];
    episodesOf[501] = files(1);

    await episodeSync.run();
    await episodeSync.run();
    assert.deepEqual(episodeCalls, [501], 'unchanged: not read again');
    assert.equal(await availableOf(media), 1);

    series = [seriesWith(501, 2)];
    episodesOf[501] = files(2);
    await episodeSync.run();
    assert.deepEqual(episodeCalls, [501, 501]);
    assert.equal(await availableOf(media), 2);
  });

  it('reads a series again when one episode went as another came', async () => {
    const media = await show(70009, 509);
    series = [seriesWith(509, 1, 3, 1_000)];
    episodesOf[509] = files(1);
    await episodeSync.run();

    series = [seriesWith(509, 1, 3, 1_200)];
    episodesOf[509] = files(3).map((episode) => ({
      ...episode,
      hasFile: episode.episodeNumber === 2,
    }));
    await episodeSync.run();

    const here = await getRepository(Episode).find({
      where: {
        season: { media: { id: media.id } },
        status: MediaStatus.AVAILABLE,
      },
    });
    assert.deepEqual(
      here.map((episode) => episode.episodeNumber),
      [2]
    );
  });

  it('skips a series that is no longer in Sonarr, quietly', async () => {
    await show(70002, 502);
    series = [];

    await episodeSync.run();
    assert.deepEqual(episodeCalls, []);
  });

  it('carries on past a series that fails, and tries it again next pass', async () => {
    const broken = await show(70003, 503);
    const fine = await show(70004, 504);
    series = [seriesWith(503, 1), seriesWith(504, 3)];
    episodesOf[503] = files(1);
    episodesOf[504] = files(3);
    failing.add(503);

    await episodeSync.run();
    assert.equal(await availableOf(fine), 3, 'the next show still synced');
    assert.equal(await availableOf(broken), 0);

    failing.delete(503);
    await episodeSync.run();
    assert.equal(await availableOf(broken), 1, 'retried, as it never synced');
  });

  it('reads a just-requested show again once its season rows exist', async () => {
    // Just requested: Sonarr has files, but the scan that adds season rows
    // hasn't run.
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: 70005,
        mediaType: MediaType.TV,
        status: MediaStatus.PROCESSING,
        serviceId: 0,
        externalServiceId: 505,
      })
    );
    series = [seriesWith(505, 3)];
    episodesOf[505] = files(3);

    await episodeSync.run();
    assert.equal(await availableOf(media), 0, 'nowhere to keep them yet');

    await getRepository(Season).save(
      new Season({
        seasonNumber: 1,
        status: MediaStatus.PARTIALLY_AVAILABLE,
        media: Promise.resolve(media),
      } as never)
    );
    // Counts unchanged, but read anyway since it was never stored.
    await episodeSync.run();
    assert.deepEqual(episodeCalls, [505, 505]);
    assert.equal(await availableOf(media), 3);
  });

  it('reads a title again when its data is cleared and it is requested anew', async () => {
    const first = await show(70006, 506);
    series = [seriesWith(506, 2)];
    episodesOf[506] = files(2);
    await episodeSync.run();
    assert.equal(await availableOf(first), 2);

    // Cleared (with seasons and episodes) and requested again: same Sonarr
    // series, unchanged counts.
    await getRepository(Media).delete(first.id);
    const again = await show(70006, 506);

    await episodeSync.run();
    assert.equal(await availableOf(again), 2);
  });
  it('reads one title on its own, at most once a minute', async () => {
    const media = await show(70007, 507);
    episodesOf[507] = files(2);

    const [first, second] = await Promise.all([
      episodeSync.syncTitle(media.id, 1_000),
      episodeSync.syncTitle(media.id, 1_000),
    ]);
    assert.equal(first, true);
    assert.equal(second, true, 'shares the read already under way');
    assert.deepEqual(episodeCalls, [507]);
    assert.equal(await availableOf(media), 2);

    assert.equal(await episodeSync.syncTitle(media.id, 30_000), false);
    assert.equal(await episodeSync.syncTitle(media.id, 62_000), true);
    assert.deepEqual(episodeCalls, [507, 507]);
  });

  it('does nothing for a title never sent to Sonarr', async () => {
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: 70008,
        mediaType: MediaType.TV,
        status: MediaStatus.PARTIALLY_AVAILABLE,
      })
    );
    assert.equal(await episodeSync.syncTitle(media.id, 1_000), false);
    assert.deepEqual(episodeCalls, []);
  });
});
