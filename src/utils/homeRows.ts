import { DiscoverSliderType, MUSIC_SLIDERS } from '@server/constants/discover';
import {
  readStreamingRow,
  streamingServiceQuery,
} from '@server/constants/streamingServices';
import type DiscoverSlider from '@server/entity/DiscoverSlider';
import { seasonKey, seasonOf } from '@server/utils/animeSeason';
import { encodeURIExtraParams } from './tmdbSearch';

// titles=true: what its cards show comes along, so the posters needn't wait
// for a second answer (see useCardTitle).
export const RECENTLY_ADDED_URL =
  '/api/v1/media?filter=allavailable&take=20&sort=mediaAdded&titles=true';

/** The latest requests; music's has its own row, playlists as one card. */
export const recentRequestsUrl = (music = false): string =>
  // The API rejects an unencoded comma.
  `/api/v1/request?filter=all&take=10&sort=added&skip=0&${
    music
      ? 'mediaType=music&playlists=group'
      : `mediaType=${encodeURIComponent('movie,tv')}&titles=true`
  }`;

/** The names of genres, shown with the big title. */
export const GENRES_URL = {
  movie: '/api/v1/genres/movie',
  tv: '/api/v1/genres/tv',
} as const;

/** What the big title at the top picks from: the Trending row's first page. */
export const SPOTLIGHT_URL = '/api/v1/discover/trending?page=1';

export const WATCHLIST_URL = '/api/v1/discover/watchlist?titles=true';

/** A row of posters from one of Discover's lists. */
export interface PosterRow {
  sliderKey: string;
  /** Built-in rows' title in `sliderTitles`; an admin's own row has a name. */
  title?:
    | 'suggested'
    | 'trending'
    | 'popularmovies'
    | 'upcoming'
    | 'populartv'
    | 'upcomingtv'
    | 'anime';
  url: string;
  extraParams?: string;
  linkUrl: string;
  hideWhenEmpty?: boolean;
}

/** Whose titles to list, for /discover/people; the API rejects a bare comma. */
export const peopleQuery = (ids: (string | number)[]): string =>
  `ids=${encodeURIComponent(ids.join(','))}`;

/** One page of a poster row; also what the home page preloads. */
export const rowPageUrl = (
  { url, extraParams }: { url: string; extraParams?: string },
  page: number
): string => `${url}?page=${page}${extraParams ? `&${extraParams}` : ''}`;

/**
 * What a home page row of posters shows, or undefined for rows with their own
 * component. `today` is the person's own day (YYYY-MM-DD), for coming-soon
 * rows and the anime season.
 */
export const posterRow = (
  slider: Partial<DiscoverSlider>,
  today: string
): PosterRow | undefined => {
  const data = slider.data ?? '';
  const own = (
    url: string,
    link: string,
    params?: string,
    linkParams = params
  ): PosterRow => ({
    sliderKey: `custom-slider-${slider.id}`,
    url,
    linkUrl: linkParams ? `${link}?${linkParams}` : link,
    ...(params && { extraParams: params }),
  });

  switch (slider.type) {
    case DiscoverSliderType.SUGGESTED:
      return {
        sliderKey: 'suggested',
        title: 'suggested',
        url: '/api/v1/discover/suggested',
        linkUrl: '/discover/suggested',
        hideWhenEmpty: true,
      };
    case DiscoverSliderType.TRENDING:
      return {
        sliderKey: 'trending',
        title: 'trending',
        url: '/api/v1/discover/trending',
        linkUrl: '/discover/trending',
      };
    case DiscoverSliderType.POPULAR_MOVIES:
      return {
        sliderKey: 'popular-movies',
        title: 'popularmovies',
        url: '/api/v1/discover/movies',
        linkUrl: '/discover/movies',
      };
    case DiscoverSliderType.UPCOMING_MOVIES:
      return {
        sliderKey: 'upcoming',
        title: 'upcoming',
        url: '/api/v1/discover/movies',
        extraParams: `primaryReleaseDateGte=${today}`,
        linkUrl: `/discover/movies?primaryReleaseDateGte=${today}`,
      };
    case DiscoverSliderType.POPULAR_TV:
      return {
        sliderKey: 'popular-tv',
        title: 'populartv',
        url: '/api/v1/discover/tv',
        linkUrl: '/discover/tv',
      };
    case DiscoverSliderType.UPCOMING_TV:
      return {
        sliderKey: 'upcoming-tv',
        title: 'upcomingtv',
        url: '/api/v1/discover/tv',
        extraParams: `firstAirDateGte=${today}`,
        linkUrl: `/discover/tv?firstAirDateGte=${today}`,
      };
    case DiscoverSliderType.ANIME:
      return {
        sliderKey: 'anime',
        title: 'anime',
        url: '/api/v1/discover/anime',
        extraParams: `show=airing&season=${seasonKey(
          seasonOf(new Date(`${today}T12:00`))
        )}`,
        linkUrl: '/discover/anime',
      };
    case DiscoverSliderType.TMDB_MOVIE_KEYWORD:
      return own(
        '/api/v1/discover/movies',
        '/discover/movies',
        data && `keywords=${encodeURIExtraParams(data)}`,
        `keywords=${data}`
      );
    case DiscoverSliderType.TMDB_TV_KEYWORD:
      return own(
        '/api/v1/discover/tv',
        '/discover/tv',
        data && `keywords=${encodeURIExtraParams(data)}`,
        `keywords=${data}`
      );
    case DiscoverSliderType.TMDB_MOVIE_GENRE:
      return own(
        '/api/v1/discover/movies',
        '/discover/movies',
        `genre=${data}`
      );
    case DiscoverSliderType.TMDB_TV_GENRE:
      return own('/api/v1/discover/tv', '/discover/tv', `genre=${data}`);
    case DiscoverSliderType.TMDB_STUDIO:
      return own(
        `/api/v1/discover/movies/studio/${data}`,
        `/discover/movies/studio/${data}`
      );
    case DiscoverSliderType.TMDB_NETWORK:
      return own(
        `/api/v1/discover/tv/network/${data}`,
        `/discover/tv/network/${data}`
      );
    case DiscoverSliderType.TMDB_PERSON:
      return own(
        '/api/v1/discover/people',
        '/discover/people',
        `${peopleQuery(data.split(','))}&first=tv`
      );
    case DiscoverSliderType.TMDB_SEARCH:
      return own(
        '/api/v1/search',
        '/search',
        `query=${encodeURIExtraParams(data)}`
      );
    case DiscoverSliderType.TMDB_MOVIE_STREAMING_SERVICES:
      return own(
        '/api/v1/discover/movies',
        '/discover/movies',
        streamingServiceQuery(readStreamingRow(slider.data))
      );
    case DiscoverSliderType.TMDB_TV_STREAMING_SERVICES:
      return own(
        '/api/v1/discover/tv',
        '/discover/tv',
        streamingServiceQuery(readStreamingRow(slider.data))
      );
    default:
      return undefined;
  }
};

/** Rows on screen when the page opens. */
const FIRST_ROWS = 3;

/**
 * What the first rows will ask for, so the page can tell the browser to start
 * on it at once rather than after the app has loaded. Each must be exactly
 * the URL its row asks for, or it is downloaded twice.
 */
export const firstRowUrls = (
  sliders: Partial<DiscoverSlider>[],
  {
    today,
    music,
    suggested,
    recentlyAdded,
  }: {
    today: string;
    /** Whether the person sees each of these rows. */
    music: boolean;
    suggested: boolean;
    recentlyAdded: boolean;
  }
): string[] => {
  const urls: string[] = [];
  for (const slider of sliders) {
    if (urls.length === FIRST_ROWS) {
      break;
    }
    if (slider.type && MUSIC_SLIDERS.includes(slider.type) && !music) {
      continue;
    }
    const poster = posterRow(slider, today);
    if (poster) {
      if (slider.type !== DiscoverSliderType.SUGGESTED || suggested) {
        urls.push(rowPageUrl(poster, 1));
      }
      continue;
    }
    switch (slider.type) {
      case DiscoverSliderType.SPOTLIGHT:
        urls.push(SPOTLIGHT_URL);
        break;
      case DiscoverSliderType.RECENTLY_ADDED:
        if (recentlyAdded) {
          urls.push(RECENTLY_ADDED_URL);
        }
        break;
      case DiscoverSliderType.RECENT_REQUESTS:
        urls.push(recentRequestsUrl());
        break;
      case DiscoverSliderType.MUSIC_RECENT_REQUESTS:
        urls.push(recentRequestsUrl(true));
        break;
      case DiscoverSliderType.PLEX_WATCHLIST:
        urls.push(WATCHLIST_URL);
        break;
      default:
        // Takes a place, but other rows page in their own way.
        if (slider.type !== DiscoverSliderType.DELETING_SOON) {
          urls.push('');
        }
        break;
    }
  }
  // The big title and the Trending row ask for the same.
  return [...new Set(urls.filter(Boolean))];
};
