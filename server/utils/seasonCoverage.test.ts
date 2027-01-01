import { MediaRequestStatus, MediaStatus } from '@server/constants/media';
import { episodesAsked, seasonTaken } from '@server/utils/seasonCoverage';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { APPROVED, COMPLETED } = MediaRequestStatus;

describe('a season of an open request that came and was deleted', () => {
  const open = (status: MediaRequestStatus, episodes: number[] = []) => [
    {
      is4k: false,
      status: APPROVED,
      seasons: [
        {
          seasonNumber: 1,
          status,
          episodes: episodes.map((episodeNumber) => ({ episodeNumber })),
        },
        { seasonNumber: 2, status: APPROVED },
      ],
    },
  ];

  it('can be asked for again', () => {
    const { DELETED, AVAILABLE, PROCESSING } = MediaStatus;
    assert.equal(seasonTaken(1, DELETED, open(COMPLETED), false), false);
    assert.equal(seasonTaken(1, DELETED, open(APPROVED), false), true);
    assert.equal(seasonTaken(1, AVAILABLE, open(COMPLETED), false), true);
    assert.equal(seasonTaken(2, PROCESSING, open(COMPLETED), false), true);
  });

  it('no longer holds its episodes', () => {
    assert.deepEqual([...episodesAsked(1, open(COMPLETED, [3]), false)], []);
    assert.deepEqual([...episodesAsked(1, open(APPROVED, [3]), false)], [3]);
  });
});
