import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mergeCredits } from './creditHelpers';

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
