import { ArchiveOrgAPI, useArchiveOrg } from '@server/api/archiveorg';
import { createHash } from 'node:crypto';
import type { Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

// A local archive.org for tests: Advanced Search, the Metadata API and item
// torrents for one invented film ("Glasswing", 1931) and one unrelated item,
// recording every path asked for. While started, Backfill's shared client
// talks to it, without waiting between requests.

const MB = 1024 ** 2;

/** Bencodes a value, as a .torrent is written. */
export const ben = (value: unknown): Buffer => {
  if (typeof value === 'number') return Buffer.from(`i${value}e`);
  if (typeof value === 'string' || Buffer.isBuffer(value)) {
    const b = Buffer.isBuffer(value) ? value : Buffer.from(value);
    return Buffer.concat([Buffer.from(`${b.length}:`), b]);
  }
  if (Array.isArray(value)) {
    return Buffer.concat([
      Buffer.from('l'),
      ...value.map(ben),
      Buffer.from('e'),
    ]);
  }
  const dict = value as Record<string, unknown>;
  return Buffer.concat([
    Buffer.from('d'),
    ...Object.keys(dict)
      .sort()
      .flatMap((k) => [ben(k), ben(dict[k])]),
    Buffer.from('e'),
  ]);
};

/** The film item's torrent, as archive.org makes them: one folder. */
export const FILM_INFO = {
  name: 'glasswing_1931',
  'piece length': 4194304,
  pieces: Buffer.alloc(20),
  files: [
    { length: 600 * MB, path: ['Glasswing.mp4'] },
    { length: 2000, path: ['glasswing_1931_meta.xml'] },
    { length: 30 * MB, path: ['Glasswing_trailer.mp4'] },
  ],
};
export const FILM_TORRENT = ben({
  announce: 'http://bt1.archive.org:6969/announce',
  'url-list': ['https://archive.org/download/'],
  info: FILM_INFO,
});
export const FILM_HASH = createHash('sha1')
  .update(ben(FILM_INFO))
  .digest('hex');

export const FILM_ITEM = {
  metadata: {
    identifier: 'glasswing_1931',
    title: 'Glasswing',
    year: '1931',
    mediatype: 'movies',
    collection: ['feature_films'],
    licenseurl: 'http://creativecommons.org/publicdomain/mark/1.0/',
  },
  files: [
    {
      name: 'Glasswing.mp4',
      source: 'original',
      format: 'h.264',
      size: String(600 * MB),
      length: '4321.5',
      height: '480',
      width: '640',
    },
    {
      name: 'Glasswing_trailer.mp4',
      source: 'original',
      size: String(30 * MB),
      length: '95',
    },
    { name: 'glasswing_1931_meta.xml', source: 'metadata', format: 'Metadata' },
    {
      name: 'glasswing_1931_archive.torrent',
      source: 'metadata',
      format: 'Archive BitTorrent',
    },
  ],
};

export interface FakeArchiveOrg {
  /** Paths asked for, in order. */
  asked: string[];
  url: string;
  close(): Promise<void>;
}

export const startFakeArchiveOrg = async (): Promise<FakeArchiveOrg> => {
  const asked: string[] = [];
  const json = (res: ServerResponse, body: unknown) =>
    res
      .writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify(body));
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '', 'http://x');
    asked.push(url.pathname);
    switch (url.pathname) {
      case '/advancedsearch.php':
        return json(res, {
          response: {
            numFound: 2,
            docs: [
              {
                identifier: 'glasswing_1931',
                title: 'Glasswing',
                year: '1931',
              },
              {
                identifier: 'lantern_song_1950',
                title: 'Lantern Song',
                year: '1950',
              },
            ],
          },
        });
      case '/metadata/glasswing_1931':
        return json(res, FILM_ITEM);
      case '/metadata/lantern_song_1950':
        return json(res, {
          metadata: { identifier: 'lantern_song_1950', title: 'Lantern Song' },
          files: [],
        });
      case '/download/glasswing_1931/glasswing_1931_archive.torrent':
        res.writeHead(200).end(FILM_TORRENT);
        return;
      default:
        res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    asked,
    url,
    close: () =>
      new Promise<void>((resolve) => {
        useArchiveOrg(undefined);
        server.close(() => resolve());
      }),
  };
};

/** Points Backfill's shared archive.org client at the fake, afresh. */
export const useFakeArchiveOrg = (fake: FakeArchiveOrg): void => {
  fake.asked.length = 0;
  useArchiveOrg(
    new ArchiveOrgAPI({
      baseUrl: fake.url,
      spacingMs: 0,
      wait: async () => undefined,
    })
  );
};
