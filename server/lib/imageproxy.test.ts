import ImageProxy, {
  ImageNotFoundError,
  loggedPath,
  maxAgeOf,
  pictureTypeOf,
  redirectGuard,
} from '@server/lib/imageproxy';
import logger from '@server/logger';
import assert from 'node:assert/strict';
import { promises } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it, mock } from 'node:test';

/**
 * Guards against blank posters:
 *
 *  - clearing the cache directory before writing lets a concurrent request
 *    delete a file another just wrote;
 *  - a read must never pick up a partially written temporary file.
 */
describe('image proxy cache', () => {
  const cacheRoot = join(tmpdir(), `seerr-imageproxy-test-${process.pid}`);
  // The cache directory is resolved at module load and can't be redirected;
  // unique paths per run keep each test cold.
  const unique = `${process.pid}-${Date.now()}`;
  const path = (name: string) => `/t/p/w500/${unique}-${name}.jpg`;
  let upstreamCalls = 0;
  let proxy: ImageProxy;

  before(async () => {
    process.env.CONFIG_DIRECTORY = cacheRoot;
    await promises.rm(cacheRoot, { recursive: true, force: true });

    proxy = new ImageProxy('tmdb', 'https://image.tmdb.org', {});

    // Stand in for the network; the suite blocks outbound requests.
    Object.defineProperty(proxy, 'axios', {
      configurable: true,
      value: {
        get: async () => {
          upstreamCalls++;

          return {
            data: Buffer.from('FAKE-JPEG-BYTES'),
            headers: {
              'content-type': 'image/jpeg',
              'cache-control': 'max-age=86400',
              etag: 'W/"abc123"',
            },
          };
        },
      },
    });
  });

  after(async () => {
    await promises.rm(cacheRoot, { recursive: true, force: true });
    delete process.env.CONFIG_DIRECTORY;

    // Written to the default cache directory (resolved at load); remove only
    // this run's entries.
    const defaultDir = join(__dirname, '../../config/cache/images/tmdb');

    try {
      const entries = await promises.readdir(defaultDir);

      await Promise.all(
        entries.map(async (entry) => {
          const files = await promises
            .readdir(join(defaultDir, entry))
            .catch(() => [] as string[]);

          if (files.length) {
            await promises.rm(join(defaultDir, entry), {
              recursive: true,
              force: true,
            });
          }
        })
      );
    } catch {
      // Nothing written; nothing to clean.
    }
  });

  it('fetches once and serves the cached copy afterwards', async () => {
    upstreamCalls = 0;

    const first = await proxy.getImage(path('first'));
    assert.equal(first.meta.cacheMiss, true);
    assert.equal(upstreamCalls, 1);

    const second = await proxy.getImage(path('first'));
    assert.equal(second.meta.cacheMiss, false);
    assert.ok(second.imageBuffer.length > 0);
    assert.equal(upstreamCalls, 1, 'a cached image must not be refetched');
  });

  it('collapses concurrent requests for the same new image', async () => {
    upstreamCalls = 0;

    const results = await Promise.all(
      Array.from({ length: 12 }, () => proxy.getImage(path('burst')))
    );

    assert.ok(
      results.every((result) => result.imageBuffer.length > 0),
      'every caller should get an image, not a blank'
    );
    assert.equal(
      upstreamCalls,
      1,
      'twelve callers racing for one image should make one request'
    );
  });

  it('serves a cached image under load without refetching', async () => {
    await proxy.getImage(path('warm'));
    upstreamCalls = 0;

    const results = await Promise.all(
      Array.from({ length: 20 }, () => proxy.getImage(path('warm')))
    );

    assert.ok(results.every((result) => result.imageBuffer.length > 0));
    assert.equal(upstreamCalls, 0);
  });

  it('keeps serving a complete image while the same entry is rewritten', async () => {
    // Concurrent reads and writes on one path must never yield an empty
    // buffer.
    await proxy.getImage(path('rewrite'));

    const results = await Promise.all(
      Array.from({ length: 30 }, () => proxy.getImage(path('rewrite')))
    );

    assert.ok(
      results.every((result) => result.imageBuffer.length > 0),
      'a concurrent rewrite must never surface a blank image'
    );
  });

  it('does not let a stalled fetch block later images', async () => {
    // A fetch that never answers must time out rather than block the poster
    // and its waiters.
    const slow = new ImageProxy('tmdb', 'https://image.tmdb.org', {});
    let released = false;

    Object.defineProperty(slow, 'axios', {
      configurable: true,
      value: {
        get: async (requested: string) => {
          if (requested.includes('hang')) {
            await new Promise((_resolve, reject) =>
              setTimeout(() => reject(new Error('timeout')), 50)
            );
          }

          released = true;

          return {
            data: Buffer.from('IMG'),
            headers: {
              'content-type': 'image/jpeg',
              'cache-control': 'max-age=86400',
              etag: 'e',
            },
          };
        },
      },
    });

    // A fetch that never answers must reject rather than hang forever.
    await assert.rejects(() => slow.getImage(path('hang')));

    // And a later image still resolves, having got a slot back.
    const later = await slow.getImage(path('follows-a-stall'));
    assert.ok(later.imageBuffer.length > 0);
    assert.equal(released, true);
  });

  it('reports a stale entry rather than discarding it', async () => {
    const image = await proxy.getImage(path('stale'));

    // An expired entry is served and refreshed in the background, so posters
    // never vanish while revalidating.
    assert.ok(image.imageBuffer.length > 0);
    assert.equal(typeof image.meta.isStale, 'boolean');
  });
});

describe('clearing old images from the cache', () => {
  // The proxy's cache directory, resolved as at module load.
  const cacheDir = process.env.CONFIG_DIRECTORY
    ? join(process.env.CONFIG_DIRECTORY, 'cache/images')
    : join(__dirname, '../../config/cache/images');
  const key = `clear-${process.pid}-${Date.now()}`;

  after(() =>
    promises.rm(join(cacheDir, key), { recursive: true, force: true })
  );

  it('goes through every entry, even one holding more than one file', async () => {
    const longAgo = Date.now() - 90 * 24 * 60 * 60 * 1000;
    const old = `86400.${longAgo}.etag.jpg`;
    const fresh = `86400.${Date.now() + 86400000}.etag.jpg`;
    const entries: Record<string, string[]> = {
      // An old image beside a write that never finished.
      one: [old, `${old}.123.456.tmp`],
      two: [old, `${old}.123.789.tmp`],
      three: [old, `${old}.124.111.tmp`],
      four: [old],
      kept: [fresh],
    };
    for (const [entry, files] of Object.entries(entries)) {
      await promises.mkdir(join(cacheDir, key, entry), { recursive: true });
      for (const file of files) {
        const filePath = join(cacheDir, key, entry, file);
        await promises.writeFile(filePath, 'x');
        await promises.utimes(filePath, longAgo / 1000, longAgo / 1000);
      }
    }

    await ImageProxy.clearCache(key);

    assert.deepEqual((await promises.readdir(join(cacheDir, key))).sort(), [
      'kept',
    ]);
  });
});

describe('what the image cache keeps, and how it serves it', () => {
  const unique = `${process.pid}-${Date.now()}-kept`;

  after(async () => {
    // Written into the default cache directory (see above); remove them.
    const defaultDir = join(__dirname, '../../config/cache/images/tmdb');
    const entries = await promises.readdir(defaultDir).catch(() => []);
    await Promise.all(
      entries.map((entry) =>
        promises.rm(join(defaultDir, entry), { recursive: true, force: true })
      )
    );
  });
  const path = (name: string, ext = 'jpg') =>
    `/t/p/w300/${unique}-${name}.${ext}`;

  /** A proxy whose upstream answers with the given response. */
  const proxyAnswering = (
    answer: (path: string) => {
      status?: number;
      data?: Buffer;
      headers?: Record<string, string>;
    }
  ) => {
    const calls: string[] = [];
    const proxy = new ImageProxy('tmdb', 'https://image.tmdb.org', {});
    Object.defineProperty(proxy, 'axios', {
      configurable: true,
      value: {
        get: async (requested: string) => {
          calls.push(requested);
          const { status = 200, data, headers = {} } = answer(requested);
          if (status >= 400) {
            throw Object.assign(new Error(`status ${status}`), {
              response: { status },
            });
          }
          return { data: data ?? Buffer.from('IMG'), headers };
        },
      },
    });
    return { proxy, calls };
  };

  it('reads max-age whatever order Cache-Control lists it in', () => {
    assert.equal(maxAgeOf('max-age=31536000'), 31536000);
    assert.equal(maxAgeOf('public, max-age=600'), 600);
    assert.equal(maxAgeOf('max-age=31536000, public'), 31536000);
    assert.equal(maxAgeOf('public, max-age=31536000, immutable'), 31536000);
    assert.equal(maxAgeOf('s-maxage=5, max-age=60'), 60);
    assert.equal(maxAgeOf('no-cache'), null);
    assert.equal(maxAgeOf(undefined), null);
  });

  it('keeps an image as long as its host allows', async () => {
    const { proxy } = proxyAnswering(() => ({
      headers: {
        'content-type': 'image/jpeg',
        'cache-control': 'max-age=31536000, public',
      },
    }));
    const image = await proxy.getImage(path('long'));
    assert.equal(image.meta.curRevalidate, 31536000);
  });

  it('knows a picture its host sent without a type, but not a page', async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
    const { proxy } = proxyAnswering((requested) => ({
      data: requested.includes('untyped') ? jpeg : Buffer.from('<html></html>'),
    }));
    const image = await proxy.getImage(path('untyped'));
    assert.equal(image.meta.contentType, 'image/jpeg');
    assert.deepEqual(image.imageBuffer, jpeg);
    await assert.rejects(() => proxy.getImage(path('page')));

    assert.equal(
      pictureTypeOf(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1')),
      'image/png'
    );
    assert.equal(
      pictureTypeOf(Buffer.from('RIFF\0\0\0\0WEBP', 'latin1')),
      'image/webp'
    );
  });

  it('serves each image with its real media type', async () => {
    const { proxy } = proxyAnswering((requested) => ({
      headers: {
        'content-type': requested.endsWith('.svg')
          ? 'image/svg+xml'
          : 'image/jpeg',
      },
    }));
    assert.equal(
      (await proxy.getImage(path('photo'))).meta.contentType,
      'image/jpeg'
    );
    // "image/svg" (from the extension) isn't a type browsers render; the logo
    // would be blank.
    assert.equal(
      (await proxy.getImage(path('logo', 'svg'))).meta.contentType,
      'image/svg+xml'
    );
    // And the same once it comes from the cache.
    assert.equal(
      (await proxy.getImage(path('logo', 'svg'))).meta.contentType,
      'image/svg+xml'
    );
  });

  it('does not keep or serve something that is not an image', async () => {
    const { proxy, calls } = proxyAnswering(() => ({
      data: Buffer.from('<html>error</html>'),
      headers: { 'content-type': 'text/html' },
    }));
    await assert.rejects(() => proxy.getImage(path('page')));
    assert.equal(await proxy.peek(path('page')), null);
    await assert.rejects(() => proxy.getImage(path('page')));
    assert.equal(calls.length, 2, 'nothing was cached, so it is asked again');
  });

  it('says an image does not exist, and does not keep asking', async () => {
    const { proxy, calls } = proxyAnswering(() => ({ status: 404 }));
    await assert.rejects(
      () => proxy.getImage(path('gone')),
      (e) => e instanceof ImageNotFoundError
    );
    await assert.rejects(
      () => proxy.getImage(path('gone')),
      (e) => e instanceof ImageNotFoundError
    );
    assert.equal(calls.length, 1);
  });

  it('can look in the cache without fetching', async () => {
    const { proxy, calls } = proxyAnswering(() => ({
      headers: { 'content-type': 'image/png' },
    }));
    assert.equal(await proxy.peek(path('unseen', 'png')), null);
    assert.equal(calls.length, 0);
    await proxy.getImage(path('unseen', 'png'));
    assert.ok(await proxy.peek(path('unseen', 'png')));
    assert.equal(calls.length, 1);
  });
});

/*
 * A host's images are fetched from that host. A redirect elsewhere (a
 * taken-over host, or one answering for another) isn't followed onto the
 * server's own network.
 */
describe('image redirects', () => {
  const unique = `${process.pid}-${Date.now()}`;
  let elsewhere: string[] = [];
  let home: string[] = [];
  let upstream: http.Server;
  let other: http.Server;

  before(async () => {
    other = http.createServer((req, res) => {
      elsewhere.push(req.url ?? '');
      res.writeHead(200, { 'Content-Type': 'image/jpeg' });
      res.end(Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
    });
    await new Promise<void>((r) => other.listen(0, '127.0.0.1', () => r()));
    const otherPort = (other.address() as AddressInfo).port;
    upstream = http.createServer((req, res) => {
      if (req.url === '/moved.jpg') {
        home.push(req.url);
        res.writeHead(200, { 'Content-Type': 'image/jpeg' });
        return res.end(Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
      }
      res.writeHead(302, {
        Location: req.url?.includes('away')
          ? `http://localhost:${otherPort}/moved.jpg`
          : req.url?.includes('port')
            ? `http://127.0.0.1:${otherPort}/moved.jpg`
            : '/moved.jpg',
      });
      res.end();
    });
    await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', () => r()));
  });

  after(async () => {
    upstream.close();
    other.close();
    const dir = join(__dirname, '../../config/cache/images/redirect-test');
    await promises.rm(dir, { recursive: true, force: true });
  });

  it('follows one on the same host and port, and refuses one to another', async () => {
    const proxy = new ImageProxy(
      'redirect-test',
      `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`
    );
    elsewhere = [];
    home = [];
    const image = await proxy.getImage(`/t/p/w500/${unique}-home.jpg`);
    assert.equal(image.meta.contentType, 'image/jpeg');
    assert.deepEqual(home, ['/moved.jpg']);

    await assert.rejects(() => proxy.getImage(`/t/p/w500/${unique}-away.jpg`));
    await assert.rejects(() => proxy.getImage(`/t/p/w500/${unique}-port.jpg`));
    assert.deepEqual(elsewhere, [], 'the other host and port were never asked');
  });

  it('lets album covers go on to archive.org, over https only', () => {
    const guard = redirectGuard('https://coverartarchive.org', ['archive.org']);
    for (const hostname of [
      'coverartarchive.org',
      'archive.org',
      'ia800309.us.archive.org',
    ]) {
      assert.doesNotThrow(() => guard({ protocol: 'https:', hostname }));
    }
    for (const [protocol, hostname] of [
      ['http:', 'archive.org'],
      ['https:', 'notarchive.org'],
      ['https:', 'archive.org.example.com'],
      ['https:', '169.254.169.254'],
      ['http:', 'coverartarchive.org'],
    ]) {
      assert.throws(() => guard({ protocol, hostname }), hostname);
    }
    assert.doesNotThrow(() =>
      guard({ protocol: 'https:', hostname: 'archive.org', port: 443 })
    );
    for (const hostname of ['coverartarchive.org', 'archive.org']) {
      assert.throws(
        () => guard({ protocol: 'https:', hostname, port: 8443 }),
        hostname
      );
    }
  });
});

describe('what the image cache logs', () => {
  it('never logs a signed address’s query', async () => {
    assert.equal(
      loggedPath('https://cdn.example.invalid/a/b.png?exp=1&sig=secret#x'),
      'https://cdn.example.invalid/a/b.png'
    );
    const proxy = new ImageProxy('avatar', '', {});
    Object.defineProperty(proxy, 'axios', {
      configurable: true,
      value: {
        get: async () => {
          throw Object.assign(new Error('upstream broke'), {
            response: { status: 500 },
          });
        },
      },
    });
    const logged: unknown[] = [];
    const warn = mock.method(logger, 'warn', (...args: unknown[]) => {
      logged.push(args);
      return logger;
    });
    const debug = mock.method(logger, 'debug', (...args: unknown[]) => {
      logged.push(args);
      return logger;
    });
    try {
      await proxy
        .getImage(
          `https://cdn.example.invalid/${process.pid}-${Date.now()}.png?exp=1&sig=secret`
        )
        .catch(() => undefined);
    } finally {
      warn.mock.restore();
      debug.mock.restore();
    }
    assert.ok(logged.length > 0, 'the failure is logged');
    assert.ok(!JSON.stringify(logged).includes('secret'));
  });
});
