import { preload } from 'react-dom';
import type { Middleware } from 'swr';

/** Requests started with a page: its own content, not every small count. */
const MOST = 8;
/** Small extras around the page, which can wait for the app. */
const CAN_WAIT =
  /^\/api\/v1\/(status|request\/count|issue\/count|list\/markers|list\/suggestions|backfill\/status|user\/\d+\/(pushSubscription|settings\/notifications))/;

/** The address a hook asks for: swr passes a list's as a function. */
const addressOf = (key: unknown): string | undefined => {
  try {
    const value = typeof key === 'function' ? key(0, null) : key;
    return typeof value === 'string' && value.startsWith('/api/v1/')
      ? value
      : undefined;
  } catch {
    // Depends on an answer that isn't here yet.
    return undefined;
  }
};

/**
 * For the server's render of a page: what its hooks will ask for goes into
 * the page as preloads, so the browser starts on it at once rather than after
 * the app has loaded. One for each render.
 */
export const startEarly = (): Middleware => {
  const started = new Set<string>();
  return (useSWRNext) => (key, fetcher, config) => {
    const url = addressOf(key);
    if (
      url &&
      started.size < MOST &&
      !started.has(url) &&
      !CAN_WAIT.test(url) &&
      config.fallback?.[url] === undefined &&
      config.fallbackData === undefined
    ) {
      started.add(url);
      preload(url, { as: 'fetch', crossOrigin: 'anonymous' });
    }
    return useSWRNext(key, fetcher, config);
  };
};
