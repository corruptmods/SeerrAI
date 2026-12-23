import IMDBRadarrProxy from '@server/api/rating/imdbRadarrProxy';
import RottenTomatoes from '@server/api/rating/rottentomatoes';
import { type RatingResponse } from '@server/api/ratings';
import TheMovieDb from '@server/api/themoviedb';
import type { TmdbMovieDetails } from '@server/api/themoviedb/interfaces';
import { MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { Watchlist } from '@server/entity/Watchlist';
import { limitToLibraries } from '@server/lib/libraryVisibility';
import mediaForViewer from '@server/lib/mediaForViewer';
import logger from '@server/logger';
import type { MovieDetails } from '@server/models/Movie';
import { mapMovieDetails } from '@server/models/Movie';
import { mapMovieResult } from '@server/models/Search';
import type { Request } from 'express';
import { Router } from 'express';

const movieRoutes = Router();

/**
 * A film from TMDB in this language, with its overview in English where that
 * language has none: TMDB doesn't fall back itself.
 */
export const movieWithOverview = async (
  id: number,
  language?: string
): Promise<TmdbMovieDetails> => {
  const tmdb = new TheMovieDb();
  const movie = await tmdb.getMovie({ movieId: id, language });
  if (movie.overview) {
    return movie;
  }
  const { overview } = await tmdb.getMovie({ movieId: id });
  return { ...movie, overview };
};

/**
 * A film's page details as the viewer may see them: what GET /movie/:id
 * answers, and each title of a batch (GET /titles).
 */
export const movieDetails = async (
  req: Pick<Request, 'locale' | 'user'>,
  id: number,
  language?: string
): Promise<MovieDetails> => {
  const tmdbMovie = await movieWithOverview(id, language ?? req.locale);

  const media = await Media.getMedia(tmdbMovie.id, MediaType.MOVIE);
  await limitToLibraries([media], req.user);

  const onUserWatchlist = await getRepository(Watchlist).exists({
    where: {
      tmdbId: id,
      mediaType: MediaType.MOVIE,
      requestedBy: {
        id: req.user?.id,
      },
    },
  });

  return mapMovieDetails(
    tmdbMovie,
    mediaForViewer(media, req.user),
    onUserWatchlist
  );
};

movieRoutes.get('/:id', async (req, res, next) => {
  try {
    const data = await movieDetails(
      req,
      Number(req.params.id),
      req.query.language as string | undefined
    );
    return res.status(200).json(data);
  } catch (e) {
    logger.debug('Something went wrong retrieving movie', {
      label: 'API',
      errorMessage: e.message,
      movieId: req.params.id,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve movie.',
    });
  }
});

movieRoutes.get('/:id/recommendations', async (req, res, next) => {
  const tmdb = new TheMovieDb();

  try {
    const results = await tmdb.getMovieRecommendations({
      movieId: Number(req.params.id),
      page: Number(req.query.page),
      language: (req.query.language as string) ?? req.locale,
    });

    const media = await Media.getRelatedMedia(
      req.user,
      results.results.map((result) => ({
        tmdbId: result.id,
        mediaType: MediaType.MOVIE,
      })),
      { includeActiveRequest: true }
    );

    return res.status(200).json({
      page: results.page,
      totalPages: results.total_pages,
      totalResults: results.total_results,
      results: results.results.map((result) =>
        mapMovieResult(
          result,
          media.find(
            (req) =>
              req.tmdbId === result.id && req.mediaType === MediaType.MOVIE
          )
        )
      ),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving movie recommendations', {
      label: 'API',
      errorMessage: e.message,
      movieId: req.params.id,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve movie recommendations.',
    });
  }
});

movieRoutes.get('/:id/similar', async (req, res, next) => {
  const tmdb = new TheMovieDb();

  try {
    const results = await tmdb.getMovieSimilar({
      movieId: Number(req.params.id),
      page: Number(req.query.page),
      language: (req.query.language as string) ?? req.locale,
    });

    const media = await Media.getRelatedMedia(
      req.user,
      results.results.map((result) => ({
        tmdbId: result.id,
        mediaType: MediaType.MOVIE,
      })),
      { includeActiveRequest: true }
    );

    return res.status(200).json({
      page: results.page,
      totalPages: results.total_pages,
      totalResults: results.total_results,
      results: results.results.map((result) =>
        mapMovieResult(
          result,
          media.find(
            (req) =>
              req.tmdbId === result.id && req.mediaType === MediaType.MOVIE
          )
        )
      ),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving similar movies', {
      label: 'API',
      errorMessage: e.message,
      movieId: req.params.id,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve similar movies.',
    });
  }
});

/** Rotten Tomatoes ratings. */
movieRoutes.get('/:id/ratings', async (req, res, next) => {
  const tmdb = new TheMovieDb();
  const rtapi = new RottenTomatoes();

  try {
    const movie = await tmdb.getMovie({
      movieId: Number(req.params.id),
    });

    const rtratings = await rtapi.getMovieRatings(
      movie.title,
      Number(movie.release_date.slice(0, 4))
    );

    if (!rtratings) {
      return next({
        status: 404,
        message: 'Rotten Tomatoes ratings not found.',
      });
    }

    return res.status(200).json(rtratings);
  } catch (e) {
    logger.debug('Something went wrong retrieving movie ratings', {
      label: 'API',
      errorMessage: e.message,
      movieId: req.params.id,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve movie ratings.',
    });
  }
});

/**
 * Rotten Tomatoes and IMDb together. If either source is down or lacks the
 * film, the other is still returned.
 */
movieRoutes.get('/:id/ratingscombined', async (req, res, next) => {
  const tmdb = new TheMovieDb();
  const rtapi = new RottenTomatoes();
  const imdbApi = new IMDBRadarrProxy();

  try {
    const movie = await tmdb.getMovie({
      movieId: Number(req.params.id),
    });

    const [rt, imdb] = await Promise.allSettled([
      rtapi.getMovieRatings(
        movie.title,
        Number(movie.release_date.slice(0, 4))
      ),
      movie.imdb_id
        ? imdbApi.getMovieRatings(movie.imdb_id)
        : Promise.resolve(null),
    ]);

    for (const result of [rt, imdb]) {
      if (result.status === 'rejected') {
        logger.debug('A ratings source failed for a movie', {
          label: 'API',
          errorMessage: (result.reason as Error)?.message,
          movieId: req.params.id,
        });
      }
    }

    const rtratings = rt.status === 'fulfilled' ? rt.value : null;
    const imdbRatings = imdb.status === 'fulfilled' ? imdb.value : null;

    if (!rtratings && !imdbRatings) {
      return next({
        status: 404,
        message: 'No ratings found.',
      });
    }

    const ratings: RatingResponse = {
      ...(rtratings ? { rt: rtratings } : {}),
      ...(imdbRatings ? { imdb: imdbRatings } : {}),
    };

    return res.status(200).json(ratings);
  } catch (e) {
    logger.debug('Something went wrong retrieving movie ratings', {
      label: 'API',
      errorMessage: e.message,
      movieId: req.params.id,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve movie ratings.',
    });
  }
});

export default movieRoutes;
