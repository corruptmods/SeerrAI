import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';

/*
 * The worker is plain script, run in a sandbox that fakes the browser APIs
 * the notification actions use, plus a server that answers everything.
 */
const ORIGIN = 'https://seerr.example';
const source = readFileSync(join(__dirname, '../../public/sw.js'), 'utf8');

type Handler = (event: unknown) => void;

interface Shown {
  title: string;
  options: { actions?: { action: string; title: string }[]; body?: string };
}

const loadWorker = (
  cookies: Record<string, string> | undefined,
  { refuse = false } = {}
) => {
  const handlers: Record<string, Handler> = {};
  const sent: Request[] = [];
  const shown: Shown[] = [];
  const opened: string[] = [];
  const jar = cookies ? { ...cookies } : undefined;

  class WorkerRequest extends Request {
    constructor(input: string, init?: RequestInit) {
      super(new URL(input, ORIGIN), init);
    }
  }

  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, handler: Handler) => {
      handlers[type] = handler;
    },
    registration: {
      showNotification: async (title: string, options: Shown['options']) => {
        shown.push({ title, options });
      },
    },
    cookieStore: jar && {
      get: async (name: string) =>
        jar[name] === undefined ? null : { name, value: jar[name] },
    },
  };

  runInNewContext(source, {
    self,
    clients: {
      matchAll: async () => [],
      openWindow: async (url: string) => {
        opened.push(url);
        return null;
      },
    },
    caches: {},
    navigator: {},
    Request: WorkerRequest,
    Response,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    fetch: async (request: Request) => {
      sent.push(request);
      if (request.method === 'GET' && jar && !jar['XSRF-TOKEN']) {
        // CSRF on: any response sets a fresh token.
        jar['XSRF-TOKEN'] = 'fresh-token';
      }
      if (refuse && request.method === 'POST') {
        return new Response(null, { status: 403 });
      }
      return new Response(JSON.stringify({ pending: 0 }), {
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  const tap = async (action: string, data: object = {}) => {
    const waits: Promise<unknown>[] = [];
    handlers.notificationclick({
      action,
      notification: {
        data: { requestId: 7, subject: 'A film', ...data },
        close: () => undefined,
      },
      waitUntil: (promise: Promise<unknown>) => waits.push(promise),
    });
    await Promise.all(waits);
  };

  const push = async (payload: object) => {
    const waits: Promise<unknown>[] = [];
    handlers.push({
      data: { json: () => payload },
      waitUntil: (promise: Promise<unknown>) => waits.push(promise),
    });
    await Promise.all(waits);
  };

  return { tap, push, sent, shown, opened, handlers };
};

const actionOn = (sent: Request[]) =>
  sent.find((request) => request.method === 'POST');

describe('approving from a notification', () => {
  it('sends the CSRF token the server asks for', async () => {
    const worker = loadWorker({ 'XSRF-TOKEN': 'the-token' });

    await worker.tap('approve');

    const post = actionOn(worker.sent);
    assert.equal(post?.url, `${ORIGIN}/api/v1/request/7/approve`);
    assert.equal(post?.headers.get('X-XSRF-TOKEN'), 'the-token');
    assert.equal(worker.shown.length, 0);
  });

  it('gets a token first when there is none yet', async () => {
    const worker = loadWorker({});

    await worker.tap('decline');

    assert.equal(
      actionOn(worker.sent)?.headers.get('X-XSRF-TOKEN'),
      'fresh-token'
    );
  });

  it('still sends the action where cookies cannot be read', async () => {
    // No token needed without CSRF; with it, the server refuses and the user
    // is told to open the app.
    const worker = loadWorker(undefined);

    await worker.tap('approve');

    const post = actionOn(worker.sent);
    assert.equal(post?.url, `${ORIGIN}/api/v1/request/7/approve`);
    assert.equal(post?.headers.get('X-XSRF-TOKEN'), null);
  });
});

describe('opening a notification', () => {
  it('opens the page it names in the app', async () => {
    const worker = loadWorker(undefined);
    await worker.tap('', { actionUrl: '/movie/7' });
    assert.deepEqual(worker.opened, [`${ORIGIN}/movie/7`]);
  });

  it('opens the home page for an address on another site', async () => {
    for (const actionUrl of [
      'https://elsewhere.example.invalid/movie/7',
      '//elsewhere.example.invalid/movie/7',
      'javascript:alert(1)',
    ]) {
      const worker = loadWorker(undefined);
      await worker.tap('', { actionUrl });
      assert.deepEqual(worker.opened, [`${ORIGIN}/`], actionUrl);
    }
  });
});

describe('the words on a request waiting for approval', () => {
  const actionLabels = {
    approve: 'Genehmigen',
    decline: 'Ablehnen',
    approveFailed: 'Nicht genehmigt',
    declineFailed: 'Nicht abgelehnt',
    failedBody: 'Ein Film — öffne Seerr AI und versuche es erneut.',
  };

  it('are the ones the server sent, in the person’s language', async () => {
    const worker = loadWorker({ 'XSRF-TOKEN': 'the-token' });

    await worker.push({
      notificationType: 'MEDIA_PENDING',
      subject: 'Ein Film',
      requestId: 7,
      actionLabels,
    });

    assert.deepEqual(
      // Copied out of the worker's sandbox, whose arrays are its own.
      Array.from(worker.shown[0].options.actions ?? [], (a) => a.title),
      ['Genehmigen', 'Ablehnen']
    );
  });

  it('are English from a server that sends none', async () => {
    const worker = loadWorker({ 'XSRF-TOKEN': 'the-token' });

    await worker.push({
      notificationType: 'MEDIA_PENDING',
      subject: 'A film',
      requestId: 7,
    });

    assert.deepEqual(
      // Copied out of the worker's sandbox, whose arrays are its own.
      Array.from(worker.shown[0].options.actions ?? [], (a) => a.title),
      ['Approve', 'Decline']
    );
  });

  it('say so in the same language when a tap does not go through', async () => {
    const worker = loadWorker({ 'XSRF-TOKEN': 'the-token' }, { refuse: true });

    await worker.tap('approve', { actionLabels });

    assert.equal(worker.shown[0].title, 'Nicht genehmigt');
    assert.equal(worker.shown[0].options.body, actionLabels.failedBody);
  });
});

/* Image cache: a fake Cache API and a server whose responses each test sets. */
const loadImageWorker = () => {
  const handlers: Record<string, Handler> = {};
  // Test-controlled clock: trims are throttled and keep the most recently used.
  let now = Date.now();
  class WorkerDate extends Date {
    static now() {
      return now;
    }
  }
  const stored = new Map<string, Response>();
  const fetched: string[] = [];
  const answer = {
    cacheControl: 'public, max-age=31536000, immutable',
    sentAt: new Date(),
    contentType: 'image/jpeg',
    /** Whether it was redirected (an SSO page in front). */
    redirected: false,
    /** Chunks listed by /sw-precache.json. */
    precache: [] as string[],
  };

  class WorkerRequest extends Request {
    constructor(input: string, init?: RequestInit) {
      super(new URL(input, ORIGIN), init);
    }
  }

  // Resolve paths against the worker's origin, as the Cache API does.
  const urlOf = (request: Request | string) =>
    typeof request === 'string' ? new URL(request, ORIGIN).href : request.url;
  const cache = {
    match: async (request: Request) => stored.get(urlOf(request))?.clone(),
    put: async (request: Request, response: Response) => {
      stored.set(urlOf(request), response);
    },
    keys: async () => [...stored.keys()].map((url) => new Request(url)),
    delete: async (request: Request) => stored.delete(urlOf(request)),
  };

  runInNewContext(source, {
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type: string, handler: Handler) => {
        handlers[type] = handler;
      },
    },
    clients: { matchAll: async () => [], openWindow: async () => null },
    caches: { open: async () => cache },
    navigator: {},
    Request: WorkerRequest,
    Response,
    URL,
    Date: WorkerDate,
    AbortController,
    setTimeout,
    clearTimeout,
    fetch: async (request: Request | string) => {
      const path = new URL(urlOf(request)).pathname;
      if (path === '/sw-precache.json') {
        return new Response(JSON.stringify({ files: answer.precache }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }
      fetched.push(path);
      const html = /\bpage\b/.test(path) || answer.contentType === 'text/html';
      const response = new Response(
        html ? '<html>Sign in</html>' : new Uint8Array([0xff, 0xd8]),
        {
          headers: {
            'Content-Type': html ? 'text/html' : answer.contentType,
            'Cache-Control': answer.cacheControl,
            Date: answer.sentAt.toUTCString(),
          },
        }
      );
      Object.defineProperty(response, 'redirected', {
        value: html || answer.redirected,
      });
      return response;
    },
  });

  /** Fetches an image as the page would; resolves once stored. */
  const view = async (path: string) => {
    let response: Promise<Response> | undefined;
    const waits: Promise<unknown>[] = [];
    handlers.fetch({
      request: new WorkerRequest(path),
      respondWith: (promise: Promise<Response>) => {
        response = promise;
      },
      waitUntil: (promise: Promise<unknown>) => waits.push(promise),
    });
    const shown = await response;
    await Promise.all(waits);
    return shown;
  };

  /** Sends PRECACHE_ROUTES as a settled page would. */
  const precache = async () => {
    const waits: Promise<unknown>[] = [];
    handlers.message({
      data: { type: 'PRECACHE_ROUTES' },
      waitUntil: (promise: Promise<unknown>) => waits.push(promise),
    });
    await Promise.all(waits);
  };

  const wait = (ms: number) => {
    now += ms;
  };

  return { view, precache, fetched, answer, stored, wait };
};

describe('images kept on the device', () => {
  const HOUR_AGO = () => new Date(Date.now() - 60 * 60 * 1000);

  it('are kept for good when they never change', async () => {
    const worker = loadImageWorker();
    worker.answer.sentAt = HOUR_AGO();
    const poster = '/imageproxy/tmdb/t/p/w300_and_h450_face/a.jpg';
    await worker.view(poster);
    await worker.view(poster);
    assert.deepEqual(worker.fetched, [poster]);
  });

  it('are shown once more when out of date, and fetched again for next time', async () => {
    const worker = loadImageWorker();
    const cover =
      '/imageproxy/caa/release-group/7e41c0d8-5b29-3f6c-b8a4-91d6e2f07a35/front-500';
    worker.answer.cacheControl = 'public, max-age=60';
    worker.answer.sentAt = HOUR_AGO();
    await worker.view(cover);

    worker.answer.sentAt = new Date();
    const shown = await worker.view(cover);
    assert.equal(shown?.status, 200, 'the copy it had, at once');
    assert.equal(worker.fetched.length, 2, 'and a fresh one fetched');

    await worker.view(cover);
    assert.equal(worker.fetched.length, 2, 'which is kept while fresh');
  });

  it('are kept for a long browse, then the least used make room', async () => {
    // One Discover trip stores about 160 images; several trips must fit.
    const worker = loadImageWorker();
    const poster = (n: number) =>
      `/imageproxy/tmdb/t/p/w300_and_h450_face/${n}.jpg?f=avif`;
    for (let n = 0; n < 1000; n++) {
      worker.wait(6000);
      await worker.view(poster(n));
    }
    assert.equal(worker.stored.size, 1000, 'all of them kept');

    worker.wait(6000);
    await worker.view(poster(0));
    worker.wait(6000);
    await worker.view(poster(1000));
    assert.equal(worker.stored.size, 1000, 'no more than that');
    assert.ok(worker.stored.has(`${ORIGIN}${poster(0)}`), 'seen again, kept');
    assert.ok(!worker.stored.has(`${ORIGIN}${poster(1)}`), 'least used, gone');
    assert.equal(worker.fetched.length, 1001, 'each fetched once');
  });

  it('are never kept when the server says not to', async () => {
    const worker = loadImageWorker();
    worker.answer.cacheControl = 'no-store';
    const converting = '/imageproxy/tmdb/t/p/w1280/b.jpg?f=avif';
    await worker.view(converting);
    await worker.view(converting);
    assert.equal(worker.fetched.length, 2);
  });
});

describe('what the worker never keeps', () => {
  it('a sign-in page answered in a poster’s place', async () => {
    // An expired proxy SSO session redirects every request to its own page.
    const worker = loadImageWorker();
    worker.answer.contentType = 'text/html';
    const poster = '/imageproxy/tmdb/t/p/w300_and_h450_face/a.jpg';
    await worker.view(poster);
    await worker.view(poster);
    assert.equal(worker.fetched.length, 2, 'asked again each time');

    worker.answer.contentType = 'image/jpeg';
    await worker.view(poster);
    await worker.view(poster);
    assert.equal(worker.fetched.length, 3, 'the real poster is kept');
  });

  it('a picture that came by way of a redirect', async () => {
    const worker = loadImageWorker();
    worker.answer.redirected = true;
    const poster = '/imageproxy/tmdb/t/p/w300_and_h450_face/b.jpg';
    await worker.view(poster);
    await worker.view(poster);
    assert.equal(worker.fetched.length, 2);
  });

  it('a page in place of the app’s code, nor serves one kept before', async () => {
    const worker = loadImageWorker();
    const chunk = '/_next/static/chunks/page-abc.js';
    await worker.view(chunk);
    await worker.view(chunk);
    assert.equal(worker.fetched.length, 2);

    // A copy from an earlier worker is dropped and refetched.
    const kept = '/_next/static/chunks/main-abc.js';
    worker.stored.set(
      `${ORIGIN}${kept}`,
      new Response('<html>Sign in</html>', {
        headers: { 'Content-Type': 'text/html' },
      })
    );
    worker.answer.contentType = 'application/javascript';
    const shown = await worker.view(kept);
    assert.equal(shown?.headers.get('Content-Type'), 'application/javascript');
    assert.deepEqual(worker.fetched.slice(2), [kept]);
  });

  it('a page among the code it fetches ahead', async () => {
    const worker = loadImageWorker();
    worker.answer.contentType = 'application/javascript';
    worker.answer.precache = [
      '/_next/static/chunks/main-abc.js',
      '/_next/static/chunks/page-def.js',
    ];
    await worker.precache();
    assert.deepEqual(
      [...worker.stored.keys()],
      [`${ORIGIN}/_next/static/chunks/main-abc.js`]
    );
  });
});

describe('a push that is not what Seerr sends', () => {
  it('still shows a notification, with its text', async () => {
    const worker = loadWorker({});
    const waits: Promise<unknown>[] = [];
    worker.handlers.push({
      data: {
        json: () => {
          throw new SyntaxError('Unexpected token');
        },
        text: () => 'Something arrived',
      },
      waitUntil: (promise: Promise<unknown>) => waits.push(promise),
    });
    await Promise.all(waits);
    assert.equal(worker.shown.length, 1);
    assert.equal(worker.shown[0].title, 'Seerr AI');
    assert.equal(worker.shown[0].options.body, 'Something arrived');
  });
});

/*
 * Per-user Discover rows: caches that record clears, and a server that
 * answers everything (a page, or a redirect).
 */
const loadSessionWorker = () => {
  const handlers: Record<string, Handler> = {};
  const deleted: string[] = [];
  const cache = {
    match: async () => undefined,
    put: async () => undefined,
    keys: async () => [],
    delete: async () => true,
  };

  class WorkerRequest extends Request {
    constructor(input: string, init?: RequestInit) {
      super(new URL(input, ORIGIN), init);
    }
  }

  runInNewContext(source, {
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type: string, handler: Handler) => {
        handlers[type] = handler;
      },
    },
    clients: { matchAll: async () => [], openWindow: async () => null },
    caches: {
      open: async () => cache,
      delete: async (name: string) => {
        deleted.push(name);
        return true;
      },
    },
    navigator: {},
    Request: WorkerRequest,
    Response,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    fetch: async (request: Request) =>
      /\/(sign-in|link)$/.test(new URL(request.url).pathname)
        ? // Navigations leave redirects to the browser.
          Object.defineProperty(new Response(null, { status: 200 }), 'type', {
            value: 'opaqueredirect',
          })
        : new Response('<html></html>', {
            headers: { 'Content-Type': 'text/html' },
          }),
  });

  /** A navigation (GET) or an API call (POST). */
  const go = async (path: string, method: 'GET' | 'POST' = 'GET') => {
    const request = new WorkerRequest(path, { method });
    if (method === 'GET') {
      // Node can't construct a Request with mode "navigate".
      Object.defineProperty(request, 'mode', { value: 'navigate' });
    }
    let response: Promise<Response> | undefined;
    handlers.fetch({
      request,
      respondWith: (promise: Promise<Response>) => {
        response = promise;
      },
      waitUntil: () => undefined,
      preloadResponse: Promise.resolve(undefined),
    });
    await response;
    const emptied = deleted.includes('discover-v3');
    deleted.length = 0;
    return emptied;
  };

  return { go };
};

describe('Discover rows after a sign-in or sign-out', () => {
  it('are emptied when someone signs in or out', async () => {
    const worker = loadSessionWorker();
    for (const path of [
      '/api/v1/auth/local',
      '/api/v1/auth/plex',
      '/api/v1/auth/jellyfin',
      '/api/v1/auth/passkey/login',
      '/api/v1/auth/silo',
      '/api/v1/auth/silo/device/check',
      '/api/v1/auth/logout',
    ]) {
      assert.equal(await worker.go(path, 'POST'), true, path);
    }
  });

  it('are emptied on the way to and back from a single sign-on provider', async () => {
    const worker = loadSessionWorker();
    for (const path of [
      '/api/v1/auth/oidc/authentik/sign-in?redirect=%2F',
      '/api/v1/auth/oidc/authentik/link',
      '/api/v1/auth/oidc/authentik/callback?code=c&state=s',
      '/api/v1/auth/oidc/pocket-id-2/callback?error=access_denied',
    ]) {
      assert.equal(await worker.go(path), true, path);
    }
  });

  it('are kept for any other page', async () => {
    const worker = loadSessionWorker();
    for (const path of [
      '/',
      '/login?sso=no-account&provider=authentik',
      '/api/v1/auth/oidc/authentik/callback/extra',
      '/profile/settings/linked-accounts?sso=linked&provider=authentik',
    ]) {
      assert.equal(await worker.go(path), false, path);
    }
  });
});

/* Discover rows: a fake cache and a server whose response (or outage) each test sets. */
const loadRowWorker = () => {
  const handlers: Record<string, Handler> = {};
  const stored = new Map<string, Response>();
  const server = { rows: 1, offline: false };
  const urlOf = (request: Request | string) =>
    typeof request === 'string' ? new URL(request, ORIGIN).href : request.url;
  const cache = {
    match: async (request: Request) => stored.get(urlOf(request))?.clone(),
    put: async (request: Request, response: Response) => {
      stored.set(urlOf(request), response);
    },
    keys: async () => [...stored.keys()].map((url) => new Request(url)),
    delete: async (request: Request) => stored.delete(urlOf(request)),
  };

  class WorkerRequest extends Request {
    constructor(input: string, init?: RequestInit) {
      super(new URL(input, ORIGIN), init);
    }
  }

  runInNewContext(source, {
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type: string, handler: Handler) => {
        handlers[type] = handler;
      },
    },
    clients: { matchAll: async () => [], openWindow: async () => null },
    caches: { open: async () => cache },
    navigator: {},
    Request: WorkerRequest,
    Response,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    fetch: async () => {
      if (server.offline) throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify({ results: server.rows }), {
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  /** Fetches a row as the page would; resolves once stored. */
  const row = async (path: string) => {
    let response: Promise<Response> | undefined;
    const waits: Promise<unknown>[] = [];
    handlers.fetch({
      request: new WorkerRequest(path),
      respondWith: (promise: Promise<Response>) => {
        response = promise;
      },
      waitUntil: (promise: Promise<unknown>) => waits.push(promise),
    });
    const shown = await (await response!).json();
    await Promise.all(waits);
    return shown.results;
  };

  return { row, server };
};

describe('Discover rows kept on the device', () => {
  it('show someone’s own music as it is now, requested in the background', async () => {
    const worker = loadRowWorker();
    const yours = '/api/v1/discover/music/your-requests?page=1';
    assert.equal(await worker.row(yours), 1);
    // A playlist import added more server-side, with no page call.
    worker.server.rows = 2;
    assert.equal(await worker.row(yours), 2);
    // Offline: the last copy.
    worker.server.offline = true;
    assert.equal(await worker.row(yours), 2);
  });

  it('show other rows from the device first, fetched again for next time', async () => {
    const worker = loadRowWorker();
    // Rows derived from music requests are cached like the rest.
    const like = '/api/v1/discover/music/artists-like-yours?page=1';
    assert.equal(await worker.row(like), 1);
    worker.server.rows = 2;
    assert.equal(await worker.row(like), 1);
    worker.server.rows = 1;
    const top = '/api/v1/discover/music/top-songs?page=1';
    assert.equal(await worker.row(top), 1);
    worker.server.rows = 2;
    assert.equal(await worker.row(top), 1);
    assert.equal(await worker.row(top), 2);
  });
});

describe('the offline page', () => {
  it('keeps its script with it and serves that copy while the server is away', async () => {
    const handlers: Record<string, Handler> = {};
    const stored = new Map<string, Response>();
    const keyOf = (request: Request | string) =>
      typeof request === 'string' ? request : new URL(request.url).pathname;
    const cache = {
      addAll: async (requests: Request[]) => {
        for (const request of requests) {
          stored.set(keyOf(request), new Response(`stored ${keyOf(request)}`));
        }
      },
      match: async (request: Request | string) =>
        stored.get(keyOf(request))?.clone(),
    };
    let online = true;

    class WorkerRequest extends Request {
      constructor(input: string, init?: RequestInit) {
        super(new URL(input, ORIGIN), init);
      }
    }

    runInNewContext(source, {
      self: {
        location: { origin: ORIGIN },
        addEventListener: (type: string, handler: Handler) => {
          handlers[type] = handler;
        },
        skipWaiting: () => undefined,
      },
      clients: { matchAll: async () => [], openWindow: async () => null },
      caches: { open: async () => cache },
      navigator: {},
      Request: WorkerRequest,
      Response,
      URL,
      AbortController,
      setTimeout,
      clearTimeout,
      fetch: async () => {
        if (!online) throw new TypeError('Failed to fetch');
        return new Response('from the server');
      },
    });

    let installed: Promise<unknown> | undefined;
    handlers.install({
      waitUntil: (promise: Promise<unknown>) => {
        installed = promise;
      },
    });
    await installed;
    assert.deepEqual([...stored.keys()].sort(), [
      '/offline.html',
      '/offline.js',
    ]);

    online = false;
    let response: Promise<Response> | undefined;
    handlers.fetch({
      request: new WorkerRequest('/offline.js'),
      respondWith: (promise: Promise<Response>) => {
        response = promise;
      },
      waitUntil: () => undefined,
    });
    assert.equal(await (await response!).text(), 'stored /offline.js');
  });
});
