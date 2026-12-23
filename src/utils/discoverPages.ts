/**
 * Initial pages: enough to fill a tall screen. Those this screen shows come
 * together (pagesOnScreen); the rest, below it, are requested after them.
 */
export const START_PAGES = 3;

const PER_PAGE = 20;
/** The poster grid's (globals.css): narrowest column, and the gap. */
const COLUMN = 150;
const GAP = 16;
/** Beside and above the grid: the menu on wide screens, header and filters. */
const MENU = 256;
const ABOVE = 200;

/**
 * Pages whose posters are on this screen when a list opens. Requested one
 * after another, a wide screen's last rows would fill in while someone looks.
 */
export const pagesOnScreen = (
  { width, height }: { width: number; height: number },
  /** Titles are being left out here, so a page holds fewer. */
  hiding = false
): number => {
  const room = width - (width >= 1024 ? MENU : 0) - 2 * GAP;
  const columns = Math.max(1, Math.floor((room + GAP) / (COLUMN + GAP)));
  const poster = ((room + GAP) / columns - GAP) * 1.5;
  const rows = Math.max(1, Math.ceil((height - ABOVE) / (poster + GAP)));
  const pages = Math.ceil((columns * rows) / PER_PAGE) + (hiding ? 1 : 0);
  return Math.min(START_PAGES, pages);
};

interface Page {
  totalPages: number;
  totalResults: number;
}

/** A list's state from its pages: still loading initial pages, empty, or at the end. */
export const listProgress = ({
  pages,
  loadingFirst,
  size,
  titlesShown,
  shortPages,
}: {
  /** Pages so far; undefined before the first. */
  pages: Page[] | undefined;
  /** The first page is still loading. */
  loadingFirst: boolean;
  /** Pages requested. */
  size: number;
  /** Titles left after local hiding. */
  titlesShown: number;
  /** Pages may hold fewer than 20 without being last, so only the page count marks the end. */
  shortPages: boolean;
}): { starting: boolean; isEmpty: boolean; isReachingEnd: boolean } => {
  const lastPage = pages?.[pages.length - 1];
  if (!pages || !lastPage) {
    // No pages: still loading, or the first page failed (nothing more).
    const isEmpty = !loadingFirst && titlesShown === 0 && !shortPages;
    return { starting: false, isEmpty, isReachingEnd: isEmpty };
  }
  const onLastPage = pages.length >= lastPage.totalPages;
  const starting = pages.length < Math.min(START_PAGES, lastPage.totalPages);
  const isEmpty = !starting && titlesShown === 0 && (!shortPages || onLastPage);

  const isReachingEnd = shortPages
    ? isEmpty || onLastPage
    : isEmpty ||
      // Stop at the server's last page: a page can hold more than 20 (search
      // adds collections), so the counts below could wait on a page never
      // requested. A short page isn't the end: TMDB sends some mid-list.
      onLastPage ||
      lastPage.totalResults <= size * 20 ||
      lastPage.totalResults < 41;

  return { starting, isEmpty, isReachingEnd };
};

/**
 * Whether a list returned to has loaded what it had: `wanted` pages, or all
 * there are of the pages requested. `isReachingEnd` alone counts pages
 * requested but not yet here.
 */
export const returnedPagesReady = ({
  pages,
  size,
  wanted = 0,
  isReachingEnd,
}: {
  pages: Page[] | undefined;
  /** Pages requested. */
  size: number;
  wanted?: number;
  isReachingEnd: boolean;
}): boolean => {
  const loaded = pages?.length ?? 0;
  const available = pages?.[loaded - 1]?.totalPages ?? 0;
  return (
    loaded >= wanted || (isReachingEnd && loaded >= Math.min(size, available))
  );
};
