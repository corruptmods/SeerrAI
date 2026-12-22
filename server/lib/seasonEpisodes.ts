import { MediaStatus } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Episode from '@server/entity/Episode';
import type Media from '@server/entity/Media';
import { In } from 'typeorm';

/**
 * How many of each season's episodes are in the library, by season number:
 * what a series page shows on its closed seasons. A season that is all there
 * counts whole, whatever its episode rows say. One that is partly there with
 * no episode marked yet (Sonarr hasn't been read, or doesn't list the files)
 * is left out: how many isn't known.
 */
export const episodesHere = async (
  media: Media | undefined,
  seasons: { seasonNumber: number; episodeCount: number }[]
): Promise<Map<number, number>> => {
  const here = new Map<number, number>();
  const held = media?.seasons ?? [];
  if (!media || media.outsideLibraries || !held.length) {
    return here;
  }

  const rows = await getRepository(Episode).find({
    where: {
      season: { id: In(held.map((season) => season.id)) },
      status: MediaStatus.AVAILABLE,
    },
    relations: { season: true },
    select: { id: true, season: { id: true } },
  });
  const marked = new Map<number, number>();
  for (const row of rows) {
    const { id } = await row.season;
    marked.set(id, (marked.get(id) ?? 0) + 1);
  }

  for (const { seasonNumber, episodeCount } of seasons) {
    const season = held.find((s) => s.seasonNumber === seasonNumber);
    const count = season ? (marked.get(season.id) ?? 0) : 0;
    if (season?.status === MediaStatus.AVAILABLE) {
      here.set(seasonNumber, episodeCount);
    } else if (count || season?.status !== MediaStatus.PARTIALLY_AVAILABLE) {
      // Sonarr can number more episodes than the season lists.
      here.set(seasonNumber, Math.min(count, episodeCount));
    }
  }
  return here;
};
