import type { MovieDetails } from '@server/models/Movie';
import type { TvDetails } from '@server/models/Tv';

/** GET /titles: several titles' details in one request. */
export interface TitlesResponse {
  /** In the order asked, null for one that couldn't be read. */
  titles: {
    mediaType: 'movie' | 'tv';
    tmdbId: number;
    details: MovieDetails | TvDetails | null;
  }[];
}
