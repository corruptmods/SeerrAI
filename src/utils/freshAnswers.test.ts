import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { FRESH_MS, FreshAnswers, KEEP_MS, WAIT_MS } from './freshAnswers';

const ROW = '/api/v1/discover/trending?page=1';
const ROW_2 = '/api/v1/discover/trending?page=2';
const COUNT = '/api/v1/request/count';

describe('answers kept from earlier pages', () => {
  let now: number;
  let version: number;
  let asked: string[];
  let slow: Promise<void> | undefined;
  let cache: Map<string, { data?: unknown }>;
  let answers: FreshAnswers;

  /** As swr does: reads it for the page, then keeps it. */
  const show = async (page: string, url: string) => {
    const data = await answers.readFor(page, url);
    cache.set(url, { data });
    return data;
  };

  beforeEach(() => {
    now = 1_000_000;
    version = 1;
    asked = [];
    slow = undefined;
    cache = new Map();
    answers = new FreshAnswers(
      async (url) => {
        asked.push(url);
        const answer = `${url} v${version}`;
        await slow;
        return answer;
      },
      () => now
    );
    answers.keepIn({ cache, put: (key, data) => cache.set(key, { data }) });
  });

  it('opens a page again with the latest, asked for once', async () => {
    await show('/', ROW);
    await show('/', ROW_2);
    cache.set(`$inf$${ROW}`, { data: [`${ROW} v1`, `${ROW_2} v1`] });
    now += FRESH_MS + 1;
    version = 2;
    asked = [];

    await answers.open('/');
    assert.equal(cache.get(ROW)?.data, `${ROW} v2`);
    assert.deepEqual(cache.get(`$inf$${ROW}`)?.data, [
      `${ROW} v2`,
      `${ROW_2} v2`,
    ]);
    assert.equal(await show('/', ROW), `${ROW} v2`);
    assert.deepEqual(asked, [ROW, ROW_2]);
  });

  it('keeps showing what it had when the server is slow', async () => {
    await show('/', ROW);
    now += FRESH_MS + 1;
    version = 2;
    let answer = () => {};
    slow = new Promise((done) => (answer = done));

    await answers.open('/', 5);
    answers.dropOld();
    assert.equal(cache.get(ROW)?.data, `${ROW} v1`);
    answer();
    await new Promise((done) => setTimeout(done));
    assert.equal(cache.get(ROW)?.data, `${ROW} v2`);
  });

  it("doesn't use what was asked for before a change", async () => {
    await show('/', ROW);
    now += FRESH_MS + 1;
    let answer = () => {};
    slow = new Promise((done) => (answer = done));
    await answers.open('/', 0);
    answers.changed();
    version = 2;
    answer();
    assert.equal(await show('/', ROW), `${ROW} v2`);
  });

  it('reads a page again after a change, however recent it is', async () => {
    await show('/', ROW);
    now += 1000;
    answers.changed();
    now += 1000;
    version = 2;
    await answers.open('/');
    assert.equal(cache.get(ROW)?.data, `${ROW} v2`);
  });

  it("doesn't wait for a title's extras", async () => {
    await show('/movie/7', '/api/v1/movie/7');
    await show('/movie/7', '/api/v1/movie/7/ratings');
    now += FRESH_MS / 2;
    slow = new Promise(() => {});
    const opened = answers.open('/movie/7', 10_000).then(() => 'open');
    const later = new Promise((done) => setTimeout(done, 50, 'waiting'));
    assert.equal(await Promise.race([opened, later]), 'open');
  });

  it('reads an album with its tracks, and an artist with their albums', async () => {
    const id = '7e41c0d8-5b29-3f6c-b8a4-91d6e2f07a35';
    await answers.open(`/music/album/${id}`);
    await answers.open(`/music/artist/${id}`);
    assert.deepEqual(asked, [
      `/api/v1/music/album/${id}`,
      `/api/v1/music/album/${id}/tracks`,
      `/api/v1/music/artist/${id}`,
      `/api/v1/music/artist/${id}/albums?page=1`,
    ]);
  });

  it('reads a title ahead of its first visit, and nothing just read', async () => {
    await answers.open('/movie/7?from=home');
    assert.deepEqual(asked, []);
    await answers.open('/movie/7');
    await answers.open('/movie/7');
    await show('/movie/7', '/api/v1/movie/7');
    await answers.open('/movie/7');
    assert.deepEqual(asked, ['/api/v1/movie/7']);
  });

  it('lets go of what is too old, and of everything for someone else', async () => {
    await show('/', ROW);
    await show('/', COUNT);
    cache.set('/api/v1/settings/public', {});
    now += KEEP_MS;
    answers.dropOld();
    assert.equal(cache.size, 3);
    now += 1;
    answers.dropOld();
    assert.deepEqual([...cache.keys()], [COUNT, '/api/v1/settings/public']);

    answers.forget();
    assert.deepEqual([...cache.keys()], ['/api/v1/settings/public']);
    asked = [];
    await answers.open('/');
    assert.deepEqual(asked, []);
  });

  it("doesn't wait for what took too long last time", async () => {
    let done = () => undefined as void;
    slow = new Promise((resolve) => {
      done = resolve;
    });
    const first = show('/', ROW);
    now += WAIT_MS + 1;
    done();
    await first;
    now += FRESH_MS + 1;
    asked = [];
    // Never answered: waiting for it would hold the page the whole time.
    slow = new Promise(() => undefined);

    const started = performance.now();
    await answers.open('/');

    assert.deepEqual(asked, [ROW]);
    assert.ok(performance.now() - started < WAIT_MS / 2);
  });
});
