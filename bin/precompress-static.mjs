// Compresses Next's built scripts and styles once, at brotli's top level,
// next to each file as `<name>.br`. The server sends these as they are
// (server/middleware/precompressed.ts) instead of compressing every request
// at a lower level. Run after `next build`.
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = path.resolve('.next/static');
const TYPES = new Set(['.js', '.css', '.json', '.svg', '.txt']);
// Too small to be worth a second file.
const MIN_BYTES = 1024;

const walk = async (dir) => {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await walk(full)));
    else if (TYPES.has(path.extname(entry.name))) found.push(full);
  }
  return found;
};

let files = 0;
let before = 0;
let after = 0;
for (const file of await walk(ROOT)) {
  if ((await stat(file)).size < MIN_BYTES) continue;
  const body = await readFile(file);
  const packed = zlib.brotliCompressSync(body, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: zlib.constants.BROTLI_MAX_QUALITY,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length,
    },
  });
  if (packed.length >= body.length) continue;
  await writeFile(`${file}.br`, packed);
  files += 1;
  before += body.length;
  after += packed.length;
}

// eslint-disable-next-line no-console
console.log(
  `Precompressed ${files} static files: ${Math.round(before / 1024)} KB to ${Math.round(after / 1024)} KB.`
);
