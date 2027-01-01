import PlexTvAPI from '@server/api/plextv';
import TheMovieDb, {
  MovieSortOptionsIterable,
  TvSortOptionsIterable,
} from '@server/api/themoviedb';
import {
  ANIMATION_GENRE_ID,
  ANIME_KEYWORD_ID,
} from '@server/api/themoviedb/constants';
import type {
  TmdbKeyword,
  TmdbMovieResult,
  TmdbSearchMovieResponse,
  TmdbSearchTvResponse,
  TmdbTvResult,
} from '@server/api/themoviedb/interfaces';
import { MediaType } from '@server/constants/media';
import { leftOutServices } from '@server/constants/streamingServices';
import { watchlistSortOf } from '@server/constants/watchlistSort';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { User } from '@server/entity/User';
import type {
  GenreSliderItem,
  WatchlistResponse,
} from '@server/interfaces/api/discoverInterfaces';
import { featureEnabled } from '@server/lib/features';
import { worksOf } from '@server/lib/peopleWork';
import { savedWatchlistPage } from '@server/lib/savedWatchlist';
import type { SearchKey } from '@server/lib/searchText';
import { getSearchText } from '@server/lib/searchText';
import { getSettings } from '@server/lib/settings';
import { getSuggestions } from '@server/lib/suggestions';
import { universeOf, universeTitles } from '@server/lib/universe';
import logger from '@server/logger';
import { mapProductionCompany } from '@server/models/Movie';
import {
  mapCollectionResult,
  mapMovieDetailsToResult,
  mapMovieResult,
  mapPersonResult,
  mapTvDetailsToResult,
  mapTvResult,
} from '@server/models/Search';
import { mapNetwork } from '@server/models/Tv';
import { movieWithOverview } from '@server/routes/movie';
import { withCards } from '@server/routes/titles';
import { seriesWithOverview } from '@server/routes/tv';
import {
  parseSeasonKey,
  seasonDates,
  seasonOf,
} from '@server/utils/animeSeason';
import type { AnimeSignals } from '@server/utils/isAnime';
import { leftOutAsAnime } from '@server/utils/isAnime';
import { isCollection, isMovie, isPerson } from '@server/utils/typeHelpers';
import { Router } from 'express';
import { sortBy } from 'lodash';
import { z } from 'zod';

export const createTmdbWithRegionLanguage = (user?: User): TheMovieDb => {
  const settings = getSettings();

  const discoverRegion =
    user?.settings?.discoverRegion === 'all'
      ? ''
      : user?.settings?.discoverRegion
        ? user?.settings?.discoverRegion
        : settings.main.discoverRegion;

  const originalLanguage =
    user?.settings?.originalLanguage === 'all'
      ? ''
      : user?.settings?.originalLanguage
        ? user?.settings?.originalLanguage
        : settings.main.originalLanguage;

  return new TheMovieDb({
    discoverRegion,
    originalLanguage,
  });
};

export const createTmdbWithBlocklistSettings = (): TheMovieDb => {
  const settings = getSettings();

  return new TheMovieDb({
    discoverRegion: settings.main.blocklistRegion,
    originalLanguage: settings.main.blocklistLanguage,
  });
};

const discoverRoutes = Router();

const QueryFilterOptions = z.object({
  page: z.coerce.string().optional(),
  primaryReleaseDateGte: z.coerce.string().optional(),
  primaryReleaseDateLte: z.coerce.string().optional(),
  firstAirDateGte: z.coerce.string().optional(),
  firstAirDateLte: z.coerce.string().optional(),
  studio: z.coerce.string().optional(),
  genre: z.coerce.string().optional(),
  keywords: z.coerce.string().optional(),
  excludeKeywords: z.coerce.string().optional(),
  language: z.coerce.string().optional(),
  withRuntimeGte: z.coerce.string().optional(),
  withRuntimeLte: z.coerce.string().optional(),
  voteAverageGte: z.coerce.string().optional(),
  voteAverageLte: z.coerce.string().optional(),
  voteCountGte: z.coerce.string().optional(),
  voteCountLte: z.coerce.string().optional(),
  network: z.coerce.string().optional(),
  watchProviders: z.coerce.string().optional(),
  excludeWatchProviders: z.coerce.string().optional(),
  watchRegion: z.coerce.string().optional(),
  status: z.coerce.string().optional(),
  certification: z.coerce.string().optional(),
  certificationGte: z.coerce.string().optional(),
  certificationLte: z.coerce.string().optional(),
  certificationCountry: z.coerce.string().optional(),
  certificationMode: z.enum(['exact', 'range']).optional(),
});

export type FilterOptions = z.infer<typeof QueryFilterOptions>;

/**
 * Streaming services to exclude, in TMDB's format ("8|9"), or undefined. A
 * service also chosen for inclusion stays included.
 */
const excludedServices = (query: FilterOptions): string | undefined => {
  const ids = leftOutServices(
    query.watchProviders,
    query.excludeWatchProviders
  );
  return ids.length ? ids.join('|') : undefined;
};

const MovieApiQuerySchema = QueryFilterOptions.omit({
  certificationMode: true,
}).extend({
  sortBy: z.enum(MovieSortOptionsIterable).optional().catch(undefined),
});
const TvApiQuerySchema = QueryFilterOptions.omit({
  certificationMode: true,
}).extend({
  sortBy: z.enum(TvSortOptionsIterable).optional().catch(undefined),
});

/** A page of films as the API answers it, each with its status here. */
const moviePage = async (
  user: User | undefined,
  data: TmdbSearchMovieResponse,
  extra: Record<string, unknown> = {}
) => {
  const media = await Media.getRelatedMedia(
    user,
    data.results.map((result) => ({
      tmdbId: result.id,
      mediaType: MediaType.MOVIE,
    })),
    { includeActiveRequest: true }
  );
  return {
    page: data.page,
    totalPages: data.total_pages,
    totalResults: data.total_results,
    ...extra,
    results: data.results.map((result) =>
      mapMovieResult(
        result,
        media.find(
          (med) => med.tmdbId === result.id && med.mediaType === MediaType.MOVIE
        )
      )
    ),
  };
};

/** As moviePage, for series. */
const tvPage = async (
  user: User | undefined,
  data: TmdbSearchTvResponse,
  extra: Record<string, unknown> = {}
) => {
  const media = await Media.getRelatedMedia(
    user,
    data.results.map((result) => ({
      tmdbId: result.id,
      mediaType: MediaType.TV,
    })),
    { includeActiveRequest: true }
  );
  return {
    page: data.page,
    totalPages: data.total_pages,
    totalResults: data.total_results,
    ...extra,
    results: data.results.map((result) =>
      mapTvResult(
        result,
        media.find(
          (med) => med.tmdbId === result.id && med.mediaType === MediaType.TV
        )
      )
    ),
  };
};

/** The keywords filtered by, with their names. */
const keywordDetails = async (
  tmdb: TheMovieDb,
  keywords?: string
): Promise<TmdbKeyword[]> => {
  const found = await Promise.all(
    (keywords ? keywords.split(',') : []).map((keywordId) =>
      tmdb.getKeywordDetails({ keywordId: Number(keywordId) })
    )
  );
  return found.filter((keyword): keyword is TmdbKeyword => keyword !== null);
};

/** Today's date where the server is, YYYY-MM-DD. */
const localToday = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60 * 1000)
    .toISOString()
    .split('T')[0];
};

discoverRoutes.get('/movies', async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage(req.user);

  try {
    const query = MovieApiQuerySchema.parse(req.query);
    const keywords = query.keywords;
    const excludeKeywords = query.excludeKeywords;

    const data = await tmdb.getDiscoverMovies({
      page: Number(query.page),
      sortBy: query.sortBy,
      language: req.locale ?? query.language,
      originalLanguage: query.language,
      genre: query.genre,
      studio: query.studio,
      primaryReleaseDateLte: query.primaryReleaseDateLte
        ? new Date(query.primaryReleaseDateLte).toISOString().split('T')[0]
        : undefined,
      primaryReleaseDateGte: query.primaryReleaseDateGte
        ? new Date(query.primaryReleaseDateGte).toISOString().split('T')[0]
        : undefined,
      keywords,
      excludeKeywords,
      withRuntimeGte: query.withRuntimeGte,
      withRuntimeLte: query.withRuntimeLte,
      voteAverageGte: query.voteAverageGte,
      voteAverageLte: query.voteAverageLte,
      voteCountGte: query.voteCountGte,
      voteCountLte: query.voteCountLte,
      watchProviders: query.watchProviders,
      excludeWatchProviders: excludedServices(query),
      watchRegion: query.watchRegion,
      certification: query.certification,
      certificationGte: query.certificationGte,
      certificationLte: query.certificationLte,
      certificationCountry: query.certificationCountry,
    });

    const keywordData = await keywordDetails(tmdb, keywords);

    return res
      .status(200)
      .json(await moviePage(req.user, data, { keywords: keywordData }));
  } catch (e) {
    logger.debug('Something went wrong retrieving popular movies', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve popular movies.',
    });
  }
});

discoverRoutes.get<{ language: string }>(
  '/movies/language/:language',
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage(req.user);

    try {
      const languages = await tmdb.getLanguages();

      const language = languages.find(
        (lang) => lang.iso_639_1 === req.params.language
      );

      if (!language) {
        return next({ status: 404, message: 'Language not found.' });
      }

      const data = await tmdb.getDiscoverMovies({
        page: Number(req.query.page),
        language: (req.query.language as string) ?? req.locale,
        originalLanguage: req.params.language,
      });

      return res
        .status(200)
        .json(await moviePage(req.user, data, { language }));
    } catch (e) {
      logger.debug('Something went wrong retrieving movies by language', {
        label: 'API',
        errorMessage: e.message,
        language: req.params.language,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve movies by language.',
      });
    }
  }
);

discoverRoutes.get<{ genreId: string }>(
  '/movies/genre/:genreId',
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage(req.user);

    try {
      const genres = await tmdb.getMovieGenres({
        language: (req.query.language as string) ?? req.locale,
      });

      const genre = genres.find(
        (genre) => genre.id === Number(req.params.genreId)
      );

      if (!genre) {
        return next({ status: 404, message: 'Genre not found.' });
      }

      const data = await tmdb.getDiscoverMovies({
        page: Number(req.query.page),
        language: (req.query.language as string) ?? req.locale,
        genre: req.params.genreId as string,
      });

      return res.status(200).json(await moviePage(req.user, data, { genre }));
    } catch (e) {
      logger.debug('Something went wrong retrieving movies by genre', {
        label: 'API',
        errorMessage: e.message,
        genreId: req.params.genreId,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve movies by genre.',
      });
    }
  }
);

discoverRoutes.get<{ studioId: string }>(
  '/movies/studio/:studioId',
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage(req.user);

    try {
      const studio = await tmdb.getStudio(Number(req.params.studioId));

      const data = await tmdb.getDiscoverMovies({
        page: Number(req.query.page),
        language: (req.query.language as string) ?? req.locale,
        studio: req.params.studioId as string,
      });

      return res.status(200).json(
        await moviePage(req.user, data, {
          studio: mapProductionCompany(studio),
        })
      );
    } catch (e) {
      logger.debug('Something went wrong retrieving movies by studio', {
        label: 'API',
        errorMessage: e.message,
        studioId: req.params.studioId,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve movies by studio.',
      });
    }
  }
);

discoverRoutes.get('/movies/upcoming', async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage(req.user);

  try {
    const data = await tmdb.getDiscoverMovies({
      page: Number(req.query.page),
      language: (req.query.language as string) ?? req.locale,
      primaryReleaseDateGte: localToday(),
    });

    return res.status(200).json(await moviePage(req.user, data));
  } catch (e) {
    logger.debug('Something went wrong retrieving upcoming movies', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve upcoming movies.',
    });
  }
});

discoverRoutes.get('/tv', async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage(req.user);

  try {
    const query = TvApiQuerySchema.parse(req.query);
    const keywords = query.keywords;
    const excludeKeywords = query.excludeKeywords;
    const data = await tmdb.getDiscoverTv({
      page: Number(query.page),
      sortBy: query.sortBy,
      language: req.locale ?? query.language,
      genre: query.genre,
      network: query.network ? Number(query.network) : undefined,
      firstAirDateLte: query.firstAirDateLte
        ? new Date(query.firstAirDateLte).toISOString().split('T')[0]
        : undefined,
      firstAirDateGte: query.firstAirDateGte
        ? new Date(query.firstAirDateGte).toISOString().split('T')[0]
        : undefined,
      originalLanguage: query.language,
      keywords,
      excludeKeywords,
      withRuntimeGte: query.withRuntimeGte,
      withRuntimeLte: query.withRuntimeLte,
      voteAverageGte: query.voteAverageGte,
      voteAverageLte: query.voteAverageLte,
      voteCountGte: query.voteCountGte,
      voteCountLte: query.voteCountLte,
      watchProviders: query.watchProviders,
      excludeWatchProviders: excludedServices(query),
      watchRegion: query.watchRegion,
      withStatus: query.status,
      certification: query.certification,
      certificationGte: query.certificationGte,
      certificationLte: query.certificationLte,
      certificationCountry: query.certificationCountry,
    });

    const keywordData = await keywordDetails(tmdb, keywords);

    return res
      .status(200)
      .json(await tvPage(req.user, data, { keywords: keywordData }));
  } catch (e) {
    logger.debug('Something went wrong retrieving popular series', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve popular series.',
    });
  }
});

discoverRoutes.get<{ language: string }>(
  '/tv/language/:language',
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage(req.user);

    try {
      const languages = await tmdb.getLanguages();

      const language = languages.find(
        (lang) => lang.iso_639_1 === req.params.language
      );

      if (!language) {
        return next({ status: 404, message: 'Language not found.' });
      }

      const data = await tmdb.getDiscoverTv({
        page: Number(req.query.page),
        language: (req.query.language as string) ?? req.locale,
        originalLanguage: req.params.language,
      });

      return res.status(200).json(await tvPage(req.user, data, { language }));
    } catch (e) {
      logger.debug('Something went wrong retrieving series by language', {
        label: 'API',
        errorMessage: e.message,
        language: req.params.language,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve series by language.',
      });
    }
  }
);

discoverRoutes.get<{ genreId: string }>(
  '/tv/genre/:genreId',
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage(req.user);

    try {
      const genres = await tmdb.getTvGenres({
        language: (req.query.language as string) ?? req.locale,
      });

      const genre = genres.find(
        (genre) => genre.id === Number(req.params.genreId)
      );

      if (!genre) {
        return next({ status: 404, message: 'Genre not found.' });
      }

      const data = await tmdb.getDiscoverTv({
        page: Number(req.query.page),
        language: (req.query.language as string) ?? req.locale,
        genre: req.params.genreId,
      });

      return res.status(200).json(await tvPage(req.user, data, { genre }));
    } catch (e) {
      logger.debug('Something went wrong retrieving series by genre', {
        label: 'API',
        errorMessage: e.message,
        genreId: req.params.genreId,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve series by genre.',
      });
    }
  }
);

discoverRoutes.get<{ networkId: string }>(
  '/tv/network/:networkId',
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage(req.user);

    try {
      const network = await tmdb.getNetwork(Number(req.params.networkId));

      const data = await tmdb.getDiscoverTv({
        page: Number(req.query.page),
        language: (req.query.language as string) ?? req.locale,
        network: Number(req.params.networkId),
      });

      return res
        .status(200)
        .json(await tvPage(req.user, data, { network: mapNetwork(network) }));
    } catch (e) {
      logger.debug('Something went wrong retrieving series by network', {
        label: 'API',
        errorMessage: e.message,
        networkId: req.params.networkId,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve series by network.',
      });
    }
  }
);

discoverRoutes.get('/tv/upcoming', async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage(req.user);

  try {
    const data = await tmdb.getDiscoverTv({
      page: Number(req.query.page),
      language: (req.query.language as string) ?? req.locale,
      firstAirDateGte: localToday(),
    });

    return res.status(200).json(await tvPage(req.user, data));
  } catch (e) {
    logger.debug('Something went wrong retrieving upcoming series', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve upcoming series.',
    });
  }
});

/*
 * Anime: series airing in a season, premiering in one, most popular, or films,
 * optionally from one country. Matches Seerr's anime definition elsewhere
 * (utils/isAnime), so every title listed is one Seerr would send to Sonarr or
 * Radarr as anime: TMDB's anime tag from any country not excluded by an admin
 * (unless in Japanese), plus untagged Japanese animation, since many series
 * (especially new ones) lack the tag. TMDB can't query "tagged OR Japanese
 * animation", so each page merges the same page of both queries. They never
 * overlap, so nothing repeats or is missed, and the page count is the longer
 * one's. Each page is sorted by popularity. Excluded-country titles are dropped
 * from their page, so a page can have fewer than TMDB's 20 without being last.
 * The person's region applies, as on every Discover page, but not their
 * Discover Language: filtering to one language would drop most anime. People
 * who don't want anime hide the row.
 */
discoverRoutes.get('/anime', async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage(req.user);
  const show = (req.query.show as string | undefined) ?? 'airing';
  const season = req.query.season
    ? parseSeasonKey(req.query.season as string)
    : seasonOf(new Date());

  if (!season) {
    return next({ status: 400, message: 'Unknown season.' });
  }

  const { start, end } = seasonDates(season);
  const leaveOut = getSettings().main.animeExcludedCountries ?? [];
  const common = {
    page: Number(req.query.page) || 1,
    language: req.locale,
    sortBy: 'popularity.desc' as const,
    originCountry: (req.query.country as string | undefined)?.toUpperCase(),
  };
  const tagged = {
    ...common,
    keywords: String(ANIME_KEYWORD_ID),
    originalLanguage: 'all',
  };
  const untagged = {
    ...common,
    genre: String(ANIMATION_GENRE_ID),
    originalLanguage: 'ja',
    excludeKeywords: String(ANIME_KEYWORD_ID),
  };
  const pageOf = <T extends { popularity: number }>(
    pages: { total_pages: number; total_results: number }[],
    results: T[]
  ) => ({
    page: common.page,
    totalPages: Math.max(...pages.map((one) => one.total_pages)),
    totalResults: pages.reduce((sum, one) => sum + one.total_results, 0),
    results: results.sort((a, b) => b.popularity - a.popularity),
  });

  try {
    if (show === 'films') {
      const pages = await Promise.all([
        tmdb.getDiscoverMovies(tagged),
        tmdb.getDiscoverMovies(untagged),
      ]);
      // TMDB lists don't include production country, so with a country
      // excluded, tagged non-Japanese films are looked up. If lookup fails the
      // film is kept, since TMDB tags it anime.
      const kept = await Promise.all(
        pages[0].results.map(async (result) => {
          if (!leaveOut.length || result.original_language === 'ja') {
            return [result];
          }
          const details: AnimeSignals | undefined = await tmdb
            .getMovieForScan({ movieId: result.id })
            .catch(() => undefined);
          return details &&
            leftOutAsAnime(
              { ...details, original_language: result.original_language },
              leaveOut
            )
            ? []
            : [result];
        })
      );
      const results = [...kept.flat(), ...pages[1].results];
      const media = await Media.getRelatedMedia(
        req.user,
        results.map((result) => ({
          tmdbId: result.id,
          mediaType: MediaType.MOVIE,
        })),
        { includeActiveRequest: true }
      );

      const listed = pageOf(pages, results);
      return res.status(200).json({
        ...listed,
        results: listed.results.flatMap((result) => {
          const info = media.find(
            (med) =>
              med.tmdbId === result.id && med.mediaType === MediaType.MOVIE
          );
          // An admin marked this title not anime.
          return info?.animeSetting === false
            ? []
            : [mapMovieResult(result, info)];
        }),
      });
    }

    const dates = {
      ...(show === 'airing' && { airDateGte: start, airDateLte: end }),
      ...(show === 'premieres' && {
        firstAirDateGte: start,
        firstAirDateLte: end,
      }),
    };
    const pages = await Promise.all([
      tmdb.getDiscoverTv({ ...tagged, ...dates }),
      tmdb.getDiscoverTv({ ...untagged, ...dates }),
    ]);
    const results = [
      ...pages[0].results.filter((result) => !leftOutAsAnime(result, leaveOut)),
      ...pages[1].results,
    ];
    const media = await Media.getRelatedMedia(
      req.user,
      results.map((result) => ({
        tmdbId: result.id,
        mediaType: MediaType.TV,
      })),
      { includeActiveRequest: true }
    );

    const listed = pageOf(pages, results);
    return res.status(200).json({
      ...listed,
      results: listed.results.flatMap((result) => {
        const info = media.find(
          (med) => med.tmdbId === result.id && med.mediaType === MediaType.TV
        );
        return info?.animeSetting === false ? [] : [mapTvResult(result, info)];
      }),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving anime', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve anime.',
    });
  }
});

discoverRoutes.get('/trending', async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage(req.user);

  try {
    const mediaType = (req.query.mediaType as 'all' | 'movie' | 'tv') ?? 'all';
    const timeWindow =
      (req.query.timeWindow as 'day' | 'week') === 'week' ? 'week' : 'day';
    const language = (req.query.language as string) ?? req.locale;
    const page = Number(req.query.page);

    const trendingFetchers = {
      movie: async () => ({
        data: await tmdb.getMovieTrending({ page, language, timeWindow }),
        mapper: mapMovieResult,
        type: MediaType.MOVIE,
      }),
      tv: async () => ({
        data: await tmdb.getTvTrending({ page, language, timeWindow }),
        mapper: mapTvResult,
        type: MediaType.TV,
      }),
      all: async () => ({
        data: await tmdb.getAllTrending({ page, language, timeWindow }),
        mapper: (result: any, media?: Media) => {
          if (isMovie(result)) {
            return mapMovieResult(result, media);
          } else if (isPerson(result)) {
            return mapPersonResult(result);
          } else if (isCollection(result)) {
            return mapCollectionResult(result);
          } else {
            return mapTvResult(result, media);
          }
        },
        type: null,
      }),
    } as const;

    const { data, mapper, type } = await trendingFetchers[mediaType]();

    const media = await Media.getRelatedMedia(
      req.user,
      data.results.map((result) => ({
        tmdbId: result.id,
        mediaType: isMovie(result) ? MediaType.MOVIE : MediaType.TV,
      })),
      { includeActiveRequest: true }
    );

    return res.status(200).json({
      page: data.page,
      totalPages: data.total_pages,
      totalResults: data.total_results,
      results: data.results.map((result) => {
        // A film and a series can share an id.
        const resultType =
          type ?? (isMovie(result) ? MediaType.MOVIE : MediaType.TV);
        const selectedMedia = media.find(
          (med) => med.tmdbId === result.id && med.mediaType === resultType
        );

        return mapper(result, selectedMedia);
      }),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving trending items', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve trending items.',
    });
  }
});

discoverRoutes.get<{ keywordId: string }>(
  '/keyword/:keywordId/movies',
  async (req, res, next) => {
    const tmdb = new TheMovieDb();

    try {
      const data = await tmdb.getMoviesByKeyword({
        keywordId: Number(req.params.keywordId),
        page: Number(req.query.page),
        language: (req.query.language as string) ?? req.locale,
      });

      return res.status(200).json(await moviePage(req.user, data));
    } catch (e) {
      logger.debug('Something went wrong retrieving movies by keyword', {
        label: 'API',
        errorMessage: e.message,
        keywordId: req.params.keywordId,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve movies by keyword.',
      });
    }
  }
);

discoverRoutes.get<{ language: string }, GenreSliderItem[]>(
  '/genreslider/movie',
  async (req, res, next) => {
    const tmdb = new TheMovieDb();

    try {
      const mappedGenres: GenreSliderItem[] = [];

      const genres = await tmdb.getMovieGenres({
        language: (req.query.language as string) ?? req.locale,
      });

      await Promise.all(
        genres.map(async (genre) => {
          const genreData = await tmdb.getDiscoverMovies({
            genre: genre.id.toString(),
          });

          mappedGenres.push({
            id: genre.id,
            name: genre.name,
            backdrops: genreData.results
              .filter((title) => !!title.backdrop_path)
              .map((title) => title.backdrop_path) as string[],
          });
        })
      );

      const sortedData = sortBy(mappedGenres, 'name');

      return res.status(200).json(sortedData);
    } catch (e) {
      logger.debug('Something went wrong retrieving the movie genre slider', {
        label: 'API',
        errorMessage: e.message,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve movie genre slider.',
      });
    }
  }
);

discoverRoutes.get<{ language: string }, GenreSliderItem[]>(
  '/genreslider/tv',
  async (req, res, next) => {
    const tmdb = new TheMovieDb();

    try {
      const mappedGenres: GenreSliderItem[] = [];

      const genres = await tmdb.getTvGenres({
        language: (req.query.language as string) ?? req.locale,
      });

      await Promise.all(
        genres.map(async (genre) => {
          const genreData = await tmdb.getDiscoverTv({
            genre: genre.id.toString(),
          });

          mappedGenres.push({
            id: genre.id,
            name: genre.name,
            backdrops: genreData.results
              .filter((title) => !!title.backdrop_path)
              .map((title) => title.backdrop_path) as string[],
          });
        })
      );

      const sortedData = sortBy(mappedGenres, 'name');

      return res.status(200).json(sortedData);
    } catch (e) {
      logger.debug('Something went wrong retrieving the series genre slider', {
        label: 'API',
        errorMessage: e.message,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve series genre slider.',
      });
    }
  }
);

discoverRoutes.get<Record<string, unknown>, WatchlistResponse>(
  '/watchlist',
  async (req, res) => {
    const userRepository = getRepository(User);
    const itemsPerPage = 20;
    const page = req.query.page ? Number(req.query.page) : 1;
    const offset = (page - 1) * itemsPerPage;
    const sort = watchlistSortOf(req.query.sort);

    const activeUser = await userRepository.findOne({
      where: { id: req.user?.id },
      select: { id: true, plexToken: true },
    });

    if (activeUser && !activeUser?.plexToken) {
      // Non-Plex users see their saved watchlist.
      const [result, total] = await savedWatchlistPage(
        activeUser.id,
        offset,
        itemsPerPage,
        sort
      );
      if (total) {
        return res.json({
          page: page,
          totalPages: Math.ceil(total / itemsPerPage),
          totalResults: total,
          results: await withCards(req, result),
        });
      }
    }
    if (!activeUser?.plexToken) {
      // No Plex token: empty list.
      return res.json({
        page: 1,
        totalPages: 1,
        totalResults: 0,
        results: [],
      });
    }

    const plexTV = new PlexTvAPI(activeUser.plexToken);

    const watchlist = await plexTV.getWatchlist({ offset, sort });

    return res.json({
      page,
      totalPages: Math.ceil(watchlist.totalSize / itemsPerPage),
      totalResults: watchlist.totalSize,
      results: await withCards(
        req,
        watchlist.items.map((item) => ({
          id: item.tmdbId,
          ratingKey: item.ratingKey,
          title: item.title,
          mediaType:
            item.type === 'show' ? ('tv' as const) : ('movie' as const),
          tmdbId: item.tmdbId,
        }))
      ),
    });
  }
);

/** A list of numbers in the address, at most ten. */
const idList = z
  .string()
  .regex(/^\d+(,\d+){0,9}$/)
  .transform((ids) => [...new Set(ids.split(',').map(Number))]);

const peopleQuery = z.object({
  ids: idList,
  first: z.enum(['movie', 'tv']).optional(),
  /** The title the row is shown on, as "tv-1001". */
  except: z
    .string()
    .regex(/^(movie|tv)-\d+$/)
    .optional(),
});

/** What one or more people made: "More from …" and an admin's own rows. */
discoverRoutes.get('/people', async (req, res, next) => {
  const itemsPerPage = 20;
  const page = Math.max(1, Number(req.query.page) || 1);
  const query = peopleQuery.safeParse(req.query);
  if (!query.success) {
    return next({ status: 400, message: 'Say whose titles to list.' });
  }
  const { ids, first, except } = query.data;
  const [type, id] = except?.split('-') ?? [];

  try {
    const tmdb = new TheMovieDb();
    const works = worksOf(
      await Promise.all(
        ids.map((personId) =>
          tmdb.getPersonCombinedCredits({
            personId,
            language: (req.query.language as string) ?? req.locale,
          })
        )
      ),
      {
        first,
        except: except
          ? { type: type as 'movie' | 'tv', id: Number(id) }
          : undefined,
      }
    );
    const shown = works.slice((page - 1) * itemsPerPage, page * itemsPerPage);
    const media = await Media.getRelatedMedia(
      req.user,
      shown.map((work) => ({
        tmdbId: work.id,
        mediaType: work.media_type === 'movie' ? MediaType.MOVIE : MediaType.TV,
      })),
      { includeActiveRequest: true }
    );

    return res.status(200).json({
      page,
      totalPages: Math.max(1, Math.ceil(works.length / itemsPerPage)),
      totalResults: works.length,
      results: shown.map((work) => {
        const mediaType =
          work.media_type === 'movie' ? MediaType.MOVIE : MediaType.TV;
        const related = media.find(
          (m) => m.tmdbId === work.id && m.mediaType === mediaType
        );
        return mediaType === MediaType.MOVIE
          ? mapMovieResult(work as unknown as TmdbMovieResult, related)
          : mapTvResult(work as unknown as TmdbTvResult, related);
      }),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving what people made', {
      label: 'API',
      errorMessage: e.message,
      people: ids,
    });
    return next({ status: 500, message: 'Unable to retrieve their titles.' });
  }
});

const universeQuery = z.object({
  type: z.enum(['movie', 'tv']),
  id: z.coerce.number().int().positive(),
});

/**
 * The other titles of the universe a film or series is in, with its name;
 * `whole=true` keeps the title itself. Empty when it is in none.
 */
discoverRoutes.get('/universe', async (req, res, next) => {
  const itemsPerPage = 20;
  const page = Math.max(1, Number(req.query.page) || 1);
  const query = universeQuery.safeParse(req.query);
  if (!query.success) {
    return next({ status: 400, message: 'Say which title’s universe.' });
  }
  const title = query.data;

  try {
    const universe = await universeOf(title);
    const titles = universe
      ? universeTitles(universe, {
          first: title.type,
          except: String(req.query.whole) === 'true' ? undefined : title,
        })
      : [];
    const shown = titles.slice((page - 1) * itemsPerPage, page * itemsPerPage);
    const [cards, media] = await Promise.all([
      Promise.all(
        shown.map(async ({ type, id }) => {
          try {
            return type === 'movie'
              ? mapMovieDetailsToResult(await movieWithOverview(id, req.locale))
              : mapTvDetailsToResult(await seriesWithOverview(id, req.locale));
          } catch {
            // One TMDB no longer has.
            return null;
          }
        })
      ),
      Media.getRelatedMedia(
        req.user,
        shown.map(({ type, id }) => ({
          tmdbId: id,
          mediaType: type === 'movie' ? MediaType.MOVIE : MediaType.TV,
        })),
        { includeActiveRequest: true }
      ),
    ]);

    return res.status(200).json({
      name: universe?.name ?? null,
      page,
      totalPages: Math.max(1, Math.ceil(titles.length / itemsPerPage)),
      totalResults: titles.length,
      results: cards.flatMap((card) => {
        if (!card?.poster_path) return [];
        const mediaType =
          card.media_type === 'movie' ? MediaType.MOVIE : MediaType.TV;
        const related = media.find(
          (m) => m.tmdbId === card.id && m.mediaType === mediaType
        );
        return card.media_type === 'movie'
          ? mapMovieResult(card, related)
          : mapTvResult(card, related);
      }),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving a universe', {
      label: 'API',
      errorMessage: e.message,
      ...title,
    });
    return next({ status: 500, message: 'Unable to retrieve its universe.' });
  }
});

/**
 * Titles like this person's recent watch history. Empty instead of an error
 * when there's nothing to go on, so the row just doesn't show.
 */
discoverRoutes.get('/suggested', async (req, res, next) => {
  const itemsPerPage = 20;
  const page = Math.max(1, Number(req.query.page) || 1);

  try {
    if (!req.user) {
      return next({ status: 401, message: 'Not signed in.' });
    }

    if (!featureEnabled('suggestedForYou', req.user)) {
      return res
        .status(200)
        .json({ page: 1, totalPages: 1, totalResults: 0, results: [] });
    }

    const mediaType = req.query.mediaType;
    const suggestions = (await getSuggestions(req.user)).filter(
      (result) =>
        (mediaType !== 'movie' && mediaType !== 'tv') ||
        result.media_type === mediaType
    );
    const pageResults = suggestions.slice(
      (page - 1) * itemsPerPage,
      page * itemsPerPage
    );

    const media = await Media.getRelatedMedia(
      req.user,
      pageResults.map((result) => ({
        tmdbId: result.id,
        mediaType:
          result.media_type === 'movie' ? MediaType.MOVIE : MediaType.TV,
      })),
      { includeActiveRequest: true }
    );

    return res.status(200).json({
      page,
      totalPages: Math.max(1, Math.ceil(suggestions.length / itemsPerPage)),
      totalResults: suggestions.length,
      results: pageResults.map((result) => {
        const mediaType =
          result.media_type === 'movie' ? MediaType.MOVIE : MediaType.TV;
        const related = media.find(
          (m) => m.tmdbId === result.id && m.mediaType === mediaType
        );
        return result.media_type === 'movie'
          ? mapMovieResult(result, related)
          : mapTvResult(result, related);
      }),
    });
  } catch (e) {
    logger.warn('Could not build suggestions', {
      label: 'Suggestions',
      userId: req.user?.id,
      errorMessage: e instanceof Error ? e.message : String(e),
    });
    return next({ status: 500, message: 'Could not build suggestions.' });
  }
});

/**
 * Filterable text for each title on a poster page: names, cast and characters,
 * crew, genres and keywords. Up to 60 titles per call, as "movie:603,tv:1399".
 */
discoverRoutes.get('/search-text', async (req, res, next) => {
  // The validator may have split the list already; a plain string works too.
  const raw = req.query.ids as unknown;
  const keys = (Array.isArray(raw) ? raw : String(raw ?? '').split(','))
    .map((key) => String(key).trim())
    .filter((key): key is SearchKey => /^(movie|tv):[1-9]\d{0,9}$/.test(key))
    .slice(0, 60);

  try {
    return res.status(200).json(await getSearchText(keys));
  } catch (e) {
    logger.warn('Could not read titles to filter by', {
      label: 'Search Text',
      errorMessage: e instanceof Error ? e.message : String(e),
    });
    return next({ status: 500, message: 'Could not read titles.' });
  }
});

export default discoverRoutes;
