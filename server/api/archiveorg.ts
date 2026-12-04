import logger from '@server/logger';
import { getAppVersion } from '@server/utils/appVersion';
import { proxyRequestInterceptor } from '@server/utils/customProxyAgent';
import type { AxiosInstance } from 'axios';
import axios, { isAxiosError } from 'axios';

/*
 * The Internet Archive (archive.org), as Backfill's fallback source:
 *
 * - Advanced Search (`/advancedsearch.php`, with `q`, `fl[]`, `rows`, `page`
 *   and `output=json`) finds items; the answer is `response.docs`.
 * - The Metadata API (`/metadata/{identifier}`) gives an item's `metadata`,
 *   its `files` (name, source, format, size, length, height, width, private)
 *   and `is_dark` for an item taken down.
 * - Every downloadable item has a torrent at
 *   `/download/{identifier}/{identifier}_archive.torrent`, listed among its
 *   files with the format "Archive BitTorrent". It carries archive.org's
 *   own servers as web seeds, so it downloads even with nobody seeding.
 *
 * Requests are kept polite: two at a time, spaced, answers cached for a
 * while, and a 429 or 5xx is retried after the wait archive.org asks for
 * (or a growing one), never sooner. Nothing personal is sent: the user agent
 * names Seerr AI only, and no cookies or keys.
 */

const BASE_URL = 'https://archive.org';
const LABEL = 'Backfill';

/** Requests at once. */
const AT_ONCE = 2;
/** Least time between the starts of two requests. */
const SPACING_MS = 1_000;
/** How long search and item answers are reused. */
const CACHE_MS = 30 * 60_000;
/** Retries of one request after a 429 or 5xx. */
const RETRIES = 3;
/** Longest wait honoured from Retry-After. */
const MAX_WAIT_MS = 120_000;
const TIMEOUT_MS = 30_000;
/** A torrent larger than this is not a real item torrent. */
const MAX_TORRENT_BYTES = 20 * 1024 * 1024;

/** One search result, with the fields asked for in `SEARCH_FIELDS`. */
export interface ArchiveDoc {
  identifier: string;
  title?: string;
  /** Often absent; `date` then gives the year. */
  year?: string | number;
  date?: string;
  mediatype?: string;
  creator?: string | string[];
  collection?: string | string[];
  licenseurl?: string;
  /** Some items carry "urn:imdb:tt…" (or other) ids. */
  'external-identifier'?: string | string[];
}

/** A file of an item, as the Metadata API lists it. */
export interface ArchiveFile {
  name: string;
  /** "original", "derivative" or "metadata". */
  source?: string;
  format?: string;
  size?: string | number;
  /** Seconds ("5423.07"), or now and then "mm:ss" / "hh:mm:ss". */
  length?: string | number;
  height?: string | number;
  width?: string | number;
  bitrate?: string | number;
  title?: string;
  track?: string | number;
  /** "true" for a file that is not public. */
  private?: string | boolean;
  /** The original a derivative was made from. */
  original?: string;
}

export interface ArchiveItem {
  metadata?: Record<string, unknown> & {
    identifier?: string;
    title?: string | string[];
    collection?: string | string[];
    licenseurl?: string | string[];
    rights?: string | string[];
  };
  files?: ArchiveFile[];
  is_dark?: boolean;
}

/** Fields asked of a search. */
export const SEARCH_FIELDS = [
  'identifier',
  'title',
  'year',
  'date',
  'mediatype',
  'creator',
  'collection',
  'licenseurl',
  'external-identifier',
] as const;

/** archive.org could not be asked now, and why. */
export class ArchiveUnavailable extends Error {}

const sleep = (ms: number): Promise<void> =>
  new Promise<void>((r) => setTimeout(r, ms));

/** Wait asked for by a Retry-After header, in ms. */
const retryAfter = (value: unknown, now = Date.now()): number | undefined => {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(String(value));
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
};

export const userAgent = (): string => `SeerrAI/${getAppVersion()}`;

export interface ArchiveOrgOptions {
  baseUrl?: string;
  /** For tests: waits without the clock. */
  wait?: (ms: number) => Promise<void>;
  spacingMs?: number;
}

export class ArchiveOrgAPI {
  public readonly baseUrl: string;
  private axios: AxiosInstance;
  private wait: (ms: number) => Promise<void>;
  private spacingMs: number;
  private running = 0;
  private queue: (() => void)[] = [];
  private lastStart = 0;
  /** Asked to slow down: nothing is sent before this. */
  private holdUntil = 0;
  private cache = new Map<string, { until: number; value: unknown }>();
  private pending = new Map<string, Promise<unknown>>();

  constructor(options: ArchiveOrgOptions = {}) {
    this.baseUrl = (options.baseUrl ?? BASE_URL).replace(/\/+$/, '');
    this.wait = options.wait ?? sleep;
    this.spacingMs = options.spacingMs ?? SPACING_MS;
    this.axios = axios.create({
      baseURL: this.baseUrl,
      timeout: TIMEOUT_MS,
      // Only these headers: nothing about the server or its users.
      headers: { 'User-Agent': userAgent(), Accept: 'application/json' },
      withCredentials: false,
    });
    this.axios.interceptors.request.use(proxyRequestInterceptor);
  }

  /** The item's page, for people. */
  public itemUrl(identifier: string): string {
    return `${this.baseUrl}/details/${encodeURIComponent(identifier)}`;
  }

  /** The item's torrent. */
  public torrentUrl(identifier: string): string {
    const id = encodeURIComponent(identifier);
    return `${this.baseUrl}/download/${id}/${id}_archive.torrent`;
  }

  /** Searches items; `query` is Advanced Search's Lucene-like syntax. */
  public async search(query: string, rows = 25): Promise<ArchiveDoc[]> {
    const params = new URLSearchParams({ q: query });
    SEARCH_FIELDS.forEach((field, i) => params.set(`fl[${i}]`, field));
    params.set('rows', String(rows));
    params.set('page', '1');
    params.set('output', 'json');
    const data = await this.cached(`search:${params}`, () =>
      this.send<{ response?: { docs?: ArchiveDoc[] }; error?: string }>(
        `/advancedsearch.php?${params}`,
        'json'
      )
    );
    if (data.error) throw new ArchiveUnavailable(String(data.error));
    return (data.response?.docs ?? []).filter(
      (doc) => typeof doc.identifier === 'string' && !!doc.identifier
    );
  }

  /** An item's metadata and files; empty for an unknown item. */
  public metadata(identifier: string): Promise<ArchiveItem> {
    return this.cached(`metadata:${identifier}`, () =>
      this.send<ArchiveItem>(
        `/metadata/${encodeURIComponent(identifier)}`,
        'json'
      )
    );
  }

  /** The item's torrent file. */
  public async torrent(identifier: string): Promise<Buffer> {
    const id = encodeURIComponent(identifier);
    const data = await this.send<ArrayBuffer>(
      `/download/${id}/${id}_archive.torrent`,
      'arraybuffer'
    );
    const buffer = Buffer.from(data);
    if (buffer.length > MAX_TORRENT_BYTES) {
      throw new Error('archive.org sent something too large to be a torrent');
    }
    return buffer;
  }

  /** Forgets cached answers (tests, or a manual search again). */
  public forget(): void {
    this.cache.clear();
  }

  private async cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && hit.until > Date.now()) return structuredClone(hit.value as T);
    const shared = this.pending.get(key);
    if (shared) return structuredClone((await shared) as T);
    const loading = load();
    this.pending.set(key, loading);
    try {
      const value = await loading;
      this.cache.set(key, { until: Date.now() + CACHE_MS, value });
      if (this.cache.size > 500) {
        const now = Date.now();
        for (const [k, v] of this.cache)
          if (v.until <= now) this.cache.delete(k);
      }
      return structuredClone(value);
    } finally {
      this.pending.delete(key);
    }
  }

  private async slot(): Promise<() => void> {
    if (this.running >= AT_ONCE) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.running += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.running -= 1;
      this.queue.shift()?.();
    };
  }

  private async send<T>(
    path: string,
    responseType: 'json' | 'arraybuffer'
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const release = await this.slot();
      try {
        const now = Date.now();
        const start = Math.max(this.holdUntil, this.lastStart + this.spacingMs);
        this.lastStart = Math.max(now, start);
        if (start > now) await this.wait(start - now);
        const response = await this.axios.get<T>(path, { responseType });
        return response.data;
      } catch (e) {
        const status = isAxiosError(e) ? (e.response?.status ?? 0) : 0;
        const busy = status === 429 || status >= 500;
        if (!busy || attempt >= RETRIES) {
          if (busy) {
            logger.warn('archive.org is busy; gave up on a request', {
              label: LABEL,
              path: path.split('?')[0],
              status,
            });
            throw new ArchiveUnavailable(
              status === 429
                ? 'archive.org asked to slow down; try again later'
                : `archive.org answered ${status}; try again later`
            );
          }
          throw e;
        }
        const asked = isAxiosError(e)
          ? retryAfter(e.response?.headers?.['retry-after'])
          : undefined;
        const wait = Math.min(MAX_WAIT_MS, asked ?? 2_000 * 2 ** attempt);
        // Everything waits, not just this request.
        this.holdUntil = Math.max(this.holdUntil, Date.now() + wait);
        logger.info('archive.org asked to wait; retrying later', {
          label: LABEL,
          path: path.split('?')[0],
          status,
          waitMs: wait,
        });
      } finally {
        release();
      }
    }
  }
}

let shared: ArchiveOrgAPI | undefined;

/** The one client every search shares, so its limits hold across them. */
export const archiveOrg = (): ArchiveOrgAPI => {
  shared ??= new ArchiveOrgAPI();
  return shared;
};

/** For tests: replaces the shared client. */
export const useArchiveOrg = (api: ArchiveOrgAPI | undefined): void => {
  shared = api;
};

export default ArchiveOrgAPI;
