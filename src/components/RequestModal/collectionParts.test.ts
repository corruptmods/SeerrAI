import { MediaStatus } from '@server/constants/media';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { takenParts } from './collectionParts';

const part = (
  id: number,
  status: MediaStatus,
  status4k = MediaStatus.UNKNOWN
) => ({
  id,
  mediaInfo: { status, status4k },
});

describe('takenParts', () => {
  const parts = [
    { id: 1 },
    part(2, MediaStatus.PENDING),
    part(3, MediaStatus.PROCESSING),
    part(4, MediaStatus.AVAILABLE),
    part(5, MediaStatus.UNKNOWN, MediaStatus.PENDING),
    part(6, MediaStatus.DELETED),
  ];

  it('counts a movie awaiting approval as requested', () => {
    assert.deepEqual(takenParts(parts, false), [2, 3, 4]);
  });

  it('keeps 4K apart', () => {
    assert.deepEqual(takenParts(parts, true), [5]);
  });
});
