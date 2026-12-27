import AppleChartsAPI from '@server/api/applecharts';
import ListenBrainzAPI from '@server/api/listenbrainz';
import { MusicBrainz } from '@server/api/musicbrainz';
import { getRepository } from '@server/datasource';
import MusicMetadata from '@server/entity/MusicMetadata';
import { chartsMatched, forgetChartMatches } from '@server/lib/music/charts';
import { readyMusic } from '@server/lib/music/ready';
import type { LidarrSettings } from '@server/lib/settings';
import { getSettings, musicDefaults } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

/*
 * The Music rows are matched and read ahead, so the first to open the page
 * after a restart finds them filled.
 */

setupTestDb();

const ARTIST = '3c9e5f21-8d47-4b6a-a1e3-5f7d2c90b844';
const ALBUM = '7e41c0d8-5b29-3f6c-b8a4-91d6e2f07a35';

const setUp = (lidarr: Partial<LidarrSettings>[], listenBrainz = true) => {
  const settings = getSettings();
  settings.lidarr = lidarr as LidarrSettings[];
  settings.music = { ...musicDefaults(), listenBrainz };
  settings.main.cacheImages = false;
  const chart = mock.method(
    AppleChartsAPI.prototype,
    'mostPlayed',
    async (_country: string, kind: string) =>
      kind === 'albums'
        ? [{ id: '1', name: 'Harbour Lights', artistName: 'Static Garden' }]
        : []
  );
  const fresh = mock.method(
    ListenBrainzAPI.prototype,
    'getFreshReleases',
    async () => ({ payload: { releases: [] } })
  );
  return { chart, fresh };
};

beforeEach(() => {
  forgetChartMatches();
  mock.method(MusicBrainz.prototype, 'searchArtists', async () => ({
    count: 1,
    offset: 0,
    artists: [{ id: ARTIST, name: 'Static Garden' }],
  }));
  mock.method(MusicBrainz.prototype, 'searchReleaseGroupsBy', async () => ({
    count: 1,
    offset: 0,
    'release-groups': [
      { id: ALBUM, title: 'Harbour Lights', 'primary-type': 'Album' },
    ],
  }));
});

afterEach(async () => {
  await chartsMatched();
  mock.restoreAll();
  getSettings().lidarr = [];
});

const matched = () =>
  getRepository(MusicMetadata).countBy({ key: 'chart-album:us:1' });

describe('the Music rows kept ready', () => {
  it('match the charts before anyone opens the page', async () => {
    setUp([{ id: 1, isDefault: true }]);
    await readyMusic();
    assert.equal(await matched(), 1);
  });

  it('go on when new releases can’t be read', async () => {
    const { fresh } = setUp([{ id: 1, isDefault: true }]);
    fresh.mock.mockImplementation(async () => {
      throw new Error('ListenBrainz unreachable');
    });
    await readyMusic();
    assert.equal(await matched(), 1);
  });

  it('ask nobody anything without a Lidarr, or with New and Popular Music off', async () => {
    const lidarr = { id: 1, isDefault: true };
    for (const [servers, on] of [
      [[], true],
      [[lidarr], false],
    ] as const) {
      const { chart, fresh } = setUp([...servers], on);
      await readyMusic();
      assert.equal(chart.mock.callCount() + fresh.mock.callCount(), 0);
    }
  });
});
