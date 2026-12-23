import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { emptyRowsCookie, emptyRowsFrom } from './emptyRows';

describe('rows known to be empty', () => {
  it('notes a row, and lets go of it once it has something', () => {
    const noted = emptyRowsCookie('theme=dark', '2.watchlist', true);
    assert.match(noted ?? '', /^seerr_empty_rows=2\.watchlist;/);
    const cookies = 'theme=dark; seerr_empty_rows=2.watchlist~2.suggested';
    assert.deepEqual(emptyRowsFrom(cookies), ['2.watchlist', '2.suggested']);
    assert.match(
      emptyRowsCookie(cookies, '2.watchlist', false) ?? '',
      /^seerr_empty_rows=2\.suggested;/
    );
    assert.match(
      emptyRowsCookie('seerr_empty_rows=2.a', '2.a', false) ?? '',
      /max-age=0/
    );
  });

  it('writes nothing when nothing changes', () => {
    assert.equal(emptyRowsCookie('', '2.a', false), undefined);
    assert.equal(
      emptyRowsCookie('seerr_empty_rows=2.a', '2.a', true),
      undefined
    );
  });

  it('ignores anything that is not a row', () => {
    assert.deepEqual(emptyRowsFrom('seerr_empty_rows=x~2.a~3.<b>'), ['2.a']);
    assert.deepEqual(emptyRowsFrom(undefined), []);
    assert.equal(emptyRowsCookie('', '2.a;b', true), undefined);
  });
});
