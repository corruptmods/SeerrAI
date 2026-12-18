import type { TitlesResponse } from '@server/interfaces/api/titlesInterfaces';
import logger from '@server/logger';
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

/** `movie:603,tv:1399`: each title once, at most TITLES_MAX. */
export const parseTitles = (
  value: unknown
): { mediaType: 'movie' | 'tv'; tmdbId: number }[] | undefined => {
  if (typeof value !== 'string' || !value) return undefined;
  const seen = new Set<string>();
  const titles: { mediaType: 'movie' | 'tv'; tmdbId: number }[] = [];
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

export const titlesBatch = async (req: Request, res: Response) => {
  const titles = parseTitles(req.query.items);
  if (!titles) {
    return res.status(400).json({
      status: 400,
      message: `items: up to ${TITLES_MAX} titles, as movie:<id> or tv:<id>, separated by commas.`,
    });
  }
  const language = req.query.language as string | undefined;
  const answer: TitlesResponse = {
    titles: await Promise.all(
      titles.map(async ({ mediaType, tmdbId }) => {
        try {
          const details =
            mediaType === 'movie'
              ? await movieDetails(req, tmdbId, language)
              : await tvDetails(req, tmdbId, language);
          return { mediaType, tmdbId, details };
        } catch (e) {
          logger.debug('Could not read a title for a batch', {
            label: 'API',
            mediaType,
            tmdbId,
            errorMessage: e instanceof Error ? e.message : String(e),
          });
          return { mediaType, tmdbId, details: null };
        }
      })
    ),
  };
  return res.status(200).json(answer);
};
