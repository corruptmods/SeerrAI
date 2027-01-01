import { MediaRequestStatus, MediaStatus } from '@server/constants/media';

export type SeasonState =
  'available' | 'partial' | 'requested' | 'pending' | 'deleted' | 'none';

/** Where a season stands, from its own status and its newest request's. */
export const seasonState = (
  status: MediaStatus | undefined,
  request: MediaRequestStatus | undefined
): SeasonState => {
  switch (status) {
    case MediaStatus.AVAILABLE:
      return 'available';
    case MediaStatus.PARTIALLY_AVAILABLE:
      return 'partial';
    case MediaStatus.PROCESSING:
      return 'requested';
    case MediaStatus.PENDING:
      return 'pending';
    case MediaStatus.DELETED:
      return request === MediaRequestStatus.APPROVED
        ? 'requested'
        : request === MediaRequestStatus.PENDING
          ? 'pending'
          : 'deleted';
    case undefined:
    case MediaStatus.UNKNOWN:
      return request === MediaRequestStatus.APPROVED
        ? 'requested'
        : request === MediaRequestStatus.PENDING
          ? 'pending'
          : 'none';
    default:
      return 'none';
  }
};

interface AiringSeason {
  seasonNumber: number;
  episodeCount: number;
  airDate?: string | null;
  /** Counted from each episode's date, where those are known. */
  episodesAired?: number;
  episodesHere?: number;
}

/**
 * How many of a season's episodes have aired, so one that isn't out yet
 * doesn't count as missing. Without the episodes' own dates it goes by the last
 * one aired. A season that has started although the last
 * episode aired is in an earlier one is numbered by another source (TheTVDB
 * splits seasons TMDB doesn't): all of it counts.
 */
export const airedEpisodes = (
  season: AiringSeason,
  last: { seasonNumber: number; episodeNumber: number } | undefined,
  now = Date.now()
): number => {
  if (season.episodesAired !== undefined) {
    return season.episodesAired;
  }
  if (!last || season.seasonNumber === 0) {
    return season.episodeCount;
  }
  if (season.seasonNumber === last.seasonNumber) {
    return Math.min(last.episodeNumber, season.episodeCount);
  }
  const started =
    !!season.episodesHere ||
    (!!season.airDate && Date.parse(season.airDate) <= now);
  return season.seasonNumber < last.seasonNumber || started
    ? season.episodeCount
    : 0;
};
