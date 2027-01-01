import type { ImageFormat, ImageWidth } from '@server/constants/images';
import {
  DEFAULT_IMAGE_CACHE_MAX_MB,
  MIN_IMAGE_CACHE_MAX_MB,
} from '@server/constants/images';
import type { MusicImageSource } from '@server/lib/music/imageSources';
import {
  MUSIC_IMAGE_KEPT_S,
  MUSIC_IMAGE_MISSING_MS,
  MUSIC_IMAGE_ORIGINS,
  MUSIC_IMAGE_REDIRECT_HOSTS,
} from '@server/lib/music/imageSources';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { proxyRequestInterceptor } from '@server/utils/customProxyAgent';
import { publicRedirectGuard } from '@server/utils/publicHost';
import { userAgentRequestInterceptor } from '@server/utils/userAgent';
import axios, { type AxiosInstance, type AxiosRequestConfig } from 'axios';
import rateLimit, { type rateLimitOptions } from 'axios-rate-limit';
import { createHash } from 'crypto';
import { promises } from 'fs';
import mime from 'mime';
import path, { join } from 'path';
import type sharpType from 'sharp';

type ImageResponse = {
  meta: {
    revalidateAfter: number;
    curRevalidate: number;
    isStale: boolean;
    etag: string;
    extension: string | null;
    /** Media type to serve: image/jpeg, image/svg+xml... */
    contentType: string;
    cacheKey: string;
    cacheMiss: boolean;
    /** When fetched or last confirmed unchanged upstream (ms). */
    storedAt: number;
    /** File name within the cache entry's directory. */
    fileName: string;
  };
  imageBuffer: Buffer;
};

/** A smaller or better-compressed copy of an image (see getVariant). */
export type ImageVariant = { format: ImageFormat; width?: ImageWidth };

/**
 * getVariant's result: the converted image, or why to send the original.
 * 'pending' is temporary; 'unavailable' is not (unconvertible image, or no
 * converter here).
 */
export type VariantResult =
  | { status: 'ready'; image: ImageResponse }
  | { status: 'pending' | 'unavailable' };

/** Upstream fetch timeout; otherwise a hung fetch blocks the poster forever. */
const UPSTREAM_TIMEOUT_MS = 15000;

/** Cache lifetime when the upstream doesn't give one. */
const DEFAULT_MAX_AGE_S = 86400;

/**
 * How long an upstream-missing image isn't re-requested, unless overridden (see
 * missingForMs).
 */
const MISSING_FOR_MS = 10 * 60 * 1000;
const MISSING_LIMIT = 5000;

/**
 * A cached file's mtime is when it was last served, so the size limit evicts
 * least recently used first. Touched at most this often per file, to avoid a
 * disk write per serve.
 */
const TOUCH_EVERY_MS = 6 * 60 * 60 * 1000;
const TOUCH_LIMIT = 50000;

/** How long an expired, unserved image is kept before cleanup. */
const EXPIRED_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

/** Over the limit, trim the cache to this share of it. */
const TRIM_TO = 0.9;

/** Concurrent conversions; each uses a core. */
const CONVERSIONS_AT_ONCE = 2;
/**
 * Beyond this many waiting, conversions aren't queued; the original is sent.
 */
const CONVERSIONS_QUEUED_LIMIT = 100;
/**
 * Warming converts only below this queue length, so requested posters never
 * wait behind speculative ones.
 */
const WARM_CONVERSIONS_QUEUED_LIMIT = 10;
/**
 * Original bytes held by queued conversions at most; beyond it the original
 * is sent.
 */
const CONVERSIONS_QUEUED_BYTES = 256 * 1024 * 1024;
/**
 * Largest image decoded for conversion, in pixels; a bigger one is sent as
 * it is. Far above any poster, backdrop or cover.
 */
const CONVERT_MAX_PIXELS = 50_000_000;
/** A conversion running longer is stopped and the original sent. */
const CONVERT_TIMEOUT_S = 20;
/** How long a failed conversion isn't tried again. */
const CONVERT_FAILED_FOR_MS = 10 * 60 * 1000;
const CONVERT_FAILED_LIMIT = 2000;

/**
 * How long a poster known to be here isn't checked again when warmed. Short,
 * so one deleted outside Seerr is soon fetched again.
 */
const READY_FOR_MS = 10 * 60 * 1000;
const READY_LIMIT = 20000;

/**
 * How long a request waits for conversion. After that the original is sent
 * (uncached) and the conversion finishes for next time.
 */
const CONVERSION_WAIT_MS = 3000;

/**
 * Encoder settings. AVIF effort 2 is about 7x faster than sharp's default
 * (4) for a few percent in size. On backdrops and posters, AVIF is 1/5 to 1/4
 * of the JPEG's size, WebP 1/3 to 1/2.
 */
const AVIF_OPTIONS = { quality: 50, effort: 2 };
const WEBP_OPTIONS = { quality: 80, effort: 4 };

/** The image cache's size limit in bytes, from settings. */
const sizeLimitBytes = () => {
  const mb = Number(getSettings().main.imageCacheMaxMb);
  return (
    Math.max(
      MIN_IMAGE_CACHE_MAX_MB,
      Number.isFinite(mb) && mb > 0 ? mb : DEFAULT_IMAGE_CACHE_MAX_MB
    ) *
    1024 *
    1024
  );
};

type Sharp = typeof sharpType;
let sharpModule: Promise<Sharp | null> | undefined;

/**
 * sharp, loaded on first use. Null when it can't load (no native build):
 * images are then served unconverted.
 */
const loadSharp = () =>
  (sharpModule ??= import('sharp')
    .then((module) => (module.default ?? module) as Sharp)
    .catch((e) => {
      logger.warn(
        'Images cannot be converted to AVIF or WebP here; serving them as they come',
        { label: 'Image Cache', errorMessage: e.message }
      );
      return null;
    }));

/** Whether images can be converted on this server. */
export const imageConversionAvailable = async () => !!(await loadSharp());

/** Runs at most `max` jobs at once; the rest queue. */
class Limiter {
  private running = 0;
  private waiting: (() => void)[] = [];

  constructor(private readonly max: number) {}

  public get queued() {
    return this.waiting.length;
  }

  public async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.running >= this.max) {
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    this.running += 1;
    try {
      return await job();
    } finally {
      this.running -= 1;
      this.waiting.shift()?.();
    }
  }
}

const conversions = new Limiter(CONVERSIONS_AT_ONCE);
/** Bytes of the originals queued conversions hold. */
let queuedBytes = 0;
/** Conversions that failed, by variant key and source, until when. */
const failedConversions = new Map<string, number>();

/** Short hash of an image's bytes. */
const fingerprint = (buffer: Buffer) =>
  createHash('sha1').update(buffer).digest('hex').slice(0, 20);

/**
 * max-age seconds from a Cache-Control header, in any directive order; null if
 * absent.
 */
export const maxAgeOf = (cacheControl: unknown): number | null => {
  const match = /(?:^|,)\s*max-age\s*=\s*"?(\d+)"?/i.exec(
    typeof cacheControl === 'string' ? cacheControl : ''
  );
  return match ? Number(match[1]) : null;
};

/**
 * The type of a picture by its first bytes, for a host that didn't say:
 * TMDB sends the odd poster, in one size only, without a type. Undefined for
 * anything else, such as an error page.
 */
export const pictureTypeOf = (bytes: Buffer): string | undefined => {
  const text = (from: number, to: number) => bytes.toString('latin1', from, to);
  if (text(0, 3) === '\xff\xd8\xff') return 'image/jpeg';
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp';
  return undefined;
};

/** Media type for a stored extension: jpg is image/jpeg, svg image/svg+xml. */
const contentTypeOf = (extension: string | null) =>
  (extension && mime.getType(extension)) || 'application/octet-stream';

/**
 * Conditional request headers for revalidating a cached image. The stored
 * ETag is file-name safe (quotes and weak W/ dropped), so it is sent back only
 * when it is clearly a whole strong one: hex, or hyphen-joined hex groups
 * (TMDB sends a 32-digit hash or "67ef93d1-13c28"). If-Modified-Since covers
 * the rest.
 */
const conditionalHeaders = (meta: ImageResponse['meta']) => ({
  'If-Modified-Since': new Date(meta.storedAt).toUTCString(),
  ...(/^[0-9a-f]+(?:-[0-9a-f]+)*$/i.test(meta.etag) && meta.etag.length >= 8
    ? { 'If-None-Match': `"${meta.etag}"` }
    : {}),
});

/** The upstream has no such image (404 or 410). */
export class ImageNotFoundError extends Error {}

/**
 * Whether a browser's If-None-Match names this ETag. It may list several,
 * and a compressing CDN weakens it (W/"…"), which still matches.
 */
export const etagMatches = (header: unknown, etag: string): boolean => {
  if (typeof header !== 'string' || !header) {
    return false;
  }
  const bare = (tag: string) => tag.trim().replace(/^W\//, '');
  return (
    header.trim() === '*' ||
    header.split(',').some((tag) => bare(tag) === bare(etag))
  );
};

/**
 * Sent with every image served from Seerr's origin. An image opened directly
 * is a page of this site and an SVG can carry script; these keep it inert,
 * whatever the source host put in it.
 */
export const PICTURE_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'X-Content-Type-Options': 'nosniff',
} as const;

/** Largest image fetched from a host; anything bigger is refused. */
const MAX_IMAGE_BYTES = 30 * 1024 * 1024;

/**
 * Allowed redirects for a host's images: to the same host or one of its
 * named others, over https (or the host's own protocol). Anything else is
 * refused, not followed.
 */
export const redirectGuard =
  (baseUrl: string, otherHosts: readonly string[] = []) =>
  (options: {
    protocol?: string | null;
    hostname?: string | null;
    port?: string | number | null;
  }) => {
    const base = new URL(baseUrl);
    const host = (options.hostname ?? '').toLowerCase();
    const portOf = (port: unknown, protocol?: string | null) =>
      String(port || (protocol === 'https:' ? 443 : 80));
    const port = portOf(options.port, options.protocol);
    const allowed =
      (host === base.hostname &&
        options.protocol === base.protocol &&
        port === portOf(base.port, base.protocol)) ||
      (options.protocol === 'https:' &&
        port === '443' &&
        otherHosts.some(
          (other) => host === other || host.endsWith(`.${other}`)
        ));
    if (!allowed) {
      throw new Error(
        `Refused to follow an image to ${options.protocol ?? ''}//${host}`
      );
    }
  };

const baseCacheDirectory = process.env.CONFIG_DIRECTORY
  ? `${process.env.CONFIG_DIRECTORY}/cache/images`
  : path.join(__dirname, '../../config/cache/images');

/**
 * An image's path for the log, without its query or fragment: a signed
 * address (a Silo picture's ?exp=&sig=) works for anyone until it expires.
 */
export const loggedPath = (path: string): string => path.split(/[?#]/, 1)[0];

class ImageProxy {
  public static async clearCache(key: string) {
    let deletedImages = 0;
    const cacheDirectory = path.join(baseCacheDirectory, key);

    try {
      const files = await promises.readdir(cacheDirectory);

      for (const file of files) {
        const filePath = path.join(cacheDirectory, file);
        const stat = await promises.lstat(filePath);

        if (stat.isDirectory()) {
          const imageFiles = await promises.readdir(filePath);

          for (const imageFile of imageFiles) {
            const [, expireAtSt] = imageFile.split('.');
            const expireAt = Number(expireAtSt);
            const now = Date.now();

            // Long expired and unserved: delete. Recently expired ones stay
            // for cheap revalidation.
            const { mtimeMs } = await promises
              .stat(path.join(filePath, imageFile))
              .catch(() => ({ mtimeMs: 0 }));
            if (
              now > expireAt + EXPIRED_KEPT_MS &&
              now > mtimeMs + EXPIRED_KEPT_MS
            ) {
              // Remove the whole entry, unfinished writes included.
              await promises.rm(path.join(filePath), {
                recursive: true,
                force: true,
              });
              deletedImages += 1;
              break;
            }
          }
        }
      }
    } catch (e) {
      if (e.code === 'ENOENT') {
        return;
      }
      logger.error('Failed to read directory', {
        label: 'Image Cache',
        message: e.message,
      });
    }

    if (deletedImages) {
      ImageProxy.forgetReady();
    }
    logger.info(`Cleared ${deletedImages} stale image(s) from cache '${key}'`, {
      label: 'Image Cache',
    });
  }

  public static async getImageStats(
    key: string
  ): Promise<{ size: number; imageCount: number }> {
    const cacheDirectory = path.join(baseCacheDirectory, key);

    const imageTotalSize = await ImageProxy.getDirectorySize(cacheDirectory);
    const imageCount = await ImageProxy.getImageCount(cacheDirectory);

    return {
      size: imageTotalSize,
      imageCount,
    };
  }

  /** The whole image cache's size on disk, all sources. */
  public static getTotalSize(): Promise<number> {
    return ImageProxy.getDirectorySize(baseCacheDirectory);
  }

  /** The size limit in force, in bytes. */
  public static sizeLimit(): number {
    return sizeLimitBytes();
  }

  private static async getDirectorySize(dir: string): Promise<number> {
    try {
      const files = await promises.readdir(dir, {
        withFileTypes: true,
      });

      const paths = files.map(async (file) => {
        const path = join(dir, file.name);

        if (file.isDirectory()) return await ImageProxy.getDirectorySize(path);

        if (file.isFile()) {
          const { size } = await promises.stat(path);

          return size;
        }

        return 0;
      });

      return (await Promise.all(paths))
        .flat(Infinity)
        .reduce((i, size) => i + size, 0);
    } catch (e) {
      if (e.code === 'ENOENT') {
        return 0;
      }
    }

    return 0;
  }

  private static async getImageCount(dir: string) {
    try {
      const files = await promises.readdir(dir);

      return files.length;
    } catch (e) {
      if (e.code === 'ENOENT') {
        return 0;
      }
    }

    return 0;
  }

  /** Deletes every cached image; they are fetched again when next shown. */
  public static async clearAll(): Promise<void> {
    const sources = await promises
      .readdir(baseCacheDirectory)
      .catch((e: NodeJS.ErrnoException) => {
        if (e.code === 'ENOENT') {
          return [];
        }
        throw e;
      });
    for (const source of sources) {
      const sourceDir = join(baseCacheDirectory, source);
      const names = await promises.readdir(sourceDir).catch(() => []);
      for (let i = 0; i < names.length; i += 50) {
        await Promise.all(
          names.slice(i, i + 50).map((name) =>
            promises.rm(join(sourceDir, name), {
              recursive: true,
              force: true,
            })
          )
        );
      }
    }
    ImageProxy.knownSize = undefined;
    ImageProxy.forgetReady();
    ImageProxy.touched.clear();
    ImageProxy.missing.clear();
    logger.info('Cleared the image cache', { label: 'Image Cache' });
  }

  /** Last measured cache size plus writes since. */
  private static knownSize: number | undefined;
  private static trimming: Promise<void> | undefined;

  /**
   * Keeps the whole image cache under the size limit: past it, removes least
   * recently served images until at 90%. Run by the cleanup job and when
   * writes exceed the limit.
   */
  public static trimToLimit(): Promise<void> {
    ImageProxy.trimming ??= ImageProxy.trim().finally(() => {
      ImageProxy.trimming = undefined;
    });
    return ImageProxy.trimming;
  }

  private static async trim() {
    const limit = sizeLimitBytes();
    const entries: { dir: string; size: number; usedAt: number }[] = [];

    try {
      for (const source of await promises.readdir(baseCacheDirectory)) {
        const sourceDir = join(baseCacheDirectory, source);
        const names = await promises.readdir(sourceDir).catch(() => []);
        for (let i = 0; i < names.length; i += 200) {
          await Promise.all(
            names.slice(i, i + 200).map(async (name) => {
              const dir = join(sourceDir, name);
              const files = await promises.readdir(dir).catch(() => null);
              if (!files) {
                return;
              }
              let size = 0;
              let usedAt = 0;
              for (const file of files) {
                const stat = await promises
                  .stat(join(dir, file))
                  .catch(() => null);
                if (stat?.isFile()) {
                  size += stat.size;
                  usedAt = Math.max(usedAt, stat.mtimeMs);
                }
              }
              entries.push({ dir, size, usedAt });
            })
          );
        }
      }
    } catch (e) {
      if (e.code !== 'ENOENT') {
        logger.error('Could not measure the image cache', {
          label: 'Image Cache',
          errorMessage: e.message,
        });
      }
      return;
    }

    let total = entries.reduce((sum, entry) => sum + entry.size, 0);
    ImageProxy.knownSize = total;
    if (total <= limit) {
      return;
    }

    const target = limit * TRIM_TO;
    let removed = 0;
    entries.sort((a, b) => a.usedAt - b.usedAt);
    for (const entry of entries) {
      if (total <= target) {
        break;
      }
      await promises.rm(entry.dir, { recursive: true, force: true });
      total -= entry.size;
      removed += 1;
    }
    ImageProxy.knownSize = total;
    ImageProxy.forgetReady();

    logger.info(
      `Removed the ${removed} least recently used image(s) to keep the image cache under its limit`,
      {
        label: 'Image Cache',
        sizeMb: Math.round(total / 1024 / 1024),
        limitMb: Math.round(limit / 1024 / 1024),
      }
    );
  }

  /** Counts a write toward the size limit, trimming once exceeded. */
  private static wrote(bytes: number) {
    if (ImageProxy.knownSize === undefined) {
      // Not measured since start: measure (and trim if over) now.
      ImageProxy.knownSize = 0;
      ImageProxy.trimToLimit().catch(() => undefined);
      return;
    }
    ImageProxy.knownSize += bytes;
    if (ImageProxy.knownSize > sizeLimitBytes()) {
      ImageProxy.trimToLimit().catch(() => undefined);
    }
  }

  /** Warmed images known to be here in every form, with until when. */
  private static ready = new Map<string, number>();
  /** Goes up when images are removed, so a warming under way isn't noted. */
  private static removals = 0;

  /** Called after images are removed: each is checked again when warmed. */
  private static forgetReady() {
    ImageProxy.removals += 1;
    ImageProxy.ready.clear();
  }

  /** When this process last marked each cached file used. */
  private static touched = new Map<string, number>();

  /** Marks a cached file as just used, for the size limit. */
  private static touch(file: string) {
    const now = Date.now();
    if (now - (ImageProxy.touched.get(file) ?? 0) < TOUCH_EVERY_MS) {
      return;
    }
    if (ImageProxy.touched.size >= TOUCH_LIMIT) {
      ImageProxy.touched.clear();
    }
    ImageProxy.touched.set(file, now);
    const seconds = now / 1000;
    promises.utimes(file, seconds, seconds).catch(() => undefined);
  }

  private axios: AxiosInstance;
  private cacheVersion;
  private key;
  private keptForS: number | undefined;
  /** How long an upstream-missing image isn't re-requested. */
  public readonly missingForMs: number;

  constructor(
    key: string,
    baseUrl: string,
    options: {
      cacheVersion?: number;
      rateLimitOptions?: rateLimitOptions;
      headers?: Record<string, string>;
      /**
       * Seconds before revalidating, overriding the host's headers; defaults to
       * the host's max-age.
       */
      keptForS?: number;
      missingForMs?: number;
      /**
       * Other hosts images may redirect to. Without a base URL (avatars,
       * fetched by full address, some from the admin's own servers) a
       * redirect stays on the host asked or goes to a public address.
       */
      redirectHosts?: readonly string[];
      /** A DNS lookup for its requests, to keep them off some addresses. */
      lookup?: AxiosRequestConfig['lookup'];
    } = {}
  ) {
    this.cacheVersion = options.cacheVersion ?? 1;
    this.key = key;
    this.keptForS = options.keptForS;
    this.missingForMs = options.missingForMs ?? MISSING_FOR_MS;
    this.axios = axios.create({
      baseURL: baseUrl,
      headers: options.headers,
      timeout: UPSTREAM_TIMEOUT_MS,
      maxContentLength: MAX_IMAGE_BYTES,
      ...(options.lookup ? { lookup: options.lookup } : {}),
      beforeRedirect: baseUrl
        ? redirectGuard(baseUrl, options.redirectHosts)
        : publicRedirectGuard,
    });
    this.axios.interceptors.request.use(proxyRequestInterceptor);
    this.axios.interceptors.request.use(userAgentRequestInterceptor);

    if (options.rateLimitOptions) {
      this.axios = rateLimit(this.axios, options.rateLimitOptions);
    }
  }

  /**
   * The image at `path`, cached. `cacheAs` names it in the cache instead of
   * its address, for an image whose address changes on every read (a signed
   * address that expires).
   */
  public async getImage(
    path: string,
    fallbackPath?: string,
    { cacheAs }: { cacheAs?: string } = {}
  ): Promise<ImageResponse> {
    const cacheKey = this.getCacheKey(cacheAs ?? path);

    const imageResponse = await this.cached(path, cacheKey);

    if (!imageResponse) {
      const newImage = ImageProxy.isMissing(cacheKey)
        ? null
        : await this.set(path, cacheKey);

      if (!newImage) {
        if (fallbackPath) {
          return await this.getImage(fallbackPath);
        }
        if (ImageProxy.isMissing(cacheKey)) {
          throw new ImageNotFoundError('No such image');
        }
        throw new Error('Failed to load image');
      }

      return newImage;
    }

    return imageResponse;
  }

  /**
   * Gets an image here before the browser asks, with the AVIF copy current
   * browsers request. One found here in full isn't read again for a while:
   * every page of titles warms its posters, most of them already here.
   */
  public async warm(path: string): Promise<void> {
    const cacheKey = this.getCacheKey(path);
    if ((ImageProxy.ready.get(cacheKey) ?? 0) > Date.now()) {
      return;
    }
    const { removals } = ImageProxy;
    const original = await this.getImage(path);
    // Only while the converter has room; actual requests come first.
    if (conversions.queued >= WARM_CONVERSIONS_QUEUED_LIMIT) {
      return;
    }
    const { status } = await this.getVariant(
      path,
      { format: 'avif' },
      original,
      { convert: true }
    );
    if (
      status === 'pending' ||
      original.meta.isStale ||
      removals !== ImageProxy.removals
    ) {
      return;
    }
    if (ImageProxy.ready.size >= READY_LIMIT) {
      ImageProxy.ready.clear();
    }
    // Never past its expiry, when it is due to be asked for again.
    const { storedAt, curRevalidate } = original.meta;
    ImageProxy.ready.set(
      cacheKey,
      Math.min(Date.now() + READY_FOR_MS, storedAt + curRevalidate * 1000)
    );
  }

  /**
   * The cached copy, if any, without fetching; a stale copy is returned and
   * refreshed in the background.
   */
  public async peek(path: string): Promise<ImageResponse | null> {
    return this.cached(path, this.getCacheKey(path));
  }

  private async cached(
    path: string,
    cacheKey: string
  ): Promise<ImageResponse | null> {
    const imageResponse = await this.get(cacheKey);

    if (imageResponse?.meta.isStale) {
      this.set(path, cacheKey, imageResponse);
    }

    return imageResponse;
  }

  /** Upstream-missing images, with when to retry. */
  private static missing = new Map<string, number>();

  private static isMissing(cacheKey: string) {
    const until = ImageProxy.missing.get(cacheKey);
    if (until === undefined) {
      return false;
    }
    if (until < Date.now()) {
      ImageProxy.missing.delete(cacheKey);
      return false;
    }
    return true;
  }

  public async clearCachedImage(path: string) {
    const cacheKey = this.getCacheKey(path);
    const directory = join(this.getCacheDirectory(), cacheKey);

    try {
      await promises.access(directory);
    } catch (e) {
      if (e.code === 'ENOENT') {
        logger.debug(
          `Cache directory '${cacheKey}' does not exist; nothing to clear.`,
          {
            label: 'Image Cache',
          }
        );
        return;
      } else {
        logger.error('Error checking cache directory existence', {
          label: 'Image Cache',
          message: e.message,
        });
        return;
      }
    }

    try {
      const files = await promises.readdir(directory);

      await promises.rm(directory, { recursive: true });
      ImageProxy.forgetReady();

      logger.debug(`Cleared ${files[0]} from cache 'avatar'`, {
        label: 'Image Cache',
      });
    } catch (e) {
      logger.error('Failed to clear cached image', {
        label: 'Image Cache',
        message: e.message,
      });
    }
  }

  private async get(cacheKey: string): Promise<ImageResponse | null> {
    try {
      const directory = join(this.getCacheDirectory(), cacheKey);
      const files = await promises.readdir(directory);
      const now = Date.now();

      // Only complete entries named "maxAge.expireAt.etag.extension"; a
      // partial write keeps its temporary name and would be a broken image.
      const usable = files
        .filter(
          (file) => !file.endsWith('.tmp') && file.split('.').length === 4
        )
        .map((file) => {
          const [maxAgeSt, expireAtSt] = file.split('.');

          return {
            file,
            expireAt: Number(expireAtSt),
            maxAge: Number(maxAgeSt),
          };
        })
        .filter((entry) => Number.isFinite(entry.expireAt))
        // Freshest first, so a leftover older entry never wins.
        .sort((a, b) => b.expireAt - a.expireAt);

      for (const { file, expireAt, maxAge } of usable) {
        const [, , etag, extension] = file.split('.');
        const filePath = join(directory, file);
        const buffer = await promises.readFile(filePath);

        // Zero length means an unfinished write; refetch instead of serving
        // nothing.
        if (!buffer.length) {
          continue;
        }

        ImageProxy.touch(filePath);

        return {
          meta: {
            curRevalidate: maxAge,
            revalidateAfter: maxAge * 1000 + now,
            isStale: now > expireAt,
            etag,
            extension,
            contentType: contentTypeOf(extension),
            cacheKey,
            cacheMiss: false,
            storedAt: expireAt - maxAge * 1000,
            fileName: file,
          },
          imageBuffer: buffer,
        };
      }
    } catch {
      // No files: empty cache.
    }

    return null;
  }

  /**
   * Fetches in flight by cache key, so concurrent requests for one poster
   * share a fetch instead of racing to write the same file.
   */
  private static inFlight = new Map<string, Promise<ImageResponse | null>>();

  private async set(
    path: string,
    cacheKey: string,
    previous?: ImageResponse
  ): Promise<ImageResponse | null> {
    const existing = ImageProxy.inFlight.get(cacheKey);

    if (existing) {
      return existing;
    }

    const request = this.fetchAndStore(path, cacheKey, previous)
      .catch((e) => {
        // Don't hand a rejection to later callers, or leave it unhandled from
        // an unawaited background revalidation.
        logger.debug('Image fetch failed', {
          label: 'Image Cache',
          path: loggedPath(path),
          errorMessage: e instanceof Error ? e.message : String(e),
        });

        return null;
      })
      .finally(() => {
        ImageProxy.inFlight.delete(cacheKey);
      });

    ImageProxy.inFlight.set(cacheKey, request);

    return request;
  }

  private async fetchAndStore(
    path: string,
    cacheKey: string,
    previous?: ImageResponse
  ): Promise<ImageResponse | null> {
    try {
      const directory = join(this.getCacheDirectory(), cacheKey);
      const response = await this.axios.get(path, {
        responseType: 'arraybuffer',
        // Revalidate a stale copy; if unchanged the host sends 304, no body.
        ...(previous
          ? {
              headers: conditionalHeaders(previous.meta),
              validateStatus: (status: number) =>
                (status >= 200 && status < 300) || status === 304,
            }
          : {}),
      });

      if (previous && response.status === 304) {
        return await this.renew(directory, previous, response.headers);
      }

      const buffer = Buffer.from(response.data, 'binary');

      const contentType = String(
        response.headers['content-type'] || pictureTypeOf(buffer) || ''
      );

      // Only cache images: otherwise a 200 error page would be served as a
      // poster.
      if (!/^image\//i.test(contentType) || !buffer.length) {
        throw new Error(`Not an image (${contentType || 'no type'})`);
      }

      const extension = (mime.getExtension(contentType) || '').replace(
        /[^\w-]/g,
        ''
      );

      const maxAge =
        this.keptForS ??
        (maxAgeOf(response.headers['cache-control']) || DEFAULT_MAX_AGE_S);
      const expireAt = Date.now() + maxAge * 1000;
      const etag = (response.headers.etag ?? '').replace(/[^\w-]/g, '');

      const fileName = await this.writeToCacheDir(
        directory,
        extension,
        maxAge,
        expireAt,
        buffer,
        etag
      );

      return {
        meta: {
          curRevalidate: maxAge,
          revalidateAfter: expireAt,
          isStale: false,
          etag,
          extension,
          contentType: contentTypeOf(extension),
          cacheKey,
          cacheMiss: true,
          storedAt: expireAt - maxAge * 1000,
          fileName,
        },
        imageBuffer: buffer,
      };
    } catch (e) {
      const status = (e as { response?: { status?: number } }).response?.status;
      if (status === 404 || status === 410) {
        // Missing upstream: remember for a while instead of asking per page.
        if (ImageProxy.missing.size >= MISSING_LIMIT) {
          ImageProxy.missing.clear();
        }
        ImageProxy.missing.set(cacheKey, Date.now() + this.missingForMs);
        logger.debug('Image not found upstream', {
          label: 'Image Cache',
          path: loggedPath(path),
        });
        return null;
      }
      logger.warn('Something went wrong caching image.', {
        label: 'Image Cache',
        errorMessage: e.message,
        path: loggedPath(path),
      });
      return null;
    }
  }

  /** Re-stores a stale copy the host confirmed unchanged, with a new expiry. */
  private async renew(
    directory: string,
    previous: ImageResponse,
    headers: Record<string, unknown>
  ): Promise<ImageResponse> {
    const maxAge =
      this.keptForS ??
      (maxAgeOf(headers['cache-control']) || previous.meta.curRevalidate);
    const expireAt = Date.now() + maxAge * 1000;
    const { etag, extension } = previous.meta;
    const fileName = `${maxAge}.${expireAt}.${etag}.${extension}`;

    await promises.rename(
      join(directory, previous.meta.fileName),
      join(directory, fileName)
    );

    return {
      meta: {
        ...previous.meta,
        curRevalidate: maxAge,
        revalidateAfter: expireAt,
        isStale: false,
        storedAt: expireAt - maxAge * 1000,
        fileName,
      },
      imageBuffer: previous.imageBuffer,
    };
  }

  /**
   * The image resized or re-encoded, from the cached original the caller
   * already has. Converted once and kept; a request waits a few seconds at
   * most, else gets 'pending'. With convert false, only an existing copy is
   * used.
   */
  public async getVariant(
    path: string,
    variant: ImageVariant,
    original: ImageResponse,
    { convert }: { convert: boolean }
  ): Promise<VariantResult> {
    const cacheKey = this.getCacheKey(
      `${path}?f=${variant.format}${variant.width ? `&w=${variant.width}` : ''}`
    );
    const source = fingerprint(original.imageBuffer);
    const kept = await this.get(cacheKey);

    // Made from this original: valid whatever its expiry says.
    if (kept && kept.meta.etag.startsWith(source)) {
      return { status: 'ready', image: kept };
    }
    if (!/^image\/(jpeg|png|webp)$/.test(original.meta.contentType)) {
      return { status: 'unavailable' };
    }
    if (!convert || !(await loadSharp())) {
      return { status: (await loadSharp()) ? 'pending' : 'unavailable' };
    }

    const failedKey = `${this.key}:${cacheKey}:${source}`;
    if ((failedConversions.get(failedKey) ?? 0) > Date.now()) {
      return { status: 'unavailable' };
    }

    let conversion = ImageProxy.inFlight.get(cacheKey);
    if (!conversion) {
      const bytes = original.imageBuffer.length;
      if (
        conversions.queued >= CONVERSIONS_QUEUED_LIMIT ||
        queuedBytes + bytes > CONVERSIONS_QUEUED_BYTES
      ) {
        return { status: 'pending' };
      }
      queuedBytes += bytes;
      let waiting = true;
      const started = () => {
        if (waiting) queuedBytes -= bytes;
        waiting = false;
      };
      conversion = conversions
        .run(() => {
          started();
          return this.convert(cacheKey, variant, original, source);
        })
        .catch((e) => {
          logger.warn('Could not convert an image', {
            label: 'Image Cache',
            path: loggedPath(path),
            variant,
            errorMessage: e instanceof Error ? e.message : String(e),
          });
          if (failedConversions.size >= CONVERT_FAILED_LIMIT) {
            failedConversions.clear();
          }
          failedConversions.set(failedKey, Date.now() + CONVERT_FAILED_FOR_MS);
          return null;
        })
        .finally(() => {
          started();
          ImageProxy.inFlight.delete(cacheKey);
        });
      ImageProxy.inFlight.set(cacheKey, conversion);
    }

    let timer: NodeJS.Timeout | undefined;
    const converted = await Promise.race([
      conversion,
      new Promise<'waited'>((resolve) => {
        timer = setTimeout(() => resolve('waited'), CONVERSION_WAIT_MS);
      }),
    ]).finally(() => clearTimeout(timer));

    if (converted === 'waited') {
      return { status: 'pending' };
    }
    return converted
      ? { status: 'ready', image: converted }
      : { status: 'unavailable' };
  }

  private async convert(
    cacheKey: string,
    variant: ImageVariant,
    original: ImageResponse,
    source: string
  ): Promise<ImageResponse> {
    const sharp = (await loadSharp()) as Sharp;
    let image = sharp(original.imageBuffer, {
      failOn: 'none',
      limitInputPixels: CONVERT_MAX_PIXELS,
    }).timeout({ seconds: CONVERT_TIMEOUT_S });
    if (variant.width) {
      image = image.resize({ width: variant.width, withoutEnlargement: true });
    }
    let buffer: Buffer =
      variant.format === 'avif'
        ? await image.avif(AVIF_OPTIONS).toBuffer()
        : await image.webp(WEBP_OPTIONS).toBuffer();
    let extension: string = variant.format;

    // Converting a small, well-compressed image can enlarge it; then the
    // original is better.
    if (!variant.width && buffer.length >= original.imageBuffer.length) {
      buffer = original.imageBuffer;
      extension = original.meta.extension ?? 'jpg';
    }

    const maxAge = original.meta.curRevalidate;
    const expireAt = Date.now() + maxAge * 1000;
    const etag = `${source}${variant.format}${variant.width ?? ''}`;
    const fileName = await this.writeToCacheDir(
      join(this.getCacheDirectory(), cacheKey),
      extension,
      maxAge,
      expireAt,
      buffer,
      etag
    );

    return {
      meta: {
        curRevalidate: maxAge,
        revalidateAfter: expireAt,
        isStale: false,
        etag,
        extension,
        contentType: contentTypeOf(extension),
        cacheKey,
        cacheMiss: true,
        storedAt: expireAt - maxAge * 1000,
        fileName,
      },
      imageBuffer: buffer,
    };
  }

  private async writeToCacheDir(
    dir: string,
    extension: string | null,
    maxAge: number,
    expireAt: number,
    buffer: Buffer,
    etag: string
  ): Promise<string> {
    const name = `${maxAge}.${expireAt}.${etag}.${extension}`;
    const filename = join(dir, name);

    await promises.mkdir(dir, { recursive: true });

    // Write to a temporary name and rename into place. Clearing the directory
    // first would let a concurrent request find nothing, or delete the file it
    // just wrote, leaving a poster that won't load.
    const temp = `${filename}.${process.pid}.${Date.now()}.tmp`;

    await promises.writeFile(temp, buffer);
    await promises.rename(temp, filename);

    // The new entry is in place; drop superseded ones.
    try {
      const files = await promises.readdir(dir);

      await Promise.all(
        files
          .filter((file) => file !== name)
          .map((file) =>
            promises.rm(join(dir, file), { force: true }).catch(() => {
              // A concurrent writer may have removed it already.
            })
          )
      );
    } catch {
      // Listing failed; the current image is still readable.
    }

    ImageProxy.wrote(buffer.length);

    return name;
  }

  private getCacheKey(path: string) {
    return this.getHash([this.key, this.cacheVersion, path]);
  }

  private getHash(items: (string | number | Buffer)[]) {
    const hash = createHash('sha256');
    for (const item of items) {
      if (typeof item === 'number') hash.update(String(item));
      else {
        hash.update(item);
      }
    }
    // See https://en.wikipedia.org/wiki/Base64#Filenames
    return hash.digest('base64').replace(/\//g, '-');
  }

  private getCacheDirectory() {
    return path.join(baseCacheDirectory, this.key);
  }
}

// Created on first use, after any outgoing proxy is configured.
let tmdbProxy: ImageProxy | undefined;

/** The shared TMDB image cache, for the route and warming. */
export const tmdbImageProxy = () =>
  (tmdbProxy ??= new ImageProxy('tmdb', 'https://image.tmdb.org', {
    rateLimitOptions: {
      maxRequests: 20,
      maxRPS: 50,
    },
  }));

const musicProxies: Partial<Record<MusicImageSource, ImageProxy>> = {};

/**
 * Music image caches, one per source: covers from the Cover Art Archive,
 * artist images from fanart.tv and TheAudioDB. Each kept as long as its
 * host's URLs allow (see MUSIC_IMAGE_KEPT_S); a missing cover is remembered
 * for hours, as many albums have none.
 */
export const musicImageProxy = (source: MusicImageSource) =>
  (musicProxies[source] ??= new ImageProxy(
    source,
    MUSIC_IMAGE_ORIGINS[source],
    {
      rateLimitOptions: { maxRequests: 10, maxRPS: 20 },
      keptForS: MUSIC_IMAGE_KEPT_S[source],
      missingForMs: MUSIC_IMAGE_MISSING_MS,
      redirectHosts: MUSIC_IMAGE_REDIRECT_HOSTS[source],
    }
  ));

/** Every image cache by folder name, for cleanup. */
export const IMAGE_CACHES = [
  'tmdb',
  'tvdb',
  'avatar',
  ...(Object.keys(MUSIC_IMAGE_ORIGINS) as MusicImageSource[]),
] as const;

/**
 * Prefetches images into a cache before the browser asks; a browser request
 * mid-fetch shares it. Never awaited; a failure is refetched on request.
 */
const warmImages = (proxy: ImageProxy, paths: string[]) => {
  for (const path of paths) {
    proxy.warm(path).catch(() => undefined);
  }
};

/** Prefetches a page of titles' posters into the TMDB cache. */
export const warmTmdbImages = (paths: string[]) =>
  warmImages(tmdbImageProxy(), paths);

/** What a title's page draws its pictures from, as current browsers ask. */
const TITLE_PICTURES = [
  { folder: '/t/p/w600_and_h900_bestv2', widths: [undefined] },
  { folder: '/t/p/w1920_and_h800_multi_faces', widths: [1280, undefined] },
] as const;

/**
 * Gets a title page's poster and backdrop ready, one at a time. Those already
 * here cost next to nothing. Never throws.
 */
export const readyTitlePictures = async ({
  poster,
  backdrop,
}: {
  poster?: string | null;
  backdrop?: string | null;
}): Promise<void> => {
  const proxy = tmdbImageProxy();
  for (const [index, file] of [poster, backdrop].entries()) {
    if (!file || !/^\/[\w-]+\.(jpe?g|png)$/i.test(file)) continue;
    const { folder, widths } = TITLE_PICTURES[index];
    const path = `${folder}${file}`;
    try {
      const original = await proxy.getImage(path);
      for (const width of widths) {
        // Pictures someone is waiting for come first.
        if (conversions.queued >= WARM_CONVERSIONS_QUEUED_LIMIT) return;
        await proxy.getVariant(path, { format: 'avif', width }, original, {
          convert: true,
        });
      }
    } catch {
      // Read when the page is opened, as before.
    }
  }
};

/** Prefetches a page of album covers into the cover cache. */
export const warmCovers = (paths: string[]) =>
  warmImages(musicImageProxy('caa'), paths);

export default ImageProxy;
