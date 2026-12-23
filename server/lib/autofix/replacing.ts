/** How long after a replacement its old files may still look like the ones on disk. */
const LINGER_MS = 2 * 60_000;

/** Seasons Auto-fix is replacing, with when that stops counting. */
const seasons = new Map<string, number>();

const keyOf = (seriesId: number, seasonNumber: number) =>
  `${seriesId}:${seasonNumber}`;

/**
 * Marks a season as being replaced while `work` runs and shortly after: its
 * new releases are grabbed before the old files go, and may rank below them
 * on purpose, so Download Check must not turn them down as no upgrade.
 */
export const whileReplacing = async <T>(
  seriesId: number,
  seasonNumber: number,
  work: () => Promise<T>
): Promise<T> => {
  const key = keyOf(seriesId, seasonNumber);
  seasons.set(key, Infinity);
  try {
    return await work();
  } finally {
    seasons.set(key, Date.now() + LINGER_MS);
  }
};

export const isBeingReplaced = (
  seriesId: number,
  seasonNumber: number
): boolean => (seasons.get(keyOf(seriesId, seasonNumber)) ?? 0) > Date.now();
