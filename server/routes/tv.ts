import IMDBGraphQL from '@server/api/rating/imdbGraphql';
import RottenTomatoes from '@server/api/rating/rottentomatoes';
import type { RatingResponse } from '@server/api/ratings';
import TheMovieDb from '@server/api/themoviedb';
import type { TmdbTvDetails } from '@server/api/themoviedb/interfaces';
import type { DownloadStage } from '@server/constants/downloads';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Episode from '@server/entity/Episode';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import { Watchlist } from '@server/entity/Watchlist';
import downloadTracker from '@server/lib/downloadtracker';
import episodeSync from '@server/lib/episodeSync';
import { featureEnabled } from '@server/lib/features';
import {
  SeriesFinishedError,
  canSubscribe,
  getSubscription,
  otherFollowers,
  subscribe,
  unsubscribe,
  unsubscribeEveryone,
} from '@server/lib/futureSeasons';
import { limitToLibraries } from '@server/lib/libraryVisibility';
import mediaForViewer from '@server/lib/mediaForViewer';
import { Permission } from '@server/lib/permissions';
import { episodesHere } from '@server/lib/seasonEpisodes';
import { seriesProvider } from '@server/lib/seriesMetadata';
import logger from '@server/logger';
import { mapTvResult } from '@server/models/Search';
import type { SeasonRequestCoverage, TvDetails } from '@server/models/Tv';
import { mapSeasonWithEpisodes, mapTvDetails } from '@server/models/Tv';
import type { Request } from 'express';
import { Router } from 'express';
import { In } from 'typeorm';

/** How long a season page waits for Sonarr when its episodes are unmarked. */
const TITLE_READ_WAIT_MS = 1_500;

/** Rank of an episode's download stages; the furthest along is shown. */
const STAGE_ORDER: Record<DownloadStage, number> = {
  failed: 0,
  needsAttention: 1,
  waiting: 2,
  paused: 3,
  queued: 4,
  stalled: 5,
  downloading: 6,
  finishing: 7,
  importing: 8,
  imported: 9,
};

const tvRoutes = Router();

/**
 * A series from its metadata provider in this language, with its overview in
 * English where that language has none.
 */
export const seriesWithOverview = async (
  id: number,
  language?: string
): Promise<TmdbTvDetails> => {
  const provider = await seriesProvider(
    await new TheMovieDb().getTvShow({ tvId: id })
  );
  const series = await provider.getTvShow({ tvId: id, language });
  if (series.overview) {
    return series;
  }
  const { overview } = await provider.getTvShow({ tvId: id });
  return { ...series, overview };
};

/**
 * A series' page details as the viewer may see them: what GET /tv/:id
 * answers, and each title of a batch (GET /titles).
 */
export const tvDetails = async (
  req: Pick<Request, 'locale' | 'user'>,
  id: number,
  language?: string
): Promise<TvDetails> => {
  const tv = await seriesWithOverview(id, language ?? req.locale);
  const media = await Media.getMedia(tv.id, MediaType.TV);
  await limitToLibraries([media], req.user);

  const onUserWatchlist = await getRepository(Watchlist).exists({
    where: {
      tmdbId: id,
      mediaType: MediaType.TV,
      requestedBy: {
        id: req.user?.id,
      },
    },
  });

  const data = mapTvDetails(
    tv,
    mediaForViewer(media, req.user),
    onUserWatchlist
  );
  const here = await episodesHere(media, data.seasons);
  for (const season of data.seasons) {
    season.episodesHere = here.get(season.seasonNumber);
  }
  return data;
};

tvRoutes.get('/:id', async (req, res, next) => {
  try {
    const data = await tvDetails(
      req,
      Number(req.params.id),
      req.query.language as string | undefined
    );
    return res.status(200).json(data);
  } catch (e) {
    logger.debug('Something went wrong retrieving series', {
      label: 'API',
      errorMessage: e.message,
      tvId: req.params.id,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve series.',
    });
  }
});

tvRoutes.get('/:id/season/:seasonNumber', async (req, res, next) => {
  try {
    const tmdb = new TheMovieDb();
    const tmdbTv = await tmdb.getTvShow({
      tvId: Number(req.params.id),
    });
    const metadataProvider = await seriesProvider(tmdbTv);

    const season = await metadataProvider.getTvSeason({
      tvId: Number(req.params.id),
      seasonNumber: Number(req.params.seasonNumber),
      language: (req.query.language as string) ?? req.locale,
    });

    // Per-episode availability, once episode tracking has populated it.
    const availability = new Map<
      number,
      { available: boolean; available4k: boolean }
    >();

    const media = await getRepository(Media).findOne({
      where: { tmdbId: Number(req.params.id), mediaType: MediaType.TV },
      relations: { seasons: true },
    });

    const mediaSeason = media?.seasons.find(
      (s) => s.seasonNumber === Number(req.params.seasonNumber)
    );
    // A copy the viewer's libraries don't hold has no episodes for them.
    await limitToLibraries([media], req.user);

    // The media server holds some or all of the season, yet no episode is
    // marked: Episode Sync hasn't caught up (just requested, or just scanned
    // in). Read the title from Sonarr now rather than show every episode as
    // missing.
    const held =
      !!media &&
      !media.outsideLibraries &&
      !!mediaSeason &&
      [MediaStatus.PARTIALLY_AVAILABLE, MediaStatus.AVAILABLE].includes(
        mediaSeason.status
      );
    let episodesUnknown = false;
    let wholeSeason = false;

    if (mediaSeason) {
      const readRows = () =>
        getRepository(Episode).find({
          where: { season: { id: mediaSeason.id } },
        });
      const noneMarked = (rows: Episode[]) =>
        !rows.some((row) => row.status === MediaStatus.AVAILABLE);

      let episodeRows: Episode[] = await readRows();

      if (held && media && noneMarked(episodeRows)) {
        const read = await Promise.race([
          episodeSync.syncTitle(media.id),
          new Promise<false>((resolve) =>
            setTimeout(() => resolve(false), TITLE_READ_WAIT_MS).unref()
          ),
        ]);
        if (read) {
          episodeRows = await readRows();
        }
        if (noneMarked(episodeRows)) {
          if (mediaSeason.status === MediaStatus.AVAILABLE) {
            // The whole season is there, so every episode is.
            wholeSeason = true;
            for (const episode of season.episodes) {
              availability.set(episode.episode_number, {
                available: true,
                available4k: false,
              });
            }
          } else {
            // Some are there, but nothing yet says which.
            episodesUnknown = true;
          }
        }
      }

      for (const row of episodeRows) {
        availability.set(row.episodeNumber, {
          available:
            wholeSeason ||
            (!media?.outsideLibraries && row.status === MediaStatus.AVAILABLE),
          available4k:
            !media?.outsideLibraries4k &&
            row.status4k === MediaStatus.AVAILABLE,
        });
      }
    }

    // Episodes active requests already cover, so no Request button is offered
    // for one on its way. A season request without episodes covers the whole
    // season.
    const requested: SeasonRequestCoverage = {
      wholeSeason: false,
      episodes: new Set(),
      wholeSeason4k: false,
      episodes4k: new Set(),
    };

    if (media) {
      const activeRequests = await getRepository(MediaRequest).find({
        where: {
          media: { id: media.id },
          status: In([MediaRequestStatus.PENDING, MediaRequestStatus.APPROVED]),
        },
        relations: { seasons: { episodes: true } },
      });

      for (const request of activeRequests) {
        for (const seasonRequest of request.seasons) {
          if (seasonRequest.seasonNumber !== Number(req.params.seasonNumber)) {
            continue;
          }

          if (!seasonRequest.episodes?.length) {
            if (request.is4k) {
              requested.wholeSeason4k = true;
            } else {
              requested.wholeSeason = true;
            }
          } else {
            for (const episode of seasonRequest.episodes) {
              (request.is4k ? requested.episodes4k : requested.episodes).add(
                episode.episodeNumber
              );
            }
          }
        }
      }
    }

    const mapped = mapSeasonWithEpisodes(season, availability, requested);
    if (episodesUnknown) {
      mapped.episodesUnknown = true;
    }
    // Current downloads, from Sonarr's queue and Backfill's own.
    if (media) {
      const progress = [
        ...(media.serviceId != null && media.externalServiceId != null
          ? downloadTracker.getSeriesProgress(
              media.serviceId,
              media.externalServiceId
            )
          : []),
        ...(media.serviceId4k != null && media.externalServiceId4k != null
          ? downloadTracker.getSeriesProgress(
              media.serviceId4k,
              media.externalServiceId4k
            )
          : []),
      ];
      for (const episode of mapped.episodes) {
        const items = progress.filter(
          (item) =>
            item.episode?.seasonNumber === mapped.seasonNumber &&
            item.episode.episodeNumber === episode.episodeNumber
        );
        if (!items.length) continue;
        const furthest = items.reduce((best, item) =>
          (STAGE_ORDER[item.stage] ?? 0) > (STAGE_ORDER[best.stage] ?? 0) ||
          (item.stage === best.stage && item.sizeLeft < best.sizeLeft)
            ? item
            : best
        );
        episode.download = {
          stage: furthest.stage,
          size: furthest.size,
          sizeLeft: furthest.sizeLeft,
        };
      }
    }

    return res.status(200).json(mapped);
  } catch (e) {
    logger.debug('Something went wrong retrieving season', {
      label: 'API',
      errorMessage: e.message,
      tvId: req.params.id,
      seasonNumber: req.params.seasonNumber,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve season.',
    });
  }
});

tvRoutes.get('/:id/recommendations', async (req, res, next) => {
  const tmdb = new TheMovieDb();

  try {
    const results = await tmdb.getTvRecommendations({
      tvId: Number(req.params.id),
      page: Number(req.query.page),
      language: (req.query.language as string) ?? req.locale,
    });

    const media = await Media.getRelatedMedia(
      req.user,
      results.results.map((result) => ({
        tmdbId: result.id,
        mediaType: MediaType.TV,
      })),
      { includeActiveRequest: true }
    );

    return res.status(200).json({
      page: results.page,
      totalPages: results.total_pages,
      totalResults: results.total_results,
      results: results.results.map((result) =>
        mapTvResult(
          result,
          media.find(
            (req) => req.tmdbId === result.id && req.mediaType === MediaType.TV
          )
        )
      ),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving series recommendations', {
      label: 'API',
      errorMessage: e.message,
      tvId: req.params.id,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve series recommendations.',
    });
  }
});

tvRoutes.get('/:id/similar', async (req, res, next) => {
  const tmdb = new TheMovieDb();

  try {
    const results = await tmdb.getTvSimilar({
      tvId: Number(req.params.id),
      page: Number(req.query.page),
      language: (req.query.language as string) ?? req.locale,
    });

    const media = await Media.getRelatedMedia(
      req.user,
      results.results.map((result) => ({
        tmdbId: result.id,
        mediaType: MediaType.TV,
      })),
      { includeActiveRequest: true }
    );

    return res.status(200).json({
      page: results.page,
      totalPages: results.total_pages,
      totalResults: results.total_results,
      results: results.results.map((result) =>
        mapTvResult(
          result,
          media.find(
            (req) => req.tmdbId === result.id && req.mediaType === MediaType.TV
          )
        )
      ),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving similar series', {
      label: 'API',
      errorMessage: e.message,
      tvId: req.params.id,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve similar series.',
    });
  }
});

tvRoutes.get('/:id/ratings', async (req, res, next) => {
  const tmdb = new TheMovieDb();
  const rtapi = new RottenTomatoes();

  try {
    const tv = await tmdb.getTvShow({
      tvId: Number(req.params.id),
    });

    const rtratings = await rtapi.getTVRatings(
      tv.name,
      tv.first_air_date ? Number(tv.first_air_date.slice(0, 4)) : undefined
    );

    if (!rtratings) {
      return next({
        status: 404,
        message: 'Rotten Tomatoes ratings not found.',
      });
    }

    return res.status(200).json(rtratings);
  } catch (e) {
    logger.debug('Something went wrong retrieving series ratings', {
      label: 'API',
      errorMessage: e.message,
      tvId: req.params.id,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve series ratings.',
    });
  }
});

/**
 * Rotten Tomatoes and IMDb together, as for movies. If either source is down or
 * lacks the series, the other is still returned.
 */
tvRoutes.get('/:id/ratingscombined', async (req, res, next) => {
  const tmdb = new TheMovieDb();
  const rtapi = new RottenTomatoes();
  const imdbApi = new IMDBGraphQL();

  try {
    const tv = await tmdb.getTvShow({
      tvId: Number(req.params.id),
    });
    const imdbId = tv.external_ids?.imdb_id;

    const [rt, imdb] = await Promise.allSettled([
      rtapi.getTVRatings(
        tv.name,
        tv.first_air_date ? Number(tv.first_air_date.slice(0, 4)) : undefined
      ),
      imdbId ? imdbApi.getRatings(imdbId) : Promise.resolve(null),
    ]);

    for (const result of [rt, imdb]) {
      if (result.status === 'rejected') {
        logger.debug('A ratings source failed for a series', {
          label: 'API',
          errorMessage: (result.reason as Error)?.message,
          tvId: req.params.id,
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
    logger.debug('Something went wrong retrieving series ratings', {
      label: 'API',
      errorMessage: e.message,
      tvId: req.params.id,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve series ratings.',
    });
  }
});

/* Follow a series' new seasons as they premiere, for the signed-in user. */
tvRoutes.get<{ id: string }>('/:id/future-seasons', async (req, res, next) => {
  try {
    const userId = req.user?.id as number;
    const tmdbId = Number(req.params.id);
    const subscription = await getSubscription(userId, tmdbId);
    // Other followers mark the series followed for everyone; only request
    // managers see who they are.
    const others = await otherFollowers(userId, tmdbId);
    return res.status(200).json({
      ...(subscription
        ? { following: true, fromSeason: subscription.fromSeason }
        : { following: false }),
      ...(others.names.length
        ? {
            othersFollow: true,
            othersFrom: others.fromSeason,
            ...(req.user?.hasPermission(Permission.MANAGE_REQUESTS)
              ? { others: others.names }
              : {}),
          }
        : {}),
    });
  } catch (e) {
    return next({ status: 500, message: e.message });
  }
});

tvRoutes.post<{ id: string }>('/:id/future-seasons', async (req, res, next) => {
  if (!req.user || !canSubscribe(req.user)) {
    return next({
      status: 403,
      message: 'You do not have permission to request series.',
    });
  }
  if (!featureEnabled('newSeasons', req.user)) {
    return next({ status: 403, message: 'Getting new seasons is turned off.' });
  }

  try {
    const subscription = await subscribe(req.user, Number(req.params.id));
    return res
      .status(201)
      .json({ following: true, fromSeason: subscription.fromSeason });
  } catch (e) {
    if (e instanceof SeriesFinishedError) {
      return next({ status: 400, message: e.message });
    }
    logger.debug('Could not follow a series for new seasons', {
      label: 'API',
      tmdbId: req.params.id,
      errorMessage: e.message,
    });
    return next({ status: 500, message: 'Unable to follow this series.' });
  }
});

tvRoutes.delete<{ id: string }>(
  '/:id/future-seasons',
  async (req, res, next) => {
    try {
      if (String(req.query.everyone) === 'true') {
        if (!req.user?.hasPermission(Permission.MANAGE_REQUESTS)) {
          return next({
            status: 403,
            message: 'Only those who manage requests can stop it for everyone.',
          });
        }
        await unsubscribeEveryone(Number(req.params.id));
      } else {
        await unsubscribe(req.user?.id as number, Number(req.params.id));
      }
      return res.status(204).send();
    } catch (e) {
      return next({ status: 500, message: e.message });
    }
  }
);

export default tvRoutes;
