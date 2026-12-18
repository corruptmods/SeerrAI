import { acceptsBrotli, precompressed } from '@server/middleware/precompressed';
import express from 'express';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import zlib from 'node:zlib';

/*
 * Built scripts and styles go out as their build-time brotli copies to
 * browsers that take brotli; everything else goes on to Next.
 */

const SCRIPT = 'console.log("Harbour Lights");'.repeat(200);
let dir: string;
let server: http.Server;
let port: number;

const get = (file: string, encoding?: string) =>
  new Promise<{
    status: number;
    headers: http.IncomingHttpHeaders;
    body: Buffer;
  }>((resolve, reject) => {
    http
      .get(
        {
          host: '127.0.0.1',
          port,
          path: `/_next/static/${file}`,
          headers: encoding ? { 'accept-encoding': encoding } : {},
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks),
            })
          );
        }
      )
      .on('error', reject);
  });

before(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'precompressed-'));
  mkdirSync(path.join(dir, 'chunks'));
  writeFileSync(path.join(dir, 'chunks/app.js'), SCRIPT);
  writeFileSync(
    path.join(dir, 'chunks/app.js.br'),
    zlib.brotliCompressSync(Buffer.from(SCRIPT))
  );
  writeFileSync(path.join(dir, 'chunks/plain.js'), SCRIPT);
  writeFileSync(path.join(dir, 'secret.txt.br'), 'outside');

  const app = express();
  app.use('/_next/static', precompressed(path.join(dir, 'chunks')));
  // Stands in for Next.
  app.use((_req, res) => res.status(200).send('from next'));
  server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  port = (server.address() as AddressInfo).port;
});

after(() => {
  server?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('precompressed static files', () => {
  it('sends the brotli copy to a browser that takes brotli', async () => {
    const res = await get('app.js', 'gzip, deflate, br');
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-encoding'], 'br');
    assert.match(String(res.headers['content-type']), /javascript/);
    assert.match(String(res.headers['cache-control']), /immutable/);
    assert.equal(zlib.brotliDecompressSync(res.body).toString(), SCRIPT);
  });

  it('leaves a browser without brotli, and a file without a copy, to Next', async () => {
    assert.equal((await get('app.js', 'gzip')).body.toString(), 'from next');
    assert.equal((await get('app.js', 'br;q=0')).body.toString(), 'from next');
    assert.equal((await get('plain.js', 'br')).body.toString(), 'from next');
  });

  it('remembers no path that has no copy', async () => {
    // Misses aren't kept, so made-up paths can't fill memory: a copy that
    // turns up later is found.
    assert.equal((await get('late.js', 'br')).body.toString(), 'from next');
    writeFileSync(
      path.join(dir, 'chunks/late.js.br'),
      zlib.brotliCompressSync(Buffer.from(SCRIPT))
    );
    const res = await get('late.js', 'br');
    assert.equal(res.headers['content-encoding'], 'br');
  });

  it('never reaches outside its folder', async () => {
    const res = await get('..%2Fsecret.txt', 'br');
    assert.equal(res.body.toString(), 'from next');
  });

  it('reads Accept-Encoding as browsers send it', () => {
    assert.ok(acceptsBrotli('gzip, deflate, br, zstd'));
    assert.ok(acceptsBrotli('br;q=1.0'));
    assert.ok(!acceptsBrotli('br;q=0'));
    assert.ok(!acceptsBrotli('gzip'));
    assert.ok(!acceptsBrotli(undefined));
  });
});
