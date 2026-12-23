import {
  COVER_ART_ARCHIVE_URL,
  albumCoverPath,
} from '@server/api/coverartarchive';
import { musicImageProxy, warmCovers } from '@server/lib/imageproxy';
import { musicReady } from '@server/lib/music/access';
import { artistImages } from '@server/lib/music/artistImage';
import { chartArtists, charts, chartsMatched } from '@server/lib/music/charts';
import { newReleases } from '@server/lib/music/newReleases';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';

/*
 * Keeps the Music rows ready, as homeTitles does the home page's. The charts
 * name songs and albums only by title: each is matched to MusicBrainz once,
 * one a second, so whoever opened the page first after a restart found those
 * rows empty. Artists' pictures take a question to Lidarr each.
 */

/** After start, once the home page's own titles have had their turn. */
const START_AFTER_MS = 20_000;
/** Answered from memory; only what has changed or expired is fetched. */
const EVERY_MS = 15 * 60 * 1000;
/** A row's worth of each. */
const A_ROW = 20;
/** How wide an artist's card asks for its picture. */
const CARD_WIDTH = 480;

/** Gets an artist's picture as their card will ask for it. */
const readyArtistPicture = async (artistId: string) => {
  const { photo } = await artistImages(artistId);
  if (!photo) return;
  const proxy = musicImageProxy(photo.source);
  const original = await proxy.getImage(photo.path);
  await proxy.getVariant(
    photo.path,
    { format: 'avif', width: CARD_WIDTH },
    original,
    { convert: true }
  );
};

/** Gets the rows everyone sees ready, and their pictures. Never throws. */
export const readyMusic = async (): Promise<void> => {
  // Off, or no Lidarr: nobody has a Music page.
  if (!musicReady() || !getSettings().music.listenBrainz) return;
  try {
    const [fresh] = await Promise.all([
      newReleases().catch(() => []),
      charts(),
    ]);
    // New entries are matched by now, as well as they can be.
    await chartsMatched();
    const found = await charts();
    if (!getSettings().main.cacheImages) return;
    const covers = [
      ...fresh
        .slice(0, A_ROW)
        .map(({ coverUrl }) => coverUrl.slice(COVER_ART_ARCHIVE_URL.length)),
      ...found.songs
        .slice(0, A_ROW)
        .flatMap(({ song }) => song.versions[0]?.from?.mbId ?? [])
        .map((id) => albumCoverPath(id)),
      ...found.albums.slice(0, A_ROW).map(({ id }) => albumCoverPath(id)),
    ];
    warmCovers([...new Set(covers)]);
    // One at a time: Lidarr's answers are slow, and pages being opened ask it
    // for theirs.
    for (const artist of chartArtists(found).slice(0, A_ROW)) {
      await readyArtistPicture(artist.id).catch(() => undefined);
    }
  } catch (e) {
    logger.debug('Could not get the Music rows ready', {
      label: 'Music',
      errorMessage: e instanceof Error ? e.message : String(e),
    });
  }
};

/** Gets them ready soon after start, and looks again now and then. */
export const keepMusicReady = (): void => {
  let last: Promise<void> = Promise.resolve();
  const run = () => {
    last = last.then(readyMusic);
  };
  setTimeout(run, START_AFTER_MS).unref();
  setInterval(run, EVERY_MS).unref();
};
