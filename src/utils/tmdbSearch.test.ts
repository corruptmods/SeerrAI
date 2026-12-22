import axios from 'axios';
import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import {
  encodeURIExtraParams,
  fetchKeyword,
  keywordOptions,
  tmdbSearchUrl,
} from './tmdbSearch';

afterEach(() => mock.restoreAll());

describe('encodeURIExtraParams', () => {
  it('leaves no reserved character', () => {
    assert.equal(encodeURIExtraParams('a (b)!*&'), 'a%20%28b%29%21%2A%26');
  });
});

describe('tmdbSearchUrl', () => {
  it('encodes the text once, as the server reads it back', () => {
    for (const text of ['static garden', 'Glass & Wing (UK)!', '100%']) {
      const url = new URL(tmdbSearchUrl('company', text), 'http://localhost');
      assert.equal(url.pathname, '/api/v1/search/company');
      assert.equal(url.searchParams.get('query'), text);
      assert.equal(axios.getUri({ url: url.href }), url.href);
    }
  });
});

describe('keywords by ID', () => {
  const answer = (names: Record<string, string | null>) =>
    mock.method(axios, 'get', async (url: string) => {
      const id = url.split('/').pop() as string;
      if (!(id in names)) throw new Error('Request failed with status 500');
      const name = names[id];
      return { data: name === null ? null : { id: Number(id), name } };
    });

  it('keeps one that could not be looked up, under its ID', async () => {
    answer({ '1': 'glass', '3': 'harbour' });
    assert.deepEqual(await keywordOptions('1,2,3'), [
      { label: 'glass', value: 1 },
      { label: '#2', value: 2 },
      { label: 'harbour', value: 3 },
    ]);
  });

  it('drops one TMDB no longer has', async () => {
    answer({ '1': 'glass', '2': null });
    assert.equal(await fetchKeyword('2'), null);
    assert.deepEqual(await keywordOptions('1,2'), [
      { label: 'glass', value: 1 },
    ]);
  });
});
