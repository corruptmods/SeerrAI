import { MediaStatus } from '@server/constants/media';
import type {
  MovieResult,
  PersonResult,
  TvResult,
} from '@server/models/Search';

type Result = MovieResult | TvResult | PersonResult;

interface HiddenBySettings {
  hideAvailable?: boolean;
  hideBlocklisted?: boolean;
  hideRequested?: boolean;
}

/** The titles left once those the settings keep off lists are taken out. */
export const visibleTitles = <T extends Result>(
  titles: T[],
  { hideAvailable, hideBlocklisted, hideRequested }: HiddenBySettings
): T[] =>
  titles.filter((title) => {
    if (title.mediaType !== 'movie' && title.mediaType !== 'tv') {
      return true;
    }
    const info = title.mediaInfo;
    return !(
      (hideAvailable &&
        (info?.status === MediaStatus.AVAILABLE ||
          info?.status === MediaStatus.PARTIALLY_AVAILABLE)) ||
      (hideBlocklisted && info?.status === MediaStatus.BLOCKLISTED) ||
      (hideRequested && info?.hasActiveRequest)
    );
  });

const SPOTLIGHT_TITLES = 5;

/** The trending titles the home page shows large: those with a picture. */
export const spotlightTitles = (
  results: Result[],
  settings: HiddenBySettings
): (MovieResult | TvResult)[] =>
  visibleTitles(results, settings)
    .filter(
      (title): title is MovieResult | TvResult =>
        (title.mediaType === 'movie' || title.mediaType === 'tv') &&
        !!title.backdropPath &&
        title.mediaInfo?.status !== MediaStatus.BLOCKLISTED
    )
    .slice(0, SPOTLIGHT_TITLES);
