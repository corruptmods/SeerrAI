import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { skipFailedPage } from './skipFailedPage';

const failure = (status: number) =>
  Object.assign(new Error(`status ${status}`), { response: { status } });

/** A list of 9 pages, some of which fail. */
const list = (fails: Record<number, number>, recovers: number[] = []) => {
  const pageOf = (url: string) => Number(url);
  const page = (n: number) => ({
    page: n,
    totalPages: 9,
    totalResults: 180,
    results: [n],
  });
  const read = async (url: string) => {
    const status = fails[pageOf(url)];
    if (status) throw failure(status);
    return page(pageOf(url));
  };
  const again = async (url: string) =>
    recovers.includes(pageOf(url)) ? page(pageOf(url)) : read(url);
  return skipFailedPage(read, again, pageOf);
};

describe('a page of a list that keeps failing', () => {
  it('is passed over, and the list goes on', async () => {
    const read = list({ 2: 500, 4: 503 });
    await read('1');
    assert.deepEqual(await read('2'), {
      page: 2,
      totalPages: 9,
      totalResults: 180,
      results: [],
    });
    assert.deepEqual((await read('3')).results, [3]);
    assert.deepEqual((await read('4')).results, []);
  });

  it('is kept when it answers the second time', async () => {
    const read = list({ 2: 500 }, [2]);
    await read('1');
    assert.deepEqual((await read('2')).results, [2]);
  });

  it('still counts as the list failing when it is the first, or the next fails too', async () => {
    await assert.rejects(list({ 1: 500 })('1'), /status 500/);
    const read = list({ 2: 500, 3: 502 });
    await read('1');
    await read('2');
    await assert.rejects(read('3'), /status 502/);
  });

  it('still fails when the server says the request is wrong', async () => {
    const read = list({ 2: 403 });
    await read('1');
    await assert.rejects(read('2'), /status 403/);
  });
});
