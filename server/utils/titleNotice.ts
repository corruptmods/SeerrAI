import type {
  TmdbMovieDetails,
  TmdbTvDetails,
} from '@server/api/themoviedb/interfaces';
import { truncate } from 'lodash';

/** A movie or series as notifications show it: "Title (Year)", plot, poster. */
export const titleNotice = (details: TmdbMovieDetails | TmdbTvDetails) => {
  const [name, date] =
    'title' in details
      ? [details.title, details.release_date]
      : [details.name, details.first_air_date];
  return {
    subject: `${name}${date ? ` (${date.slice(0, 4)})` : ''}`,
    message: truncate(details.overview, {
      length: 500,
      separator: /\s/,
      omission: '…',
    }),
    image: details.poster_path
      ? `https://image.tmdb.org/t/p/w600_and_h900_bestv2${details.poster_path}`
      : undefined,
  };
};
