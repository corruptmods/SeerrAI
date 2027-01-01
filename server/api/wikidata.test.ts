import type { WikidataAnswer } from '@server/api/wikidata';
import { universeIn } from '@server/api/wikidata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

type Row = [
  link: string,
  group: string,
  label: string,
  kind: 'movie' | 'tv',
  id: string,
];

const answer = (rows: Row[]): WikidataAnswer => ({
  results: {
    bindings: rows.map(([link, group, label, kind, id]) => ({
      link: { value: `http://www.wikidata.org/prop/direct/${link}` },
      group: { value: group },
      groupLabel: { value: label },
      [kind]: { value: id },
      known: { value: '12' },
    })),
  },
});

const found = (rows: Row[]) => {
  const universe = universeIn(answer(rows));
  return (
    universe && [
      universe.name,
      universe.titles.map(({ type, id }) => `${type}-${id}`),
    ]
  );
};

describe('the universe a title is in', () => {
  it('is its franchise before its fictional world', () => {
    assert.deepEqual(
      found([
        ['P1434', 'Q1', 'Harbour universe', 'tv', '1'],
        ['P1434', 'Q1', 'Harbour universe', 'tv', '2'],
        ['P1434', 'Q1', 'Harbour universe', 'tv', '3'],
        ['P8345', 'Q2', 'Harbour Lights', 'tv', '1'],
        ['P8345', 'Q2', 'Harbour Lights', 'movie', '1'],
      ]),
      ['Harbour Lights', ['tv-1', 'movie-1']]
    );
  });

  it('is named without the words the row adds', () => {
    const named = (label: string) =>
      found([
        ['P1434', 'Q1', label, 'tv', '1'],
        ['P1434', 'Q1', label, 'tv', '2'],
      ])?.[0];
    assert.equal(named('Static Garden universe'), 'Static Garden');
    assert.equal(named('Glasswing Cinematic Universe'), 'Glasswing Cinematic');
    assert.equal(named('The Lantern Television Universe'), 'The Lantern');
    assert.equal(named('Lanternverse'), 'Lanternverse');
  });

  it('is none when it is alone there, or the group has no name', () => {
    assert.equal(found([['P8345', 'Q1', 'Glasswing', 'tv', '1']]), null);
    assert.equal(
      found([
        ['P8345', 'Q17', 'Q17', 'tv', '1'],
        ['P8345', 'Q17', 'Q17', 'tv', '2'],
      ]),
      null
    );
    assert.equal(universeIn({}), null);
  });
});
