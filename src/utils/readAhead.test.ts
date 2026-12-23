import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readAhead } from './readAhead';

describe('readAhead', () => {
  it('starts the later pages with the first, and reads each once', async () => {
    const asked: string[] = [];
    const read = readAhead(
      async (url: string) => {
        asked.push(url);
        return url;
      },
      (url) => (url === 'list?1' ? ['list?2', 'list?3'] : [])
    );
    const first = read('list?1');
    assert.deepEqual([...asked].sort(), ['list?1', 'list?2', 'list?3']);
    assert.equal(await first, 'list?1');
    assert.equal(await read('list?2'), 'list?2');
    assert.equal(asked.length, 3);
    // Asked for again later: read again.
    await read('list?2');
    assert.equal(asked.length, 4);
  });

  it('passes on a failure only to who asks for that page', async () => {
    const read = readAhead(
      async (url: string) => {
        if (url === '2') throw new Error('unreachable');
        return url;
      },
      (url) => (url === '1' ? ['2'] : [])
    );
    assert.equal(await read('1'), '1');
    await assert.rejects(read('2'), /unreachable/);
  });
});
