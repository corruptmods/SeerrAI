import type { NextFunction, Request, Response } from 'express';
import { createReadStream, existsSync } from 'node:fs';
import path from 'node:path';

/*
 * Next's built scripts and styles, sent as the brotli copies made at build
 * time (bin/precompress-static.mjs) to browsers that take brotli. Compressed
 * once at the top level, they're smaller than compressing each request and
 * cost the server nothing. Anything without a copy goes on to Next as before.
 */

const TYPES: Record<string, string> = {
  '.js': 'application/javascript; charset=UTF-8',
  '.css': 'text/css; charset=UTF-8',
  '.json': 'application/json; charset=UTF-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=UTF-8',
};

/** Whether the browser takes brotli (and hasn't refused it with q=0). */
export const acceptsBrotli = (header: string | undefined): boolean =>
  (header ?? '')
    .split(',')
    .map((part) => part.trim().split(';'))
    .some(
      ([coding, ...params]) =>
        coding.trim().toLowerCase() === 'br' &&
        !params.some((p) => /^\s*q\s*=\s*0(\.0*)?\s*$/i.test(p))
    );

/** For `/_next/static`: serves `<file>.br` from `root` when it exists. */
export const precompressed = (root: string) => {
  const base = path.resolve(root);
  // Built files never change while the server runs: each one found is
  // remembered. Misses are not, or anyone could fill memory by asking for
  // paths that don't exist.
  const found = new Set<string>();

  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const type = TYPES[path.extname(req.path)];
    if (!type) return next();
    // Caches and proxies keep one copy per encoding.
    res.vary('Accept-Encoding');
    if (!acceptsBrotli(req.headers['accept-encoding'])) return next();

    let file: string;
    try {
      file = path.resolve(base, `.${decodeURIComponent(req.path)}`);
    } catch {
      return next();
    }
    if (!file.startsWith(base + path.sep)) return next();
    const packed = `${file}.br`;
    if (!found.has(packed)) {
      if (!existsSync(packed)) return next();
      found.add(packed);
    }

    res.setHeader('Content-Type', type);
    res.setHeader('Content-Encoding', 'br');
    // Each file's name changes with its content.
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(packed)
      .on('error', () => {
        found.delete(packed);
        if (!res.headersSent) {
          res.removeHeader('Content-Encoding');
          next();
        } else {
          res.destroy();
        }
      })
      .pipe(res);
  };
};
