import TheMovieDb from '@server/api/themoviedb';
import { findSearchProvider } from '@server/lib/search';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

describe('searching by an outside id', () => {
  const asked: object[] = [];
  Object.defineProperty(TheMovieDb.prototype, 'getByExternalId', {
    configurable: true,
    set() {},
    get() {
      return async (options: object) => {
        asked.push(options);
        return {
          movie_results: [{ id: 1, title: 'Glasswing' }],
          tv_results: [{ id: 2, name: 'Harbour Lights' }],
          person_results: [{ id: 3, name: 'Static Garden' }],
        };
      };
    },
  });

  for (const [query, id, sent] of [
    ['imdb:tt123', 'tt123', { externalId: 'tt123', type: 'imdb' }],
    ['tvdb:456', '456', { externalId: 456, type: 'tvdb' }],
  ] as const) {
    it(`lists what TMDB has for ${query}, each by its kind`, async () => {
      const page = await findSearchProvider(query)!.search({
        id,
        language: 'en',
      });
      assert.deepEqual(asked.pop(), { ...sent, language: 'en' });
      assert.deepEqual(
        page.results.map((r) => [r.id, r.media_type]),
        [
          [1, 'movie'],
          [2, 'tv'],
          [3, 'person'],
        ]
      );
      assert.deepEqual(
        [page.page, page.total_pages, page.total_results],
        [1, 1, 3]
      );
    });
  }
});
