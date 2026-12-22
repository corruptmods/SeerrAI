import { UserType } from '@server/constants/user';
import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import { Permission } from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import settingsRoutes from '@server/routes/settings';
import { setupTestDb } from '@server/test/db';
import express from 'express';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import request from 'supertest';

/*
 * The server API key acts as the owner (user 1) unless it names someone else,
 * so only the owner sees it or replaces it. Another admin holding it could do
 * what only the owner may.
 */

setupTestDb();

const app = express();
app.use(express.json());
// Signed in as the user the test names.
app.use(async (req, _res, next) => {
  const id = Number(req.headers['x-test-user']);
  req.user = (await getRepository(User).findOneBy({ id })) ?? undefined;
  next();
});
app.use('/api/v1/settings', settingsRoutes);
app.use(
  (
    err: { status?: number; message?: string },
    _req: express.Request,
    res: express.Response,
    // Four arguments make it Express's error handler.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _next: express.NextFunction
  ) => {
    res.status(err.status ?? 500).json({ message: err.message });
  }
);

let secondAdmin: User;

beforeEach(async () => {
  getSettings().main.apiKey = 'server-key-glasswing';
  secondAdmin = await getRepository(User).save(
    new User({
      email: 'harbour@seerr.dev',
      username: 'harbour',
      avatar: '',
      permissions: Permission.ADMIN,
      userType: UserType.LOCAL,
    })
  );
});

const as = (user: number) => ({ 'x-test-user': String(user) });

describe('the server API key', () => {
  it('is shown to the owner', async () => {
    const res = await request(app).get('/api/v1/settings/main').set(as(1));
    assert.equal(res.status, 200);
    assert.equal(res.body.apiKey, 'server-key-glasswing');
  });

  it('is not shown to another admin, nor sent back when they save', async () => {
    const got = await request(app)
      .get('/api/v1/settings/main')
      .set(as(secondAdmin.id));
    assert.equal(got.status, 200);
    assert.equal(got.body.apiKey, undefined);

    const saved = await request(app)
      .post('/api/v1/settings/main')
      .set(as(secondAdmin.id))
      .send({});
    assert.equal(saved.body.apiKey, undefined);
  });

  it('is replaced only by the owner', async () => {
    const refused = await request(app)
      .post('/api/v1/settings/main/regenerate')
      .set(as(secondAdmin.id));
    assert.equal(refused.status, 403);
    assert.equal(getSettings().main.apiKey, 'server-key-glasswing');

    const replaced = await request(app)
      .post('/api/v1/settings/main/regenerate')
      .set(as(1));
    assert.equal(replaced.status, 200);
    assert.notEqual(replaced.body.apiKey, 'server-key-glasswing');
    assert.equal(replaced.body.apiKey, getSettings().main.apiKey);
  });
});

describe('saving the main settings', () => {
  const save = (user: number, body: object) =>
    request(app).post('/api/v1/settings/main').set(as(user)).send(body);

  it('never changes the server API key', async () => {
    for (const user of [secondAdmin.id, 1]) {
      const saved = await save(user, { apiKey: 'static-garden' });
      assert.equal(saved.status, 200);
      assert.equal(getSettings().main.apiKey, 'server-key-glasswing');
    }
  });

  it('lets only the owner have new accounts start as admins', async () => {
    const { main } = getSettings();
    const before = main.defaultPermissions;
    try {
      const refused = await save(secondAdmin.id, {
        defaultPermissions: Permission.ADMIN,
      });
      assert.equal(refused.status, 403);
      assert.equal(getSettings().main.defaultPermissions, before);

      const allowed = await save(secondAdmin.id, {
        defaultPermissions: Permission.REQUEST | Permission.VOTE,
      });
      assert.equal(allowed.status, 200);

      assert.equal(
        (await save(1, { defaultPermissions: Permission.ADMIN })).status,
        200
      );
      // Saving the rest of the page with it unchanged is fine.
      assert.equal(
        (await save(secondAdmin.id, { defaultPermissions: Permission.ADMIN }))
          .status,
        200
      );
    } finally {
      getSettings().main.defaultPermissions = before;
    }
  });
});

describe('the logs page', () => {
  it('skips a line cut short, rather than showing nothing', async () => {
    // Its own config directory, whether or not the run has one set.
    const before = process.env.CONFIG_DIRECTORY;
    const config = await fs.mkdtemp(path.join(os.tmpdir(), 'seerr-logs-'));
    process.env.CONFIG_DIRECTORY = config;
    const line = (message: string) =>
      JSON.stringify({ level: 'info', label: 'Server', message });
    try {
      await fs.mkdir(path.join(config, 'logs'));
      await fs.writeFile(
        path.join(config, 'logs', '.machinelogs.json'),
        `${line('Glasswing')}\n{"level":"info","mess\n${line('Lantern Song')}\n`
      );
      const res = await request(app).get('/api/v1/settings/logs').set(as(1));
      assert.equal(res.status, 200);
      assert.deepEqual(
        res.body.results.map((log: { message: string }) => log.message),
        ['Lantern Song', 'Glasswing']
      );
    } finally {
      if (before === undefined) {
        delete process.env.CONFIG_DIRECTORY;
      } else {
        process.env.CONFIG_DIRECTORY = before;
      }
      await fs.rm(config, { recursive: true, force: true });
    }
  });
});
