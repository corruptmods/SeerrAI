import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dropOldAnswers, FRESH_MS, noteRead } from './freshAnswers';

describe('answers kept from earlier pages', () => {
  it('lets go of pages read a while ago, and keeps the rest', () => {
    const row = '/api/v1/discover/trending?page=1';
    const title = '/api/v1/movie/1';
    const cache = new Map<string, unknown>(
      [
        row,
        `$inf$${row}`,
        title,
        '/api/v1/request/count',
        '/api/v1/auth/me',
        '/api/v1/settings/public',
      ].map((key) => [key, {}])
    );
    noteRead(row, 1000);
    noteRead(title, 1000 + FRESH_MS);

    dropOldAnswers(cache, 1000 + FRESH_MS);
    assert.equal(cache.size, 6);

    dropOldAnswers(cache, 1001 + FRESH_MS);
    assert.deepEqual(
      [...cache.keys()],
      [
        title,
        '/api/v1/request/count',
        '/api/v1/auth/me',
        '/api/v1/settings/public',
      ]
    );
  });
});
