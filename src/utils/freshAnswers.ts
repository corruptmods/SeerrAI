/*
 * Keeps out-of-date pages from being shown. swr shows what it kept of a page
 * and swaps in the new answer when it arrives; what was read a while ago is
 * let go of as a page opens, so the page waits for the answer instead.
 */

/** Shown again as it is within this time, e.g. going back from a title. */
export const FRESH_MS = 60_000;

/** What changes on the server: titles, requests, and lists of them. */
const CHANGES =
  /^\/api\/v1\/(collection|discover|media|movie|music|person|request|search|tv)(\/|\?|$)/;
/** Shown on every page, so never let go of. */
const ALWAYS_SHOWN = /^\/api\/v1\/request\/count/;
/** Lists loaded page by page are kept under their first page's address. */
const PAGED = '$inf$';

const readAt = new Map<string, number>();

/** Notes that an address was just read. */
export const noteRead = (url: string, now = Date.now()): void => {
  if (CHANGES.test(url)) {
    readAt.set(url, now);
  }
};

interface AnswerCache {
  keys: () => IterableIterator<string>;
  delete: (key: string) => void;
}

/** Lets go of what was read too long ago to be shown again. */
export const dropOldAnswers = (cache: AnswerCache, now = Date.now()): void => {
  for (const key of [...cache.keys()]) {
    const url = key.startsWith(PAGED) ? key.slice(PAGED.length) : key;
    if (!CHANGES.test(url) || ALWAYS_SHOWN.test(url)) {
      continue;
    }
    if (now - (readAt.get(url) ?? 0) > FRESH_MS) {
      cache.delete(key);
    }
  }
  for (const [url, at] of readAt) {
    if (now - at > FRESH_MS) {
      readAt.delete(url);
    }
  }
};
