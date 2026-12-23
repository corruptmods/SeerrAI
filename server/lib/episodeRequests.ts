import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Episode from '@server/entity/Episode';
import type Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import type SeasonRequest from '@server/entity/SeasonRequest';
import logger from '@server/logger';
import type { EntityManager } from 'typeorm';
import { In } from 'typeorm';

/**
 * Whether what a request asked of one season is here: the whole season, or
 * the single episodes it named. Which episodes are here is only known for the
 * regular copy (Episode Sync), so in 4K named episodes wait for the season.
 */
const seasonHere = async (
  asked: SeasonRequest,
  media: Media,
  is4k: boolean,
  manager?: EntityManager
): Promise<boolean> => {
  const season = media.seasons?.find(
    (s) => s.seasonNumber === asked.seasonNumber
  );
  if (!season) return false;
  if (season[is4k ? 'status4k' : 'status'] === MediaStatus.AVAILABLE) {
    return true;
  }
  if (is4k || media.outsideLibraries || !asked.episodes?.length) return false;
  const numbers = [...new Set(asked.episodes.map((e) => e.episodeNumber))];
  const here = await (
    manager ? manager.getRepository(Episode) : getRepository(Episode)
  ).count({
    where: {
      season: { id: season.id },
      status: MediaStatus.AVAILABLE,
      episodeNumber: In(numbers),
    },
  });
  return here === numbers.length;
};

/** Whether everything a series request asked for is here. */
export const seriesRequestHere = async (
  request: MediaRequest,
  media: Media,
  manager?: EntityManager
): Promise<boolean> => {
  if (!request.seasons?.length) return false;
  for (const asked of request.seasons) {
    if (!(await seasonHere(asked, media, request.is4k, manager))) return false;
  }
  return true;
};

/**
 * Completes requests for single episodes once those are here. The media scans
 * complete a request by its seasons, and a season isn't available until all
 * of it is.
 */
export const completeEpisodeRequests = async (): Promise<void> => {
  const repo = getRepository(MediaRequest);
  const requests = await repo.find({
    where: {
      type: MediaType.TV,
      is4k: false,
      status: MediaRequestStatus.APPROVED,
    },
    relations: { media: { seasons: true }, requestedBy: true },
  });
  for (const request of requests) {
    if (
      !request.media ||
      !request.seasons.some((season) => season.episodes?.length)
    ) {
      continue;
    }
    try {
      if (!(await seriesRequestHere(request, request.media))) continue;
      for (const season of request.seasons) {
        season.status = MediaRequestStatus.COMPLETED;
      }
      request.status = MediaRequestStatus.COMPLETED;
      await repo.save(request);
    } catch (e) {
      logger.error('Could not complete a request for single episodes', {
        label: 'Media Request',
        requestId: request.id,
        errorMessage: e instanceof Error ? e.message : String(e),
      });
    }
  }
};
