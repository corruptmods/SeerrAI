import RadarrAPI from '@server/api/servarr/radarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import TheMovieDb from '@server/api/themoviedb';
import { MediaStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import { UserSettings } from '@server/entity/UserSettings';
import { getDeletingSoon } from '@server/lib/deletingSoon';
import { whenHomeTitlesChange } from '@server/lib/homeTitlesChanged';
import { readyTitlePictures } from '@server/lib/imageproxy';
import { seriesProvider } from '@server/lib/seriesMetadata';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { warmCardPoster } from '@server/middleware/warmPosters';
import { In, IsNull, Not } from 'typeorm';

/*
 * Keeps the home page's own rows ready. Recently Added, Recent Requests and
 * Deleting Soon know their titles only by id, so each needs its details from
 * TMDB before its poster can be asked for. Those are kept in memory for 12
 * hours: without this, whoever opened the page first after a restart, or
 * after a quiet night, waited for all of them.
 */

/** After start, once the first pages asked for have had their turn. */
const START_AFTER_MS = 10_000;
/** After a request or an arrival: its save has finished by then. */
const AFTER_CHANGE_MS = 5_000;
/** Mostly answered from memory; only new and expired titles are fetched. */
const EVERY_MS = 15 * 60 * 1000;
/** Titles read at once, so pages being opened keep their share of TMDB. */
const AT_ONCE = 4;
/** A row's worth of each; more requests, as each person sees their own. */
const RECENTLY_ADDED = 20;
const RECENT_REQUESTS = 30;
const DELETING_SOON = 25;
/** Titles whose own page has its pictures ready too, the first in each row. */
const TITLE_PAGES = 40;
/** Languages kept ready: the server's, then those people picked. */
const LANGUAGES = 4;

type Title = { mediaType: MediaType; tmdbId: number };

/** One from each row in turn, so that every row's first posters come first. */
const inTurn = <T>(rows: T[][]): T[] =>
  Array.from({ length: Math.max(...rows.map((row) => row.length)) }, (_, i) =>
    rows.flatMap((row) => row.slice(i, i + 1))
  ).flat();

/** The titles in the home page's own rows, each once. */
export const homeTitles = async (): Promise<Title[]> => {
  const [added, requests, deleting] = await Promise.all([
    getRepository(Media).find({
      select: { id: true, tmdbId: true, mediaType: true },
      where: {
        mediaType: In([MediaType.MOVIE, MediaType.TV]),
        status: In([MediaStatus.AVAILABLE, MediaStatus.PARTIALLY_AVAILABLE]),
        mediaAddedAt: Not(IsNull()),
      },
      loadEagerRelations: false,
      order: { mediaAddedAt: 'DESC' },
      take: RECENTLY_ADDED,
    }),
    getRepository(MediaRequest)
      .createQueryBuilder('request')
      .innerJoin('request.media', 'media')
      .select(['request.id', 'media.id', 'media.tmdbId', 'media.mediaType'])
      .where('request.type IN (:...types)', {
        types: [MediaType.MOVIE, MediaType.TV],
      })
      .orderBy('request.id', 'DESC')
      .take(RECENT_REQUESTS)
      .getMany(),
    // Maintainerr being down doesn't hold up the other rows.
    getDeletingSoon().catch(() => []),
  ]);
  const titles = inTurn<{ mediaType: string; tmdbId: number }>([
    deleting.filter((item) => item.showInRow).slice(0, DELETING_SOON),
    added,
    requests.map((request) => request.media),
  ]).map(({ mediaType, tmdbId }) => ({
    mediaType: mediaType as MediaType,
    tmdbId,
  }));
  return [
    ...new Map(
      titles.map((title) => [`${title.mediaType}:${title.tmdbId}`, title])
    ).values(),
  ];
};

/** The languages people read the app in, the server's own first. */
const languagesInUse = async (): Promise<string[]> => {
  const picked = await getRepository(UserSettings)
    .createQueryBuilder('settings')
    .select('settings.locale', 'locale')
    .addSelect('COUNT(*)', 'people')
    .groupBy('settings.locale')
    .orderBy('people', 'DESC')
    .getRawMany<{ locale: string | null }>();
  return [
    ...new Set(
      [getSettings().main.locale, ...picked.map(({ locale }) => locale)].filter(
        (locale): locale is string => !!locale
      )
    ),
  ].slice(0, LANGUAGES);
};

/** Reads one title as its card will, into the caches. */
const ready = async ({ mediaType, tmdbId }: Title, language: string) => {
  const tmdb = new TheMovieDb();
  const { poster_path: poster, backdrop_path: backdrop } =
    mediaType === MediaType.MOVIE
      ? await tmdb.getMovie({ movieId: tmdbId, language })
      : await (
          await seriesProvider(await tmdb.getTvShow({ tvId: tmdbId }))
        ).getTvShow({ tvId: tmdbId, language });
  warmCardPoster(poster);
  return { poster, backdrop };
};

/** The list of requests names their quality profiles. */
const readyProfiles = () => {
  const { radarr, sonarr } = getSettings();
  return Promise.allSettled([
    ...radarr.map((server) =>
      new RadarrAPI({
        apiKey: server.apiKey,
        url: RadarrAPI.buildUrl(server, '/api/v3'),
      }).getProfiles()
    ),
    ...sonarr.map((server) =>
      new SonarrAPI({
        apiKey: server.apiKey,
        url: SonarrAPI.buildUrl(server, '/api/v3'),
      }).getProfiles()
    ),
  ]);
};

/** What the big title at the top picks from. */
const readyTrending = (languages: string[]) => {
  const { discoverRegion, originalLanguage } = getSettings().main;
  const tmdb = new TheMovieDb({ discoverRegion, originalLanguage });
  return Promise.allSettled(
    languages.map((language) => tmdb.getAllTrending({ page: 1, language }))
  );
};

/** Gets the home page's own rows ready. Never throws. */
export const readyHomeTitles = async (): Promise<void> => {
  try {
    const [titles, languages] = await Promise.all([
      homeTitles(),
      languagesInUse(),
      readyProfiles(),
    ]);
    await readyTrending(languages);
    const queue = languages.flatMap((language) =>
      titles.map((title) => ({ title, language }))
    );
    const pictures: Awaited<ReturnType<typeof ready>>[] = [];
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        // One that can't be read is read by its card, as before.
        const read = await ready(next.title, next.language).catch(
          () => undefined
        );
        if (read) pictures.push(read);
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    // Then the larger pictures of the titles most likely to be opened next.
    if (getSettings().main.cacheImages) {
      for (const title of pictures.slice(0, TITLE_PAGES)) {
        await readyTitlePictures(title);
      }
    }
  } catch (e) {
    logger.debug('Could not get the home page’s titles ready', {
      label: 'Server',
      errorMessage: e instanceof Error ? e.message : String(e),
    });
  }
};

let last: Promise<void> = Promise.resolve();
let soon: NodeJS.Timeout | undefined;

/** One run at a time, each after the last. */
const run = () => {
  last = last.then(readyHomeTitles);
};

/**
 * Gets them ready soon after start and after each request or arrival, and
 * looks again now and then for those whose details have expired.
 */
export const keepHomeTitlesReady = (): void => {
  // The first page sent already knows whether Deleting Soon has anything.
  void getDeletingSoon().catch(() => undefined);
  setTimeout(run, START_AFTER_MS).unref();
  setInterval(run, EVERY_MS).unref();
  whenHomeTitlesChange(() => {
    // Many at once, as in a library scan, share one run.
    soon ??= setTimeout(() => {
      soon = undefined;
      run();
    }, AFTER_CHANGE_MS).unref();
  });
};
