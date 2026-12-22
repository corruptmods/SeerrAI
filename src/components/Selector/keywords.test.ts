import axios from 'axios';
import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { loadKeywords } from './keywords';

afterEach(() => mock.restoreAll());

describe('loadKeywords', () => {
  it('keeps the id of a keyword that could not be looked up', async () => {
    mock.method(axios, 'get', async (url: string) => {
      if (url.endsWith('/2')) throw new Error('500');
      if (url.endsWith('/3')) return { data: null };
      return { data: { id: 1, name: 'lantern' } };
    });

    assert.deepEqual(await loadKeywords(['1', '2', '3', '']), [
      { id: 1, name: 'lantern' },
      { id: 2, name: '#2' },
    ]);
  });
});
