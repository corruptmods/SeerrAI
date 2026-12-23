import ExternalAPI from '@server/api/externalapi';
import type TheMovieDb from '@server/api/themoviedb';
import type {
  TmdbSeasonWithEpisodes,
  TmdbTvDetails,
} from '@server/api/themoviedb/interfaces';
import Tvdb, { airedCount } from '@server/api/tvdb';
import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

/*
 * When TheTVDB fails partway through, a show or season falls back to TMDB's
 * data instead of erroring the page.
 */

type ApiMethod = (...args: unknown[]) => Promise<unknown>;

const tmdbShow = {
  id: 87012,
  name: 'Harbour Lights',
  external_ids: { tvdb_id: 184871 },
  seasons: [],
} as unknown as TmdbTvDetails;

const tmdbSeason = {
  id: 1,
  name: 'Season 1',
  season_number: 1,
  episodes: [],
} as unknown as TmdbSeasonWithEpisodes;

/** A TVDB client whose sign-in can't connect, over a working TMDB. */
const tvdbWithFailingLogin = (): Tvdb => {
  mock.method(
    ExternalAPI.prototype as unknown as { post: ApiMethod },
    'post',
    async () => {
      throw new Error('connect ECONNREFUSED');
    }
  );
  const tvdb = new Tvdb();
  const tmdb = (tvdb as unknown as { tmdb: TheMovieDb }).tmdb;
  mock.method(tmdb, 'getTvShow', async () => tmdbShow);
  mock.method(tmdb, 'getTvSeason', async () => tmdbSeason);
  return tvdb;
};

describe('a season from TheTVDB', () => {
  afterEach(() => mock.restoreAll());

  it('keeps its own number, not its count of episodes', async () => {
    const official = { type: 'official' };
    const episodes = [1, 2, 3].map((number) => ({
      id: number,
      name: `Part ${number}`,
      number,
      seasonNumber: 2,
      aired: '2026-01-01',
    }));
    mock.method(
      ExternalAPI.prototype as unknown as { post: ApiMethod },
      'post',
      async () => ({
        data: { token: `x.${btoa(JSON.stringify({ exp: 9e9 }))}.x` },
      })
    );
    let nameTranslations = ['eng'];
    mock.method(
      ExternalAPI.prototype as unknown as { get: ApiMethod },
      'get',
      async (path: unknown) =>
        String(path).includes('meta=episodes')
          ? {
              data: {
                id: 184871,
                seasons: [
                  { id: 20, number: 2, type: official, nameTranslations },
                ],
                episodes,
              },
            }
          : { data: { id: 20, episodes } }
    );
    const tvdb = new Tvdb();
    const tmdb = (tvdb as unknown as { tmdb: TheMovieDb }).tmdb;
    mock.method(tmdb, 'getTvShow', async () => tmdbShow);
    for (const translated of [['eng'], []]) {
      nameTranslations = translated;
      const season = await tvdb.getTvSeason({ tvId: 87012, seasonNumber: 2 });
      assert.equal(season.episodes.length, 3);
      assert.equal(season.season_number, 2);
    }
  });
});

describe('episodes of a TheTVDB season that have aired', () => {
  const season = (...dates: string[]) =>
    dates.map((aired, index) => ({ aired, number: index + 1 }));

  it('goes by their dates', () => {
    const today = '2026-06-10';
    const count = (...dates: string[]) => airedCount(season(...dates), today);
    assert.equal(count('2020-01-01', '2020-01-08', '2020-01-15'), 3);
    assert.equal(count('2026-06-03', '2026-06-10', '2026-06-17', ''), 2);
    assert.equal(count('2027-01-01', ''), 0);
  });

  it('counts one without a date if a later one aired', () => {
    assert.equal(
      airedCount(season('2020-01-01', '', '2020-01-15'), '2026-06-10'),
      3
    );
  });

  it("isn't known when none has a date", () => {
    assert.equal(airedCount(season('', '')), undefined);
  });
});

describe('TheTVDB falling back to TMDB', () => {
  afterEach(() => mock.restoreAll());

  it('gives TMDB’s show when TheTVDB can’t be reached', async () => {
    const tvdb = tvdbWithFailingLogin();
    assert.equal(await tvdb.getTvShow({ tvId: 87012 }), tmdbShow);
  });

  it('gives TMDB’s season when TheTVDB can’t be reached', async () => {
    const tvdb = tvdbWithFailingLogin();
    assert.equal(
      await tvdb.getTvSeason({ tvId: 87012, seasonNumber: 1 }),
      tmdbSeason
    );
  });
});
