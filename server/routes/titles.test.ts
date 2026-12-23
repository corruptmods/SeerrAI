import TheMovieDb from '@server/api/themoviedb';
import {
  parseTitles,
  TITLES_MAX,
  titlesBatch,
  titlesWithList,
} from '@server/routes/titles';
import { setupTestDb } from '@server/test/db';
import type { Request, Response } from 'express';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

/*
 * GET /titles answers a row's titles in one request, each as the single
 * title lookups do, so home rows open with their posters.
 */

setupTestDb();

describe('parseTitles', () => {
  it('reads movie and series ids in order, each once', () => {
    assert.deepEqual(parseTitles('movie:603,tv:1399, movie:603'), [
      { mediaType: 'movie', tmdbId: 603 },
      { mediaType: 'tv', tmdbId: 1399 },
    ]);
  });

  it('refuses anything else', () => {
    for (const bad of [
      undefined,
      '',
      'music:1',
      'movie:0',
      'movie:abc',
      'movie:1,,tv:2',
      ['movie:1'],
      'movie:12345678901',
    ]) {
      assert.equal(parseTitles(bad), undefined, String(bad));
    }
  });

  it(`takes at most ${TITLES_MAX}`, () => {
    const ids = (n: number) =>
      Array.from({ length: n }, (_, i) => `movie:${i + 1}`).join(',');
    assert.equal(parseTitles(ids(TITLES_MAX))?.length, TITLES_MAX);
    assert.equal(parseTitles(ids(TITLES_MAX + 1)), undefined);
  });
});

const call = async (items: unknown) => {
  let status = 0;
  let body: unknown;
  const res = {
    status(code: number) {
      status = code;
      return this;
    },
    json(value: unknown) {
      body = value;
      return this;
    },
  } as unknown as Response;
  await titlesBatch(
    { query: { items }, locale: 'en', user: undefined } as unknown as Request,
    res
  );
  return { status, body: body as Record<string, unknown> };
};

describe('titlesBatch', () => {
  it('answers each title, null for one that cannot be read', async () => {
    Object.defineProperty(TheMovieDb.prototype, 'getMovie', {
      configurable: true,
      set() {},
      get() {
        return async ({ movieId }: { movieId: number }) => {
          if (movieId === 2) throw new Error('TMDB unreachable');
          return {
            id: movieId,
            title: 'Glasswing',
            overview: 'A film.',
            poster_path: '/glasswing.jpg',
            genres: [],
            production_companies: [],
            production_countries: [],
            spoken_languages: [],
            release_dates: { results: [] },
            credits: { cast: [], crew: [] },
            external_ids: {},
            keywords: { keywords: [] },
            watch_providers: { results: {} },
            videos: { results: [] },
          };
        };
      },
    });
    const { status, body } = await call('movie:1,movie:2');
    assert.equal(status, 200);
    const titles = body.titles as {
      tmdbId: number;
      details: { title: string; posterPath: string } | null;
    }[];
    assert.deepEqual(
      titles.map((title) => title.tmdbId),
      [1, 2]
    );
    assert.equal(titles[0].details?.title, 'Glasswing');
    assert.equal(titles[0].details?.posterPath, '/glasswing.jpg');
    assert.equal(titles[1].details, null);
  });

  it('refuses a bad list', async () => {
    assert.equal((await call('movie:1,person:2')).status, 400);
  });
});

describe('titlesWithList', () => {
  it('sends each film and series once, and does not wait for a slow one', async () => {
    Object.defineProperty(TheMovieDb.prototype, 'getMovie', {
      configurable: true,
      set() {},
      get() {
        return ({ movieId }: { movieId: number }) =>
          movieId === 2
            ? // Answers long after the list has gone.
              new Promise((resolve) => setTimeout(resolve, 60_000).unref())
            : Promise.resolve({
                id: movieId,
                title: 'Lantern Song',
                overview: 'A film.',
                poster_path: '/lantern.jpg',
                genres: [],
                production_companies: [],
                production_countries: [],
                spoken_languages: [],
                release_dates: { results: [] },
                credits: { cast: [], crew: [] },
                external_ids: {},
                keywords: { keywords: [] },
                watch_providers: { results: {} },
                videos: { results: [] },
              });
      },
    });
    const started = Date.now();
    const titles = await titlesWithList({ locale: 'en' } as Request, [
      { mediaType: 'movie', tmdbId: 1 },
      { mediaType: 'movie', tmdbId: 2 },
      { mediaType: 'movie', tmdbId: 1 },
      { mediaType: 'music', tmdbId: 3 },
    ]);
    assert.ok(Date.now() - started < 10_000);
    assert.deepEqual(
      titles.map(({ mediaType, tmdbId, card }) => [
        mediaType,
        tmdbId,
        card && 'title' in card && card.title,
      ]),
      [
        ['movie', 1, 'Lantern Song'],
        ['movie', 2, null],
      ]
    );
    // Not the cast, crew and the rest of its page.
    assert.equal(titles[0].card && 'credits' in titles[0].card, false);
  });
});
