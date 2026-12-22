import { getMetadataProvider } from '@server/api/metadata';
import type { TvShowProvider } from '@server/api/provider';
import TheMovieDb from '@server/api/themoviedb';
import type {
  TmdbTvDetails,
  TmdbTvSeasonResult,
} from '@server/api/themoviedb/interfaces';
import { detectAnime } from '@server/lib/animeDecision';

/** Where a series' details and seasons come from (Settings → Metadata). */
export const seriesProvider = (show: TmdbTvDetails): Promise<TvShowProvider> =>
  getMetadataProvider(detectAnime(show) ? 'anime' : 'tv');

/** A series' seasons as its page lists them. */
export const shownSeasons = async (
  show: TmdbTvDetails
): Promise<TmdbTvSeasonResult[]> => {
  const provider = await seriesProvider(show);
  if (provider instanceof TheMovieDb) {
    return show.seasons;
  }
  try {
    return (await provider.getTvShow({ tvId: show.id })).seasons;
  } catch {
    return show.seasons;
  }
};

/**
 * Every season a request may name: those its page lists, and TMDB's (a
 * followed season may not be on TheTVDB yet). Undefined when TMDB gives none.
 */
export const requestableSeasons = async (
  show: TmdbTvDetails
): Promise<TmdbTvSeasonResult[] | undefined> =>
  Array.isArray(show.seasons)
    ? [...show.seasons, ...(await shownSeasons(show))]
    : undefined;
