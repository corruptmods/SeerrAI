import { MediaStatus } from '@server/constants/media';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { playlistStatus } from './playlistStatus';

const none = {
  here: 0,
  onTheWay: 0,
  approval: 0,
  waiting: 0,
  failed: 0,
  declined: 0,
  unmatched: 0,
};

describe('playlistStatus', () => {
  it('is not pending once every song was declined or not found', () => {
    assert.equal(playlistStatus({ ...none, declined: 3 }), 'declined');
    assert.equal(
      playlistStatus({ ...none, declined: 2, unmatched: 1 }),
      'declined'
    );
    assert.equal(playlistStatus({ ...none, unmatched: 3 }), 'failed');
  });

  it('is pending while a song still can arrive', () => {
    assert.equal(
      playlistStatus({ ...none, declined: 2, approval: 1 }),
      MediaStatus.PENDING
    );
    assert.equal(
      playlistStatus({ ...none, unmatched: 2, waiting: 1 }),
      MediaStatus.PENDING
    );
  });
});
