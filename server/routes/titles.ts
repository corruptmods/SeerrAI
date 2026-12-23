import type {
  CardTitle,
  ListedTitle,
  TitlesResponse,
} from '@server/interfaces/api/titlesInterfaces';
import logger from '@server/logger';
import { warmCardPoster } from '@server/middleware/warmPosters';
import type { MovieDetails } from '@server/models/Movie';
import type { TvDetails } from '@server/models/Tv';
import { movieDetails } from '@server/routes/movie';
import { tvDetails } from '@server/routes/tv';
import type { Request, Response } from 'express';

/*
 * Several titles' details in one request: each exactly what GET /movie/:id or
 * /tv/:id answers. Rows of cards (Recently Added, Recent Requests) fetch
 * their titles together, so posters don't wait on a request per card.
 */

/** Most titles in one batch: a row's worth. */
export const TITLES_MAX = 25;

/** Whom the details are for. */
type Viewer = Pick<Request, 'locale' | 'user'>;

type TitleRef = { mediaType: 'movie' | 'tv'; tmdbId: number };

/** `movie:603,tv:1399`: each title once, at most TITLES_MAX. */
export const parseTitles = (value: unknown): TitleRef[] | undefined => {
  if (typeof value !== 'string' || !value) return undefined;
  const seen = new Set<string>();
  const titles: TitleRef[] = [];
  for (const item of value.split(',')) {
    const match = /^(movie|tv):([1-9]\d{0,9})$/.exec(item.trim());
    if (!match) return undefined;
    if (seen.has(match[0])) continue;
    seen.add(match[0]);
    titles.push({
      mediaType: match[1] as 'movie' | 'tv',
      tmdbId: Number(match[2]),
    });
  }
  return titles.length && titles.length <= TITLES_MAX ? titles : undefined;
};

/** How long a list waits for the titles sent with it. */
const WITH_LIST_WAIT_MS = 2_000;

/** Each title's details, null for one that couldn't be read (or not in time). */
const readTitles = (
  req: Viewer,
  titles: TitleRef[],
  language?: string,
  waitMs?: number
): Promise<TitlesResponse['titles']> =>
  Promise.all(
    titles.map(async ({ mediaType, tmdbId }) => {
      let timer: NodeJS.Timeout | undefined;
      const read = (
        mediaType === 'movie'
          ? movieDetails(req, tmdbId, language)
          : tvDetails(req, tmdbId, language)
      ).then(
        (details) => {
          // Fetched while the others are still being read.
          warmCardPoster(details.posterPath);
          return details;
        },
        (e) => {
          logger.debug('Could not read a title for a batch', {
            label: 'API',
            mediaType,
            tmdbId,
            errorMessage: e instanceof Error ? e.message : String(e),
          });
          return null;
        }
      );
      const details = await (waitMs === undefined
        ? read
        : Promise.race([
            read,
            new Promise<null>((resolve) => {
              timer = setTimeout(() => resolve(null), waitMs);
            }),
          ]).finally(() => clearTimeout(timer)));
      return { mediaType, tmdbId, details };
    })
  );

/** The few details a card shows: a title's full ones are many times larger. */
const cardOf = (details: MovieDetails | TvDetails): CardTitle => ({
  id: details.id,
  ...('title' in details
    ? { title: details.title, releaseDate: details.releaseDate }
    : { name: details.name, firstAirDate: details.firstAirDate }),
  overview: details.overview,
  posterPath: details.posterPath,
  backdropPath: details.backdropPath,
  voteAverage: details.voteAverage,
  ...(details.mediaInfo && {
    mediaInfo: {
      status: details.mediaInfo.status,
      outsideLibraries: details.mediaInfo.outsideLibraries,
      watchlists: details.mediaInfo.watchlists,
    },
  }),
});

/**
 * What cards show of the titles in a list of media, sent along with it
 * (?titles=true), so a row's posters don't wait for a second request. One slow
 * title doesn't hold the list back: it comes as null, and its card reads it.
 */
export const titlesWithList = async (
  req: Viewer,
  media: { mediaType: string; tmdbId: number }[]
): Promise<ListedTitle[]> => {
  const titles = new Map<string, TitleRef>();
  for (const { mediaType, tmdbId } of media) {
    if (mediaType === 'movie' || mediaType === 'tv') {
      titles.set(`${mediaType}:${tmdbId}`, { mediaType, tmdbId });
    }
  }
  const read = await readTitles(
    req,
    [...titles.values()].slice(0, TITLES_MAX),
    undefined,
    WITH_LIST_WAIT_MS
  );
  return read.map(({ details, ...title }) => ({
    ...title,
    card: details && cardOf(details),
  }));
};

export const titlesBatch = async (req: Request, res: Response) => {
  const titles = parseTitles(req.query.items);
  if (!titles) {
    return res.status(400).json({
      status: 400,
      message: `items: up to ${TITLES_MAX} titles, as movie:<id> or tv:<id>, separated by commas.`,
    });
  }
  return res.status(200).json({
    titles: await readTitles(
      req,
      titles,
      req.query.language as string | undefined
    ),
  } satisfies TitlesResponse);
};
