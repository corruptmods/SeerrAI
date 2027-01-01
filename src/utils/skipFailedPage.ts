interface ListPage {
  page: number;
  totalPages: number;
  totalResults: number;
  results: unknown[];
}

const statusOf = (e: unknown): number =>
  (e as { response?: { status?: number } })?.response?.status ?? 500;

/**
 * Reads a list's pages so that one the server keeps failing on (TMDB has such
 * pages) doesn't end the list: it is tried once more, then passed over as an
 * empty page. Two in a row, the first page, or an answer that isn't a server
 * error still count as the list failing.
 */
export const skipFailedPage = <Page extends ListPage>(
  read: (url: string) => Promise<Page>,
  again: (url: string) => Promise<Page>,
  pageOf: (url: string) => number | undefined
): ((url: string) => Promise<Page>) => {
  let last: { totalPages: number; totalResults: number } | undefined;
  let skipped: number | undefined;

  const done = (page: Page): Page => {
    last = { totalPages: page.totalPages, totalResults: page.totalResults };
    return page;
  };

  return async (url) => {
    try {
      return done(await read(url));
    } catch (e) {
      const page = pageOf(url);
      if (!last || !page || page < 2 || statusOf(e) < 500) {
        throw e;
      }
      try {
        return done(await again(url));
      } catch {
        if (skipped === page - 1) {
          throw e;
        }
        skipped = page;
        return { page, ...last, results: [] } as unknown as Page;
      }
    }
  };
};
