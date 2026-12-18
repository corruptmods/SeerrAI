import dataSource, { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import logger from '@server/logger';
import serverTiming, {
  routeOf,
  SLOW_MS,
  trackDbTime,
} from '@server/middleware/serverTiming';
import { setupTestDb } from '@server/test/db';
import type { Request } from 'express';
import express, { Router } from 'express';
import assert from 'node:assert/strict';
import { before, describe, it, mock } from 'node:test';
import request from 'supertest';

/*
 * Every API answer says how long it took and how much of that was the
 * database; slow ones are logged by route, never with ids, tokens or the
 * query string.
 */

setupTestDb();

before(() => {
  trackDbTime(dataSource);
});

const app = express();
app.use('/api', serverTiming);
// Signed in as an admin, a plain user or nobody, as the test says.
app.use((req, _res, next) => {
  const role = req.headers['x-test-role'];
  if (role) {
    req.user = {
      hasPermission: () => role === 'admin',
    } as unknown as User;
  }
  next();
});
const v1 = Router();
v1.get('/user/count', async (_req, res) => {
  const users = await getRepository(User).count();
  const again = await getRepository(User).count();
  res.json({ users, again });
});
v1.get('/confirm-email/:token', (_req, res) => {
  res.json({ ok: true });
});
v1.get('/slow', (_req, res) => {
  setTimeout(() => res.json({ ok: true }), 0);
});
app.use('/api/v1', v1);
app.get('/page', (_req, res) => res.send('a page'));

const parse = (header: string | undefined) => {
  const parts = Object.fromEntries(
    (header ?? '').split(', ').map((metric) => {
      const [name, ...params] = metric.split(';');
      return [name, Object.fromEntries(params.map((p) => p.split('=')))];
    })
  );
  return parts as Record<string, Record<string, string>>;
};

describe('Server-Timing on API answers', () => {
  it('gives the total time and the database time with its query count', async () => {
    const res = await request(app)
      .get('/api/v1/user/count')
      .set('x-test-role', 'admin')
      .expect(200);
    const timing = parse(res.headers['server-timing']);
    assert.ok(Number(timing.total.dur) >= 0);
    assert.ok(Number(timing.db.dur) > 0);
    assert.ok(Number(timing.db.dur) <= Number(timing.total.dur));
    assert.equal(timing.db.desc, '"2 queries"');
  });

  it('counts no database time for a request that runs no queries', async () => {
    const res = await request(app)
      .get('/api/v1/confirm-email/abc123')
      .set('x-test-role', 'admin')
      .expect(200);
    const timing = parse(res.headers['server-timing']);
    assert.equal(timing.db.dur, '0.0');
    assert.equal(timing.db.desc, '"0 queries"');
  });

  it('is not sent to anyone but an admin', async () => {
    const anonymous = await request(app).get('/api/v1/user/count').expect(200);
    assert.equal(anonymous.headers['server-timing'], undefined);
    const user = await request(app)
      .get('/api/v1/user/count')
      .set('x-test-role', 'user')
      .expect(200);
    assert.equal(user.headers['server-timing'], undefined);
  });

  it('leaves pages alone', async () => {
    const res = await request(app).get('/page').expect(200);
    assert.equal(res.headers['server-timing'], undefined);
  });

  it('logs a slow request by its route, without tokens or the query string', async (t) => {
    const warn = mock.method(logger, 'warn', () => logger);
    t.after(() => warn.mock.restore());
    // Every clock read is SLOW_MS after the one before.
    let reads = 0;
    const now = mock.method(performance, 'now', () => reads++ * SLOW_MS);
    t.after(() => now.mock.restore());

    await request(app).get('/api/v1/slow?token=Glasswing').expect(200);
    now.mock.restore();

    assert.equal(warn.mock.callCount(), 1);
    const [message, meta] = warn.mock.calls[0].arguments as unknown as [
      string,
      Record<string, unknown>,
    ];
    assert.equal(message, 'Slow API request');
    assert.equal(meta.route, '/api/v1/slow');
    assert.equal(meta.method, 'GET');
    assert.ok(Number(meta.durationMs) >= SLOW_MS);
    assert.ok(!JSON.stringify(meta).includes('Glasswing'));
  });

  it('does not log a quick request', async (t) => {
    const warn = mock.method(logger, 'warn', () => logger);
    t.after(() => warn.mock.restore());
    await request(app).get('/api/v1/user/count').expect(200);
    assert.equal(warn.mock.callCount(), 0);
  });
});

describe('routes as logged', () => {
  const req = (fields: Partial<Request>) => fields as Request;

  it('uses the route as declared', () => {
    assert.equal(
      routeOf(
        req({
          baseUrl: '/api/v1/auth',
          route: { path: '/confirm-email/:token' },
          originalUrl: '/api/v1/auth/confirm-email/c0ffee12',
        })
      ),
      '/api/v1/auth/confirm-email/:token'
    );
    assert.equal(
      routeOf(
        req({
          baseUrl: '/api/v1/user/42',
          route: { path: '/' },
          originalUrl: '/api/v1/user/42',
        })
      ),
      '/api/v1/user/:param'
    );
  });

  it('hides anything that is not a plain word when no route matched', () => {
    assert.equal(
      routeOf(
        req({
          baseUrl: '',
          originalUrl:
            '/api/v1/auth/reset-password/0b6e2a1c-Lantern-Song?apiKey=x',
        })
      ),
      '/api/v1/auth/reset-password/:param'
    );
  });
});
