import { ArchiveOrgAPI, ArchiveUnavailable } from '@server/api/archiveorg';
import assert from 'node:assert/strict';
import type { IncomingHttpHeaders, Server } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';

/*
 * archive.org's client against a stand-in archive.org: what it asks, that
 * it sends nothing about the server or its users, and that it waits when
 * asked to slow down (429) or archive.org struggles (5xx).
 */

let server: Server;
let base: string;
let seen: { path: string; headers: IncomingHttpHeaders }[];
/**
 * Answers in turn for the next requests, then 200; status 0 drops the
 * connection, and `body` answers 200 with it.
 */
let answers: {
  status: number;
  headers?: Record<string, string>;
  body?: unknown;
}[];
let waits: number[];
let inFlight = 0;
let mostInFlight = 0;

before(async () => {
  server = createServer((req, res) => {
    seen.push({ path: req.url ?? '', headers: req.headers });
    const next = answers.shift();
    if (next?.status === 0) {
      req.socket.destroy();
      return;
    }
    if (next?.body !== undefined) {
      res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify(next.body));
      return;
    }
    if (next && next.status !== 200) {
      res.writeHead(next.status, next.headers).end();
      return;
    }
    const url = new URL(req.url ?? '', 'http://x');
    if (url.pathname.startsWith('/metadata/slow_')) {
      inFlight += 1;
      mostInFlight = Math.max(mostInFlight, inFlight);
      setTimeout(() => {
        inFlight -= 1;
        res
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ metadata: {}, files: [] }));
      }, 15);
      return;
    }
    if (url.pathname.startsWith('/metadata/any_')) {
      res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(
          JSON.stringify({ metadata: { title: 'Lantern Song' }, files: [] })
        );
      return;
    }
    if (url.pathname === '/advancedsearch.php') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          responseHeader: { status: 0 },
          response: {
            numFound: 1,
            start: 0,
            docs: [{ identifier: 'glasswing_1931', title: 'Glasswing' }, {}],
          },
        })
      );
      return;
    }
    if (url.pathname === '/metadata/glasswing_1931') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          metadata: { identifier: 'glasswing_1931' },
          files: [],
        })
      );
      return;
    }
    if (
      url.pathname === '/download/glasswing_1931/glasswing_1931_archive.torrent'
    ) {
      res
        .writeHead(200, { 'Content-Type': 'application/x-bittorrent' })
        .end(Buffer.from('d4:infod4:name3:abcee'));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => server.close());

beforeEach(() => {
  seen = [];
  answers = [];
  waits = [];
  inFlight = 0;
  mostInFlight = 0;
});

const client = () =>
  new ArchiveOrgAPI({
    baseUrl: base,
    spacingMs: 0,
    wait: async (ms) => {
      waits.push(ms);
    },
  });

describe('archive.org client', () => {
  it('searches with Advanced Search, sending only a Seerr AI user agent', async () => {
    const api = client();
    const docs = await api.search(
      'title:("Glasswing") AND mediatype:(movies)',
      10
    );
    assert.deepEqual(docs, [
      { identifier: 'glasswing_1931', title: 'Glasswing' },
    ]);
    const asked = new URL(seen[0].path, 'http://x');
    assert.equal(asked.pathname, '/advancedsearch.php');
    assert.equal(
      asked.searchParams.get('q'),
      'title:("Glasswing") AND mediatype:(movies)'
    );
    assert.equal(asked.searchParams.get('fl[0]'), 'identifier');
    assert.equal(asked.searchParams.get('fl[7]'), 'licenseurl');
    assert.equal(asked.searchParams.get('fl[10]'), 'downloads');
    assert.equal(asked.searchParams.get('rows'), '10');
    assert.equal(asked.searchParams.get('output'), 'json');
    const headers = seen[0].headers;
    assert.match(headers['user-agent'] ?? '', /^SeerrAI\//);
    assert.equal(headers.cookie, undefined);
    assert.equal(headers.authorization, undefined);
  });

  it('reuses a search and an item for a while', async () => {
    const api = client();
    await api.search('q');
    await api.search('q');
    await api.metadata('glasswing_1931');
    await api.metadata('glasswing_1931');
    assert.equal(seen.length, 2);
  });

  it('fetches an item’s torrent', async () => {
    const data = await client().torrent('glasswing_1931');
    assert.equal(data.toString(), 'd4:infod4:name3:abcee');
    assert.equal(
      seen[0].path,
      '/download/glasswing_1931/glasswing_1931_archive.torrent'
    );
  });

  it('waits as long as a 429 asks before trying again', async () => {
    answers = [{ status: 429, headers: { 'Retry-After': '7' } }];
    const api = client();
    await api.metadata('glasswing_1931');
    assert.equal(seen.length, 2);
    assert.ok(
      waits.some((ms) => ms > 6000 && ms <= 7000),
      String(waits)
    );
  });

  it('backs off further on each 5xx, then gives up and says so', async () => {
    answers = [
      { status: 503 },
      { status: 502 },
      { status: 500 },
      { status: 503 },
    ];
    const api = client();
    await assert.rejects(api.metadata('glasswing_1931'), ArchiveUnavailable);
    assert.equal(seen.length, 4, 'the first try and three retries');
    const grows = waits.filter((ms) => ms > 1000);
    assert.equal(grows.length, 3);
    assert.ok(grows[0] < grows[1] && grows[1] < grows[2], String(grows));
  });

  it('does not retry a plain 404', async () => {
    await assert.rejects(client().torrent('nothing_here'));
    assert.equal(seen.length, 1);
  });

  it('waits at most a minute for a request, then leaves archive.org alone', async () => {
    answers = [
      { status: 429, headers: { 'Retry-After': '120' } },
      { status: 429, headers: { 'Retry-After': '120' } },
    ];
    const api = client();
    await assert.rejects(api.metadata('glasswing_1931'), ArchiveUnavailable);
    assert.equal(seen.length, 2, 'one retry, after a capped wait');
    assert.ok(Math.max(...waits) <= 60_000, String(waits));
    assert.ok(api.restingUntil());
    // Every request now fails at once, without asking archive.org.
    await assert.rejects(api.search('q'), /resting until/);
    await assert.rejects(api.torrent('glasswing_1931'), ArchiveUnavailable);
    assert.equal(seen.length, 2);
    // Until the rest is over.
    api.forget();
    await api.metadata('glasswing_1931');
    assert.equal(seen.length, 3);
  });

  it('retries a dropped connection a couple of times, then gives up', async () => {
    answers = [{ status: 0 }, { status: 0 }, { status: 0 }];
    const api = client();
    await assert.rejects(
      api.metadata('glasswing_1931'),
      (e: unknown) =>
        e instanceof ArchiveUnavailable &&
        /could not be reached/.test(e.message)
    );
    assert.equal(seen.length, 3);
    // Once back, a dropped connection is retried and goes through.
    const other = client();
    answers = [{ status: 0 }];
    await other.metadata('glasswing_1931');
    assert.equal(seen.length, 5);
  });

  it('leaves archive.org alone only when several different requests fail', async () => {
    const fails = (n: number) =>
      Array.from({ length: n }, () => ({ status: 503 }));
    const api = client();
    // One item's trouble is that item's.
    answers = fails(4);
    await assert.rejects(api.metadata('slow_a'), ArchiveUnavailable);
    assert.equal(api.restingUntil(), null);
    answers = fails(4);
    await assert.rejects(api.metadata('slow_a'), ArchiveUnavailable);
    assert.equal(api.restingUntil(), null, 'the same item again');
    answers = fails(4);
    await assert.rejects(api.metadata('slow_b'), ArchiveUnavailable);
    assert.equal(api.restingUntil(), null);
    // A third different request in a row: archive.org itself is struggling.
    answers = fails(4);
    await assert.rejects(
      api.metadata('slow_c'),
      (e: unknown) => e instanceof ArchiveUnavailable && !!e.until
    );
    assert.ok(api.restingUntil());
    // A success in between starts the count again.
    const other = client();
    answers = fails(4);
    await assert.rejects(other.metadata('slow_a'), ArchiveUnavailable);
    await other.metadata('slow_x');
    answers = fails(4);
    await assert.rejects(other.metadata('slow_b'), ArchiveUnavailable);
    answers = fails(4);
    await assert.rejects(other.metadata('slow_c'), ArchiveUnavailable);
    assert.equal(other.restingUntil(), null);
  });

  it('still fetches an approved torrent while archive.org rests from searches', async () => {
    answers = [
      { status: 429, headers: { 'Retry-After': '120' } },
      { status: 429, headers: { 'Retry-After': '120' } },
    ];
    const api = client();
    await assert.rejects(api.search('q'), ArchiveUnavailable);
    assert.ok(api.restingUntil());
    await assert.rejects(api.torrent('glasswing_1931'), /resting until/);
    const data = await api.torrent('glasswing_1931', { duringRest: true });
    assert.equal(data.toString(), 'd4:infod4:name3:abcee');
  });

  it('never has more than two requests out at once', async () => {
    const api = client();
    await Promise.all(
      Array.from({ length: 7 }, (_, i) => api.metadata(`slow_${i}`))
    );
    assert.equal(seen.length, 7);
    assert.equal(mostInFlight, 2);
  });

  it('does not keep a search answer that is an error', async () => {
    answers = [{ status: 200, body: { error: 'Bad query' } }];
    const api = client();
    await assert.rejects(api.search('q'), /Bad query/);
    assert.equal((await api.search('q')).length, 1);
    assert.equal(seen.length, 2);
    // An error answer leaves archive.org asked as usual.
    assert.equal(api.restingUntil(), null);
  });

  it('keeps a bounded number of answers, dropping the least used', async () => {
    const api = client();
    await api.metadata('any_0');
    for (let i = 1; i <= 220; i++) await api.metadata(`any_${i}`);
    assert.equal(api.cacheUse().entries, 200);
    assert.ok(api.cacheUse().bytes > 0);
    const asked = seen.length;
    // The newest are kept; the first was dropped.
    await api.metadata('any_220');
    assert.equal(seen.length, asked);
    await api.metadata('any_0');
    assert.equal(seen.length, asked + 1);
  });
});
