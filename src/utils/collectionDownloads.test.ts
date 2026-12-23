import type { Collection } from '@server/models/Collection';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { collectionDownloads } from './collectionDownloads';

const film = (title: string, ...downloads: string[]) =>
  ({
    title,
    mediaInfo: { downloadStatus: downloads.map((id) => ({ title: id })) },
  }) as unknown as Collection['parts'][number];

describe('collectionDownloads', () => {
  it('names the film of every download, also when one has two', () => {
    const { downloadStatus, titles, titles4k } = collectionDownloads([
      film('Harbour Lights', 'a', 'b'),
      film('Lantern Song'),
      film('Glasswing', 'c'),
    ]);
    assert.deepEqual(
      downloadStatus?.map((item) => item.title),
      ['a', 'b', 'c']
    );
    assert.deepEqual(titles, ['Harbour Lights', 'Harbour Lights', 'Glasswing']);
    assert.deepEqual(titles4k, []);
  });

  it('has none before the collection loads', () => {
    assert.equal(collectionDownloads(undefined).downloadStatus, undefined);
  });
});
