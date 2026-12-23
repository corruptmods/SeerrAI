import { getHostAndPort } from '@app/utils/urlHelper';
import axios from 'axios';
import type { NextPageContext } from 'next';

/**
 * A title page's details for its server render, so a direct visit arrives
 * drawn. None in the browser: tapping through opens the page at once and it
 * fetches them itself, rather than the tap waiting on the server. None either
 * when _app has already answered (a redirect to sign in).
 *
 * Failures throw, so a missing title is the server's error page as before.
 */
export const serverDetails = async <T>(
  ctx: NextPageContext,
  path: string
): Promise<T | undefined> => {
  if (!ctx.req || !ctx.res || ctx.res.headersSent) {
    return undefined;
  }
  const response = await axios.get<T>(
    `http://${getHostAndPort()}/api/v1/${path}`,
    {
      headers: ctx.req.headers.cookie
        ? { cookie: ctx.req.headers.cookie }
        : undefined,
    }
  );
  return response.data;
};

/** How long a page waits for what it can do without. */
const EXTRA_WAIT_MS = 300;

/**
 * An answer worth sending with a page so nothing on it appears late, but not
 * worth holding the page back for: none if it isn't ready almost at once.
 */
export const serverExtra = async <T>(
  ctx: Pick<NextPageContext, 'req' | 'res'>,
  url: string
): Promise<T | undefined> => {
  if (!ctx.req?.headers.cookie || !ctx.res || ctx.res.headersSent) {
    return undefined;
  }
  try {
    const response = await axios.get<T>(`http://${getHostAndPort()}${url}`, {
      headers: { cookie: ctx.req.headers.cookie },
      timeout: EXTRA_WAIT_MS,
    });
    return response.data;
  } catch {
    return undefined;
  }
};

/**
 * Several of those by address, for swr's `fallback`: drawn at once, nothing
 * moves.
 */
export const serverAnswers = async (
  ctx: Pick<NextPageContext, 'req' | 'res'>,
  urls: string[],
  /** The first page of a list that loads page by page. */
  listUrl?: string
): Promise<Record<string, unknown>> => {
  const [first, ...answers] = await Promise.all([
    listUrl && serverExtra(ctx, listUrl),
    ...urls.map(async (url) => [url, await serverExtra(ctx, url)] as const),
  ]);
  return Object.fromEntries([
    ...answers.filter(([, answer]) => answer !== undefined),
    ...(first ? [[`$inf$${listUrl}`, [first]]] : []),
  ]);
};

/** One path segment from the page's query. */
export const segment = (value: string | string[] | undefined): string =>
  encodeURIComponent(String(value));
