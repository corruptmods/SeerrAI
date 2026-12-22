import type { NextRouter } from 'next/router';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mergeQueryString } from './useUpdateQueryParams';

const router = (asPath: string, pathname = asPath.split('?')[0]) =>
  ({
    asPath,
    pathname,
    query: Object.fromEntries(new URL(asPath, 'http://x').searchParams),
  }) as unknown as NextRouter;

const queryOf = (path: string) =>
  Object.fromEntries(new URL(path, 'http://x').searchParams);

describe('mergeQueryString', () => {
  it('keeps values with reserved characters, old and new', () => {
    const { path } = mergeQueryString(
      router('/discover/tv?certification=12%2B&genre=1%2C2'),
      { language: 'en|fr', title: 'Glass & Wing #2 100%' }
    );
    assert.deepEqual(queryOf(path), {
      certification: '12+',
      genre: '1,2',
      language: 'en|fr',
      title: 'Glass & Wing #2 100%',
    });
  });

  it('removes empty values and leaves out route parameters', () => {
    const there = router('/person/7?mediaType=tv', '/person/[personId]');
    there.query.personId = '7';
    assert.deepEqual(mergeQueryString(there, { mediaType: undefined }), {
      pathname: '/person/[personId]',
      path: '/person/7',
    });
  });
});
