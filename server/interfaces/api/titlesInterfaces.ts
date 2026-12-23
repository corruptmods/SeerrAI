import type Media from '@server/entity/Media';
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

/** What a card shows of a title, named as in its full details. */
export type CardTitle = (
  | Pick<MovieDetails, 'title' | 'releaseDate'>
  | Pick<TvDetails, 'name' | 'firstAirDate'>
) &
  Pick<
    MovieDetails,
    'id' | 'overview' | 'posterPath' | 'backdropPath' | 'voteAverage'
  > & {
    mediaInfo?: Pick<Media, 'status' | 'outsideLibraries' | 'watchlists'>;
  };

/** A title sent with the list it is in (?titles=true). */
export interface ListedTitle {
  mediaType: 'movie' | 'tv';
  tmdbId: number;
  /** Null when it couldn't be read in time: its card then reads it. */
  card: CardTitle | null;
}
