import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { makersOf, mergeCredits } from './creditHelpers';

const credits = [
  { id: 5, mediaType: 'movie', voteCount: 10, character: 'Ada' },
  { id: 5, mediaType: 'tv', voteCount: 90, character: 'Bea' },
  { id: 5, mediaType: 'movie', voteCount: 10, character: 'Cleo' },
  { id: 6, mediaType: 'movie', voteCount: undefined, character: 'Dot' },
];

describe('mergeCredits', () => {
  it('keeps a film and a series that share an id apart', () => {
    assert.deepEqual(
      mergeCredits(credits, 'all', 'character').map(
        ({ id, mediaType, character }) => [id, mediaType, character]
      ),
      [
        [5, 'tv', 'Bea'],
        [5, 'movie', 'Ada, Cleo'],
        [6, 'movie', 'Dot'],
      ]
    );
  });

  it('keeps only the type asked for', () => {
    assert.deepEqual(
      mergeCredits(credits, 'tv', 'character').map((c) => c.character),
      ['Bea']
    );
  });
});

describe('makersOf', () => {
  const who = (id: number, job: string) => ({ id, name: `Person ${id}`, job });
  const names = (...args: Parameters<typeof makersOf>) =>
    makersOf(...args).map(({ id }) => id);

  it('is a series’ creators, and a film’s directors', () => {
    assert.deepEqual(
      names([who(1, 'Director')], [{ id: 2, name: 'Mara Quill' }]),
      [2]
    );
    assert.deepEqual(names([who(1, 'Director'), who(3, 'Writer')]), [1]);
  });

  it('is who wrote it when nobody, or a whole team, directed it', () => {
    assert.deepEqual(
      names([who(1, 'Screenplay'), who(1, 'Writer'), who(2, 'Producer')]),
      [1]
    );
    assert.deepEqual(
      names(
        [1, 2, 3, 4].map((id) => who(id, 'Director')).concat(who(9, 'Writer'))
      ),
      [9]
    );
  });

  it('is nobody when only others are credited', () => {
    assert.deepEqual(names([who(1, 'Editor')]), []);
  });
});
