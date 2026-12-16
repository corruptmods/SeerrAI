import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { needsLocalePolyfill } from './polyfillIntl';

describe('Intl.Locale polyfill', () => {
  it('is skipped where Intl.Locale exists, as in every current browser', () => {
    assert.equal(needsLocalePolyfill(), false);
    assert.equal(needsLocalePolyfill({ Locale: class {} }), false);
  });

  it('is loaded where Intl.Locale or Intl itself is missing', () => {
    assert.equal(needsLocalePolyfill({}), true);
    assert.equal(needsLocalePolyfill(null), true);
  });
});
