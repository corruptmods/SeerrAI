import Media from '@server/entity/Media';
import type {
  CardTitle,
  ListedTitle,
  TitlesResponse,
} from '@server/interfaces/api/titlesInterfaces';
import logger from '@server/logger';
import { warmCardPoster } from '@server/middleware/warmPosters';
import type { MovieDetails } from '@server/models/Movie';
import type { TvDetails } from '@server/models/Tv';
import { movieDetails, movieWithOverview } from '@server/routes/movie';
import { seriesWithOverview, tvDetails } from '@server/routes/tv';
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

/** What reading each title answers, null for one that couldn't be read. */
const readEach = <Title extends { posterPath?: string }>(
  titles: TitleRef[],
  read: (title: TitleRef) => Promise<Title>
): Promise<Title | null>[] =>
  titles.map(async (title) => {
    try {
      const found = await read(title);
      // Fetched while the others are still being read.
      warmCardPoster(found.posterPath);
      return found;
    } catch (e) {
      logger.debug('Could not read a title for a batch', {
        label: 'API',
        ...title,
        errorMessage: e instanceof Error ? e.message : String(e),
      });
      return null;
    }
  });

/** The few details a card shows: a title's full ones are many times larger. */
const readCard = async (
  { mediaType, tmdbId }: TitleRef,
  language: string | undefined
): Promise<CardTitle> => {
  const title =
    mediaType === 'movie'
      ? await movieWithOverview(tmdbId, language)
      : await seriesWithOverview(tmdbId, language);
  return {
    id: title.id,
    ...('title' in title
      ? { title: title.title, releaseDate: title.release_date }
      : { name: title.name, firstAirDate: title.first_air_date }),
    overview: title.overview,
    posterPath: title.poster_path,
    backdropPath: title.backdrop_path,
    voteAverage: title.vote_average,
  };
};

/** Null once the wait is over. */
const inTime = <T>(reading: Promise<T>, waitMs: number): Promise<T | null> => {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    reading,
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), waitMs);
    }),
  ]).finally(() => clearTimeout(timer));
};

/**
 * What cards show of the titles in a list of media, sent along with it
 * (?titles=true), so a row's posters don't wait for a second request. One slow
 * title doesn't hold the list back: it comes as null, and its card reads it.
 * Where the titles stand here is one query for them all.
 */
export const titlesWithList = async (
  req: Viewer,
  media: { mediaType: string; tmdbId: number }[],
  waitMs = WITH_LIST_WAIT_MS
): Promise<ListedTitle[]> => {
  const once = new Map<string, TitleRef>();
  for (const { mediaType, tmdbId } of media) {
    if (mediaType === 'movie' || mediaType === 'tv') {
      once.set(`${mediaType}:${tmdbId}`, { mediaType, tmdbId });
    }
  }
  const titles = [...once.values()].slice(0, TITLES_MAX);
  const [cards, here] = await Promise.all([
    Promise.all(
      readEach(titles, (title) => readCard(title, req.locale)).map((reading) =>
        inTime(reading, waitMs)
      )
    ),
    Media.getRelatedMedia(req.user, titles),
  ]);
  return titles.map((title, i) => {
    const card = cards[i];
    const mediaInfo = here.find(
      (m) => m.tmdbId === title.tmdbId && m.mediaType === title.mediaType
    );
    return {
      ...title,
      card: card && {
        ...card,
        ...(mediaInfo && {
          mediaInfo: {
            status: mediaInfo.status,
            outsideLibraries: mediaInfo.outsideLibraries,
            watchlists: mediaInfo.watchlists,
          },
        }),
      },
    };
  });
};

/** A watchlist's titles, each with what its card shows if asked for. */
export const withCards = async <Item extends TitleRef>(
  req: Viewer & Pick<Request, 'query'>,
  items: Item[]
): Promise<(Item & { card?: CardTitle | null })[]> => {
  if (String(req.query.titles) !== 'true') {
    return items;
  }
  const titles = await titlesWithList(req, items);
  return items.map((item) => ({
    ...item,
    card: titles.find(
      (title) =>
        title.tmdbId === item.tmdbId && title.mediaType === item.mediaType
    )?.card,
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
  const language = req.query.language as string | undefined;
  const details = await Promise.all(
    readEach<MovieDetails | TvDetails>(titles, ({ mediaType, tmdbId }) =>
      mediaType === 'movie'
        ? movieDetails(req, tmdbId, language)
        : tvDetails(req, tmdbId, language)
    )
  );
  return res.status(200).json({
    titles: titles.map((title, i) => ({ ...title, details: details[i] })),
  } satisfies TitlesResponse);
};
