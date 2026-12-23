import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isRequestListKey } from './refreshRequests';

describe('isRequestListKey', () => {
  it('matches the request list whatever its filters', () => {
    assert.equal(
      isRequestListKey(
        '/api/v1/request?filter=all&take=10&sort=modified&skip=0&playlists=group'
      ),
      true
    );
    assert.equal(isRequestListKey('/api/v1/request?take=10&skip=20'), true);
  });

  it('leaves single requests, counts and other keys alone', () => {
    for (const key of [
      '/api/v1/request/12',
      '/api/v1/request/count',
      '/api/v1/user/1/requests?take=10&skip=0',
      undefined,
      ['/api/v1/request?take=10'],
    ]) {
      assert.equal(isRequestListKey(key), false);
    }
  });
});
