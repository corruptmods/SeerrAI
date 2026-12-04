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
/** Answers in turn for the next requests, then 200. */
let answers: { status: number; headers?: Record<string, string> }[];
let waits: number[];

before(async () => {
  server = createServer((req, res) => {
    seen.push({ path: req.url ?? '', headers: req.headers });
    const next = answers.shift();
    if (next && next.status !== 200) {
      res.writeHead(next.status, next.headers).end();
      return;
    }
    const url = new URL(req.url ?? '', 'http://x');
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
});
