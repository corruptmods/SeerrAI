import { MediaStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Episode from '@server/entity/Episode';
import Media from '@server/entity/Media';
import Season from '@server/entity/Season';
import { episodesHere } from '@server/lib/seasonEpisodes';
import { setupTestDb } from '@server/test/db';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

setupTestDb();

const SEASONS = [1, 2, 3, 4, 5].map((seasonNumber) => ({
  seasonNumber,
  episodeCount: 10,
}));

/** A series whose seasons have a status and this many episodes marked. */
const series = async (
  seasons: { seasonNumber: number; status: MediaStatus; marked: number }[]
): Promise<Media> => {
  const { id } = await getRepository(Media).save(
    new Media({
      tmdbId: 4100,
      mediaType: MediaType.TV,
      status: MediaStatus.PARTIALLY_AVAILABLE,
      seasons: seasons.map(
        ({ seasonNumber, status, marked }) =>
          new Season({
            seasonNumber,
            status,
            episodes: Array.from(
              { length: 12 },
              (_, i) =>
                new Episode({
                  episodeNumber: i + 1,
                  status:
                    i < marked ? MediaStatus.AVAILABLE : MediaStatus.UNKNOWN,
                })
            ),
          })
      ),
    })
  );
  return getRepository(Media).findOneOrFail({
    where: { id },
    relations: { seasons: true },
  });
};

describe('episodes of each season in the library', () => {
  it('counts what is marked, a whole season as whole, and says nothing when it is not known', async () => {
    const media = await series([
      { seasonNumber: 1, status: MediaStatus.AVAILABLE, marked: 0 },
      { seasonNumber: 2, status: MediaStatus.PARTIALLY_AVAILABLE, marked: 4 },
      { seasonNumber: 3, status: MediaStatus.PARTIALLY_AVAILABLE, marked: 0 },
      { seasonNumber: 4, status: MediaStatus.PROCESSING, marked: 12 },
    ]);

    assert.deepEqual(
      [...(await episodesHere(media, SEASONS))],
      [
        [1, 10],
        [2, 4],
        // Season 3 is partly there, but not which: left out.
        [4, 10],
        [5, 0],
      ]
    );
  });

  it('says nothing for a series the viewer does not have', async () => {
    const media = await series([
      { seasonNumber: 1, status: MediaStatus.AVAILABLE, marked: 10 },
    ]);
    media.outsideLibraries = true;

    assert.equal((await episodesHere(media, SEASONS)).size, 0);
    assert.equal((await episodesHere(undefined, SEASONS)).size, 0);
  });
});
