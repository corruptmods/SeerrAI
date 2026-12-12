import AppleChartsAPI, { forgetLastCharts } from '@server/api/applecharts';
import cacheManager from '@server/lib/cache';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { createServer } from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';

/*
 * Apple's chart feed answers 502 now and then. The last chart it gave is
 * served meanwhile, rather than no chart.
 */

let server: Server;
let base: string;
let answer: number;

const chart = {
  feed: {
    results: [{ id: '1', name: 'Lantern Song', artistName: 'Harbour Lights' }],
  },
};

before(async () => {
  server = createServer((_req, res) => {
    res.statusCode = answer;
    res.setHeader('Content-Type', 'application/json');
    res.end(answer === 200 ? JSON.stringify(chart) : '{}');
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});

after(() => server.close());

beforeEach(() => {
  forgetLastCharts();
  cacheManager.getCache('applecharts').flush();
});

describe("Apple's charts", () => {
  it('serve the last chart while the feed fails', async () => {
    answer = 200;
    const first = await new AppleChartsAPI(base).mostPlayed('gb', 'songs');
    assert.deepEqual(
      first.map((e) => e.name),
      ['Lantern Song']
    );

    // Past the cache, Apple fails.
    cacheManager.getCache('applecharts').flush();
    answer = 502;
    const again = await new AppleChartsAPI(base).mostPlayed('gb', 'songs');
    assert.deepEqual(again, first);
  });

  it('still fail with no chart to fall back on', async () => {
    answer = 502;
    await assert.rejects(
      new AppleChartsAPI(base).mostPlayed('gb', 'albums'),
      /502/
    );
  });
});
