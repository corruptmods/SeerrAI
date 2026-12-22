import { MediaStatus } from '@server/constants/media';
import type { MovieResult, PersonResult } from '@server/models/Search';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { spotlightTitles, visibleTitles } from './visibleTitles';

const movie = (id: number, status?: MediaStatus, more = {}) =>
  ({
    id,
    mediaType: 'movie',
    title: 'Glasswing',
    backdropPath: '/b.jpg',
    mediaInfo: status && { status, ...more },
  }) as unknown as MovieResult;
const person = { id: 99, mediaType: 'person' } as unknown as PersonResult;
const ids = (titles: { id: number }[]) => titles.map((title) => title.id);

describe('titles the settings keep off lists', () => {
  const titles = [
    movie(1),
    movie(2, MediaStatus.AVAILABLE),
    movie(3, MediaStatus.PARTIALLY_AVAILABLE),
    movie(4, MediaStatus.BLOCKLISTED),
    movie(5, MediaStatus.PENDING, { hasActiveRequest: true }),
    person,
  ];

  it('leaves out only what each setting names', () => {
    assert.deepEqual(ids(visibleTitles(titles, {})), [1, 2, 3, 4, 5, 99]);
    assert.deepEqual(
      ids(visibleTitles(titles, { hideAvailable: true })),
      [1, 4, 5, 99]
    );
    assert.deepEqual(
      ids(visibleTitles(titles, { hideBlocklisted: true })),
      [1, 2, 3, 5, 99]
    );
    assert.deepEqual(
      ids(visibleTitles(titles, { hideRequested: true })),
      [1, 2, 3, 4, 99]
    );
  });

  it('shows up to five large, never a person, blocklisted or pictureless title', () => {
    const bare = { ...movie(6), backdropPath: undefined } as MovieResult;
    assert.deepEqual(
      ids(spotlightTitles([person, bare, ...titles, movie(7), movie(8)], {})),
      [1, 2, 3, 5, 7]
    );
  });
});
