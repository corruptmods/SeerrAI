import type { Universe } from '@server/api/wikidata';
import WikidataAPI from '@server/api/wikidata';
import { universeOf, universeTitles } from '@server/lib/universe';
import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

const HARBOUR: Universe = {
  name: 'Harbour Lights',
  titles: [
    { type: 'tv', id: 1, known: 40 },
    { type: 'movie', id: 1, known: 9 },
    { type: 'tv', id: 2, known: 12 },
    { type: 'tv', id: 3, known: 90 },
  ],
};

afterEach(() => mock.restoreAll());

describe('the titles of a universe', () => {
  const listed = (...args: Parameters<typeof universeTitles>) =>
    universeTitles(...args).map(({ type, id }) => `${type}-${id}`);

  it('put the page’s own kind first, best known first, without its title', () => {
    assert.deepEqual(
      listed(HARBOUR, { first: 'tv', except: { type: 'tv', id: 1 } }),
      ['tv-3', 'tv-2', 'movie-1']
    );
    assert.deepEqual(listed(HARBOUR, { first: 'movie' }), [
      'movie-1',
      'tv-3',
      'tv-1',
      'tv-2',
    ]);
  });

  it('are done without for a while after Wikidata fails', async () => {
    let asks = 0;
    let down = true;
    mock.method(WikidataAPI.prototype, 'getUniverse', async () => {
      asks++;
      if (down) throw new Error('503');
      return HARBOUR;
    });
    const title = { type: 'tv', id: 1 } as const;
    assert.equal(await universeOf(title, 1_000), null);
    down = false;
    assert.equal(await universeOf(title, 2_000), null);
    assert.equal(asks, 1);
    assert.equal((await universeOf(title, 3_600_000))?.name, 'Harbour Lights');
  });
});
