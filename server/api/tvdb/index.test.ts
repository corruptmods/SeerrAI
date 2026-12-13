import ExternalAPI from '@server/api/externalapi';
import type TheMovieDb from '@server/api/themoviedb';
import type {
  TmdbSeasonWithEpisodes,
  TmdbTvDetails,
} from '@server/api/themoviedb/interfaces';
import Tvdb from '@server/api/tvdb';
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
