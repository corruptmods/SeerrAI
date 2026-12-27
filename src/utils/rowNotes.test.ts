import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  beenHere,
  hadSomething,
  rowNoteCookie,
  rowNotesFrom,
} from './rowNotes';

describe('what is noted of the home page rows', () => {
  it('notes whether a row had something, and changes it', () => {
    const first = rowNoteCookie('theme=dark', '2.watchlist', true);
    assert.match(first ?? '', /^seerr_rows=2\.watchlist;/);
    const cookies = 'theme=dark; seerr_rows=2.watchlist~2.suggested!';
    const notes = rowNotesFrom(cookies);
    assert.equal(hadSomething(notes, '2.watchlist'), false);
    assert.equal(hadSomething(notes, '2.suggested'), true);
    assert.equal(hadSomething(notes, '2.media'), false);
    assert.match(
      rowNoteCookie(cookies, '2.watchlist', false) ?? '',
      /^seerr_rows=2\.watchlist!~2\.suggested!;/
    );
    assert.match(
      rowNoteCookie(cookies, '2.suggested', true) ?? '',
      /^seerr_rows=2\.suggested~2\.watchlist;/
    );
  });

  it('writes nothing when nothing changes', () => {
    assert.equal(rowNoteCookie('seerr_rows=2.a', '2.a', true), undefined);
    assert.equal(rowNoteCookie('seerr_rows=2.a!', '2.a', false), undefined);
  });

  it('knows a first visit to each page, for each person', () => {
    const notes = rowNotesFrom('seerr_rows=2.home!~2.music-page-trending!');
    assert.equal(beenHere(notes, 2, 'home'), true);
    assert.equal(beenHere(notes, 2, 'music'), false);
    assert.equal(beenHere(notes, 22, 'home'), false);
    assert.equal(beenHere(rowNotesFrom(undefined), 2, 'home'), false);
  });

  it('ignores anything that is not a row', () => {
    assert.deepEqual(rowNotesFrom('seerr_rows=x~2.a~3.<b>'), ['2.a']);
    assert.equal(rowNoteCookie('', '2.a;b', true), undefined);
  });
});
