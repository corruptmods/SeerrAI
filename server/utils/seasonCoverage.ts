import { MediaRequestStatus, MediaStatus } from '@server/constants/media';

/** A request, as far as which seasons and episodes it asks for. */
interface CoveringRequest {
  is4k: boolean;
  status: MediaRequestStatus;
  seasons: {
    seasonNumber: number;
    /** Where this season's part of the request stands. */
    status?: MediaRequestStatus;
    episodes?: { episodeNumber: number }[] | null;
  }[];
}

/**
 * Whether a season can't be asked for again: it is all here, an open request
 * covers all of it, or it is there or on its way for another reason. One that
 * is only there or on its way because single episodes were requested is still
 * open, for its other episodes or the whole of it.
 */
export const seasonTaken = (
  seasonNumber: number,
  seasonStatus: MediaStatus | undefined,
  requests: CoveringRequest[],
  is4k: boolean
): boolean => {
  if (seasonStatus === MediaStatus.AVAILABLE) return true;
  let byEpisode = false;
  for (const request of requests) {
    if (
      !!request.is4k !== is4k ||
      request.status === MediaRequestStatus.DECLINED
    ) {
      continue;
    }
    for (const season of request.seasons ?? []) {
      if (season.seasonNumber !== seasonNumber) continue;
      if (season.episodes?.length) {
        byEpisode = true;
      } else if (
        // One that has come, and may be gone again, is asked for no more.
        request.status !== MediaRequestStatus.COMPLETED &&
        season.status !== MediaRequestStatus.COMPLETED
      ) {
        return true;
      }
    }
  }
  return (
    !byEpisode &&
    seasonStatus !== undefined &&
    seasonStatus !== MediaStatus.UNKNOWN &&
    seasonStatus !== MediaStatus.DELETED
  );
};

/** Episodes of a season that open requests already ask for one by one. */
export const episodesAsked = (
  seasonNumber: number,
  requests: CoveringRequest[],
  is4k: boolean
): Set<number> =>
  new Set(
    requests
      .filter(
        (request) =>
          !!request.is4k === is4k &&
          request.status !== MediaRequestStatus.DECLINED &&
          request.status !== MediaRequestStatus.COMPLETED
      )
      .flatMap((request) => request.seasons ?? [])
      .filter(
        (season) =>
          season.seasonNumber === seasonNumber &&
          season.status !== MediaRequestStatus.COMPLETED
      )
      .flatMap((season) => season.episodes ?? [])
      .map((episode) => episode.episodeNumber)
  );
