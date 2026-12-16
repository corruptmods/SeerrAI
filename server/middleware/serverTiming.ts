import { Permission } from '@server/lib/permissions';
import logger from '@server/logger';
import type { NextFunction, Request, Response } from 'express';
import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';
import type { DataSource, QueryRunner } from 'typeorm';

/*
 * How long each API answer took, for the browser's network panel and for the
 * log. API responses to admins carry a Server-Timing header with the time
 * until its headers were sent and the database time spent on it. Nobody else
 * gets it: the query count would tell a stranger which way a sign-in or
 * password reset went. Any request that took SLOW_MS or more is logged as a
 * warning with its route, so a slow page can be traced to the call behind it.
 *
 * Database time comes from the query runners themselves (trackDbTime), added
 * to whichever request started the query. Queries run side by side all count,
 * so it can exceed the total.
 */

/** A request this slow or slower is logged. */
export const SLOW_MS = 1000;

interface Timing {
  dbMs: number;
  queries: number;
}

const timings = new AsyncLocalStorage<Timing>();

const wrapped = new WeakSet<QueryRunner>();

const timeQueries = (runner: QueryRunner): QueryRunner => {
  if (wrapped.has(runner)) {
    return runner;
  }
  wrapped.add(runner);
  const query = runner.query as (...args: unknown[]) => Promise<unknown>;
  runner.query = function timedQuery(this: QueryRunner, ...args: unknown[]) {
    const timing = timings.getStore();
    if (!timing) {
      return query.apply(this, args);
    }
    const start = performance.now();
    const done = () => {
      timing.dbMs += performance.now() - start;
      timing.queries += 1;
    };
    const result = query.apply(this, args);
    result.then(done, done);
    return result;
  } as QueryRunner['query'];
  return runner;
};

/**
 * Counts database time towards the request that asked for it. Call once the
 * data source is initialised.
 */
export const trackDbTime = (source: DataSource): void => {
  const driver = source.driver as DataSource['driver'] & {
    queryRunner?: QueryRunner;
  };
  const create = driver.createQueryRunner.bind(driver);
  driver.createQueryRunner = (mode) => timeQueries(create(mode));
  // SQLite keeps one runner, which may already exist.
  if (driver.queryRunner) {
    timeQueries(driver.queryRunner);
  }
};

/**
 * A path fit for the log: what the route was declared as where known, and
 * otherwise the path with every part that isn't a plain word or the API
 * version (ids, tokens, codes) replaced. Never the query string.
 */
export const routeOf = (req: Request): string => {
  const words = (path: string) =>
    path
      .split('/')
      .map((part) =>
        part === '' || /^([a-z]+(-[a-z]+)*|v\d+)$/.test(part) ? part : ':param'
      )
      .join('/');
  const declared = req.route?.path;
  if (typeof declared === 'string') {
    return words(req.baseUrl) + (declared === '/' ? '' : declared);
  }
  return words((req.originalUrl ?? req.url).split('?')[0]);
};

const ms = (value: number) => value.toFixed(1);

/** Server-Timing for admins, and a warning for any slow request. */
const serverTiming = (req: Request, res: Response, next: NextFunction) => {
  const start = performance.now();
  const timing: Timing = { dbMs: 0, queries: 0 };

  const writeHead = res.writeHead;
  res.writeHead = function timedWriteHead(
    this: Response,
    ...args: Parameters<Response['writeHead']>
  ) {
    if (!this.headersSent && req.user?.hasPermission(Permission.ADMIN)) {
      this.setHeader(
        'Server-Timing',
        `total;dur=${ms(performance.now() - start)}, db;dur=${ms(timing.dbMs)};desc="${timing.queries} queries"`
      );
    }
    return writeHead.apply(this, args);
  } as Response['writeHead'];

  res.once('finish', () => {
    const took = performance.now() - start;
    if (took >= SLOW_MS) {
      logger.warn('Slow API request', {
        label: 'Server Timing',
        method: req.method,
        route: routeOf(req),
        status: res.statusCode,
        durationMs: Math.round(took),
        dbMs: Math.round(timing.dbMs),
        queries: timing.queries,
      });
    }
  });

  timings.run(timing, next);
};

export default serverTiming;
