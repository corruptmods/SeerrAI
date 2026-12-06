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
 * (or a growing one), never sooner, and never for more than a minute in all.
 * When archive.org stays busy or out of reach, it is left alone for a while
 * (every request fails at once) so a scan doesn't stall on it. Nothing
 * personal is sent: the user agent names Seerr AI only, and no cookies or
 * keys.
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
/** Retries of one request after a network error or a timeout. */
const NETWORK_RETRIES = 2;
/** Longest single wait honoured from Retry-After. */
const MAX_WAIT_MS = 60_000;
/** Longest one request waits in all, over its retries. */
const MAX_TOTAL_WAIT_MS = 60_000;
/** How long archive.org is left alone after it stays busy. */
const REST_MS = 30 * 60_000;
/**
 * Requests given up on (5xx or out of reach) within this while, for
 * different things, before archive.org as a whole is left alone; one
 * item's trouble is that item's.
 */
const TROUBLE_WINDOW_MS = 10 * 60_000;
const TROUBLED_PATHS = 3;
const TIMEOUT_MS = 30_000;
const MB = 1024 * 1024;
/** Largest answers read: a search, an item's metadata, a torrent. */
const MAX_SEARCH_BYTES = 5 * MB;
const MAX_METADATA_BYTES = 20 * MB;
/** A torrent larger than this is not a real item torrent. */
const MAX_TORRENT_BYTES = 20 * MB;
/** Cached answers kept at most, by count and by (JSON) size. */
const CACHE_ENTRIES = 200;
const CACHE_BYTES = 16 * MB;
/** Network errors worth trying again. */
const NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNABORTED',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  'EAI_AGAIN',
  'EPIPE',
  'ERR_NETWORK',
]);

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
  /** "tt0012345" or an IMDb link, on some items. */
  imdb?: string | string[];
  /** How often the item was downloaded. */
  downloads?: number | string;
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
  'imdb',
  'downloads',
] as const;

/** archive.org could not be asked now, and why. */
export class ArchiveUnavailable extends Error {
  constructor(
    message: string,
    /** While archive.org is left alone: until when. */
    public readonly until?: Date
  ) {
    super(message);
    this.name = 'ArchiveUnavailable';
  }
}

/** Options of a request. */
export interface ArchiveAsk {
  /**
   * Sent even while archive.org is left alone (a download an admin
   * approved), though still after any wait it asked for.
   */
  duringRest?: boolean;
}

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
  /** How long archive.org is left alone after giving up on a request. */
  restMs?: number;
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
  private restMs: number;
  /** Busy or out of reach: every request fails at once before this. */
  private restUntil = 0;
  private restReason = '';
  /** Recent requests given up on, by path. */
  private troubles: { path: string; at: number }[] = [];
  /** Oldest first, for dropping the least recently used. */
  private cache = new Map<
    string,
    { until: number; value: unknown; bytes: number }
  >();
  private cacheBytes = 0;
  private pending = new Map<string, Promise<unknown>>();

  constructor(options: ArchiveOrgOptions = {}) {
    this.baseUrl = (options.baseUrl ?? BASE_URL).replace(/\/+$/, '');
    this.wait = options.wait ?? sleep;
    this.spacingMs = options.spacingMs ?? SPACING_MS;
    this.restMs = options.restMs ?? REST_MS;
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

  /** Until when archive.org is left alone, if it is now. */
  public restingUntil(): Date | null {
    return this.restUntil > Date.now() ? new Date(this.restUntil) : null;
  }

  /** Searches items; `query` is Advanced Search's Lucene-like syntax. */
  public async search(query: string, rows = 50): Promise<ArchiveDoc[]> {
    const params = new URLSearchParams({ q: query });
    SEARCH_FIELDS.forEach((field, i) => params.set(`fl[${i}]`, field));
    params.set('rows', String(rows));
    params.set('page', '1');
    params.set('output', 'json');
    // An answer with an error is never cached.
    const data = await this.cached(`search:${params}`, async () => {
      const answer = await this.send<{
        response?: { docs?: ArchiveDoc[] };
        error?: string;
      }>(`/advancedsearch.php?${params}`, 'json', MAX_SEARCH_BYTES);
      if (answer?.error) throw new ArchiveUnavailable(String(answer.error));
      return answer;
    });
    return (data?.response?.docs ?? []).filter(
      (doc) => typeof doc.identifier === 'string' && !!doc.identifier
    );
  }

  /** An item's metadata and files; empty for an unknown item. */
  public metadata(identifier: string): Promise<ArchiveItem> {
    return this.cached(`metadata:${identifier}`, () =>
      this.send<ArchiveItem>(
        `/metadata/${encodeURIComponent(identifier)}`,
        'json',
        MAX_METADATA_BYTES
      )
    );
  }

  /** The item's torrent file. */
  public async torrent(
    identifier: string,
    ask: ArchiveAsk = {}
  ): Promise<Buffer> {
    const id = encodeURIComponent(identifier);
    const data = await this.send<ArrayBuffer>(
      `/download/${id}/${id}_archive.torrent`,
      'arraybuffer',
      MAX_TORRENT_BYTES,
      ask
    );
    const buffer = Buffer.from(data);
    if (buffer.length > MAX_TORRENT_BYTES) {
      throw new Error('archive.org sent something too large to be a torrent');
    }
    return buffer;
  }

  /** For tests: forgets cached answers and any rest. */
  public forget(): void {
    this.cache.clear();
    this.cacheBytes = 0;
    this.restUntil = 0;
  }

  /** Cached answers held now: how many, and their size in all. */
  public cacheUse(): { entries: number; bytes: number } {
    return { entries: this.cache.size, bytes: this.cacheBytes };
  }

  private drop(key: string): void {
    const held = this.cache.get(key);
    if (!held) return;
    this.cacheBytes -= held.bytes;
    this.cache.delete(key);
  }

  private keep(key: string, value: unknown): void {
    this.drop(key);
    const bytes = JSON.stringify(value ?? null).length;
    if (bytes > CACHE_BYTES) return;
    this.cache.set(key, { until: Date.now() + CACHE_MS, value, bytes });
    this.cacheBytes += bytes;
    // Least recently used first.
    for (const oldest of this.cache.keys()) {
      if (this.cache.size <= CACHE_ENTRIES && this.cacheBytes <= CACHE_BYTES) {
        break;
      }
      this.drop(oldest);
    }
  }

  private async cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && hit.until > Date.now()) {
      // Used again: now the most recent.
      this.cache.delete(key);
      this.cache.set(key, hit);
      return structuredClone(hit.value as T);
    }
    if (hit) this.drop(key);
    const shared = this.pending.get(key);
    if (shared) return structuredClone((await shared) as T);
    const loading = load();
    this.pending.set(key, loading);
    try {
      const value = await loading;
      this.keep(key, value);
      return structuredClone(value);
    } finally {
      this.pending.delete(key);
    }
  }

  /** A turn to send: at most `AT_ONCE` at a time, handed on in order. */
  private slot(): Promise<() => void> {
    const release = () => {
      let released = false;
      return () => {
        if (released) return;
        released = true;
        // Handed straight to the next in line, so no newcomer slips in.
        const next = this.queue.shift();
        if (next) next();
        else this.running -= 1;
      };
    };
    if (this.running < AT_ONCE) {
      this.running += 1;
      return Promise.resolve(release());
    }
    return new Promise((resolve) => this.queue.push(() => resolve(release())));
  }

  /** Gives up for now: archive.org is left alone for a while. */
  private rest(reason: string): ArchiveUnavailable {
    this.restUntil = Date.now() + this.restMs;
    this.restReason = reason;
    this.troubles = [];
    const until = new Date(this.restUntil);
    logger.warn(`archive.org left alone until ${until.toISOString()}`, {
      label: LABEL,
      reason,
    });
    return new ArchiveUnavailable(reason, until);
  }

  /**
   * A request given up on: archive.org is left alone after a 429, or after
   * trouble with several different requests lately; otherwise only this
   * request failed.
   */
  private gaveUp(path: string, reason: string, slowDown: boolean) {
    const now = Date.now();
    this.troubles = this.troubles.filter(
      (t) => t.at > now - TROUBLE_WINDOW_MS && t.path !== path
    );
    this.troubles.push({ path, at: now });
    if (slowDown || this.troubles.length >= TROUBLED_PATHS) {
      return this.rest(reason);
    }
    return new ArchiveUnavailable(reason);
  }

  private async send<T>(
    path: string,
    responseType: 'json' | 'arraybuffer',
    maxBytes: number,
    ask: ArchiveAsk = {}
  ): Promise<T> {
    let waited = 0;
    let networkTries = 0;
    for (let attempt = 0; ; attempt++) {
      if (this.restUntil > Date.now() && !ask.duringRest) {
        const until = new Date(this.restUntil);
        throw new ArchiveUnavailable(
          `${this.restReason || 'archive.org is busy'}; resting until ${until.toISOString()}`,
          until
        );
      }
      const release = await this.slot();
      try {
        const now = Date.now();
        const start = Math.max(this.holdUntil, this.lastStart + this.spacingMs);
        this.lastStart = Math.max(now, start);
        if (start > now) await this.wait(start - now);
        const response = await this.axios.get<T>(path, {
          responseType,
          maxContentLength: maxBytes,
          maxBodyLength: maxBytes,
        });
        this.troubles = [];
        return response.data;
      } catch (e) {
        const status = isAxiosError(e) ? (e.response?.status ?? 0) : 0;
        const code = isAxiosError(e) ? (e.code ?? '') : '';
        const unreached = !status && NETWORK_CODES.has(code);
        const busy = status === 429 || status >= 500;
        if (!busy && !unreached) throw e;
        if (unreached) networkTries += 1;
        const asked = isAxiosError(e)
          ? retryAfter(e.response?.headers?.['retry-after'])
          : undefined;
        const wait = Math.min(MAX_WAIT_MS, asked ?? 2_000 * 2 ** attempt);
        const spent =
          (busy && attempt >= RETRIES) ||
          (unreached && networkTries > NETWORK_RETRIES) ||
          waited + wait > MAX_TOTAL_WAIT_MS;
        if (spent) {
          logger.warn('archive.org is busy or out of reach; gave up', {
            label: LABEL,
            path: path.split('?')[0],
            status,
            code,
          });
          throw this.gaveUp(
            path.split('?')[0],
            unreached
              ? `archive.org could not be reached (${code})`
              : status === 429
                ? 'archive.org asked to slow down'
                : `archive.org answered ${status}`,
            status === 429
          );
        }
        waited += wait;
        // Everything waits, not just this request.
        this.holdUntil = Math.max(this.holdUntil, Date.now() + wait);
        logger.info('archive.org asked to wait; retrying later', {
          label: LABEL,
          path: path.split('?')[0],
          status,
          code,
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
