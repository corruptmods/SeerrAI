/**
 * Reads a list's first pages at the same time. swr asks for them in turn, each
 * after the one before has arrived; the later ones are started with the first
 * and handed over when swr gets to them.
 */
export const readAhead = <Page>(
  read: (url: string) => Promise<Page>,
  /** The later pages wanted with a first page's address. */
  laterOf: (url: string) => string[]
): ((url: string) => Promise<Page>) => {
  const started = new Map<string, Promise<Page>>();
  return (url) => {
    const early = started.get(url);
    if (early) {
      started.delete(url);
      return early;
    }
    const later = laterOf(url);
    if (later.length) {
      // Any left from another list were never asked for.
      started.clear();
    }
    for (const next of later) {
      const reading = read(next);
      // Whoever asks for it hears of a failure; nobody may.
      reading.catch(() => undefined);
      started.set(next, reading);
    }
    return read(url);
  };
};
