// organize-imports-ignore
// First, so this file has a settings.json of its own.
import '@server/test/isolatedConfig';
import dataSource, { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import { UserSettings } from '@server/entity/UserSettings';
import { secretsChecks } from '@server/lib/health';
import {
  SECRET_PREFIX,
  encryptWith,
  isEncrypted,
  keyIdOf,
  setSecretKeys,
} from '@server/lib/secrets';
import { SETTINGS_PATH, getSettings } from '@server/lib/settings';
import {
  passDatabaseSecrets,
  secretColumns,
  storeSecretsAtStartup,
} from '@server/lib/storedSecrets';
import routes from '@server/routes';
import { setupTestDb } from '@server/test/db';
import express from 'express';
import session from 'express-session';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import { afterEach, beforeEach, describe, it } from 'node:test';
import request from 'supertest';

/*
 * Secrets in the database: the column transformer, and the startup pass that
 * encrypts, re-encrypts or decrypts what is already stored.
 */

setupTestDb();

const keyOf = (key: Buffer) => ({ key, id: keyIdOf(key) });
const OLD = keyOf(randomBytes(32));
const NEW = keyOf(randomBytes(32));

const postgres = () => dataSource.options.type === 'postgres';
const p = (n: number) => (postgres() ? `$${n}` : '?');

/** What the database itself holds for a user column. */
const raw = async (id: number, column: string): Promise<string | null> => {
  const [row] = await dataSource.query(
    `SELECT "${column}" AS "value" FROM "user" WHERE "id" = ${p(1)}`,
    [id]
  );
  return row?.value ?? null;
};

const setRaw = (id: number, column: string, value: string | null) =>
  dataSource.query(
    `UPDATE "user" SET "${column}" = ${p(1)} WHERE "id" = ${p(2)}`,
    [value, id]
  );

const tokenOf = async (id: number) =>
  (
    await getRepository(User).findOne({
      select: { id: true, plexToken: true },
      where: { id },
    })
  )?.plexToken;

beforeEach(() => {
  setSecretKeys({});
});

afterEach(() => {
  setSecretKeys(undefined);
});

describe('secret columns', () => {
  it('lists every column marked as a secret', () => {
    const names = secretColumns()
      .map((ref) => `${ref.table}.${ref.column}`)
      .sort();
    assert.deepEqual(names, [
      'user.embyAuthToken',
      'user.jellyfinAuthToken',
      'user.plexToken',
      'user_settings.pushbulletAccessToken',
      'user_settings.pushoverApplicationToken',
      'user_settings.pushoverUserKey',
    ]);
  });

  it('stores them encrypted with a key and reads them plain', async () => {
    setSecretKeys({ current: NEW });
    const users = getRepository(User);
    const user = await users.findOneOrFail({ where: { id: 2 } });
    user.plexToken = 'glasswing-token';
    user.jellyfinAuthToken = 'lantern-token';
    await users.save(user);

    const stored = await raw(2, 'plexToken');
    assert.ok(isEncrypted(stored));
    assert.ok(!stored.includes('glasswing'));
    assert.equal(await tokenOf(2), 'glasswing-token');

    // Saving the user again for something else leaves the token as it was.
    const again = await users.findOneOrFail({
      select: { id: true, plexToken: true, username: true },
      where: { id: 2 },
    });
    again.username = 'harbour';
    await users.save(again);
    assert.equal(await raw(2, 'plexToken'), stored);
  });

  it('encrypts notification tokens in user settings', async () => {
    setSecretKeys({ current: NEW });
    const repo = getRepository(UserSettings);
    await repo.save(
      new UserSettings({
        user: { id: 2 } as User,
        pushbulletAccessToken: 'static-garden-token',
        pushoverUserKey: 'pushover-user',
      })
    );
    const [row] = await dataSource.query(
      `SELECT "pushbulletAccessToken" AS "value" FROM "user_settings"`
    );
    assert.ok(isEncrypted(row.value));
    const loaded = await repo.findOneOrFail({ where: { user: { id: 2 } } });
    assert.equal(loaded.pushbulletAccessToken, 'static-garden-token');
    assert.equal(loaded.pushoverUserKey, 'pushover-user');
  });

  it('reads a value no key opens as unset, and keeps it when the row is saved', async () => {
    setSecretKeys({ current: OLD });
    const users = getRepository(User);
    const user = await users.findOneOrFail({ where: { id: 2 } });
    user.plexToken = 'kept-token';
    await users.save(user);
    const stored = await raw(2, 'plexToken');

    setSecretKeys({});
    const loaded = await users.findOneOrFail({
      select: { id: true, plexToken: true, username: true },
      where: { id: 2 },
    });
    assert.equal(loaded.plexToken, undefined);
    loaded.username = 'static';
    await users.save(loaded);
    assert.equal(await raw(2, 'plexToken'), stored, 'nothing is wiped');

    setSecretKeys({ current: NEW });
    const wrongKey = await users.findOneOrFail({
      select: { id: true, plexToken: true },
      where: { id: 2 },
    });
    assert.equal(wrongKey.plexToken, undefined);
    await users.save(wrongKey);
    assert.equal(await raw(2, 'plexToken'), stored);

    setSecretKeys({ current: OLD });
    assert.equal(await tokenOf(2), 'kept-token');
  });

  it('never puts a token or its ciphertext in a user as others see it', async () => {
    setSecretKeys({ current: NEW });
    const users = getRepository(User);
    const user = await users.findOneOrFail({
      select: { id: true, plexToken: true, email: true, username: true },
      where: { id: 2 },
    });
    user.plexToken = 'glasswing-token';
    await users.save(user);
    const full = await users
      .createQueryBuilder('user')
      .addSelect(['user.plexToken', 'user.jellyfinAuthToken'])
      .where('user.id = 2')
      .getOneOrFail();
    const others = JSON.stringify(full.filter());
    assert.ok(!others.includes('glasswing-token'));
    assert.ok(!others.includes(SECRET_PREFIX));
    // Ciphertext never reaches any response: what is loaded is plain.
    assert.ok(!JSON.stringify(full).includes(SECRET_PREFIX));
  });
});

describe('the startup pass', () => {
  it('encrypts plain tokens once, and is safe to run again', async () => {
    await setRaw(1, 'plexToken', 'plain-one');
    await setRaw(2, 'plexToken', 'plain-two');
    await setRaw(2, 'jellyfinAuthToken', '');
    setSecretKeys({ current: NEW });

    const first = await passDatabaseSecrets();
    assert.equal(first.encrypted, 2);
    const stored = await raw(1, 'plexToken');
    assert.ok(isEncrypted(stored));
    assert.equal(await raw(2, 'jellyfinAuthToken'), '', 'empty stays empty');
    assert.equal(await tokenOf(1), 'plain-one');

    const second = await passDatabaseSecrets();
    assert.deepEqual(second, {
      encrypted: 0,
      reencrypted: 0,
      decrypted: 0,
      unreadable: {},
    });
    assert.equal(await raw(1, 'plexToken'), stored, 'nothing written again');
  });

  it('only counts when asked not to write', async () => {
    await setRaw(1, 'plexToken', 'plain-one');
    setSecretKeys({ current: NEW });
    const scan = await passDatabaseSecrets(false);
    assert.equal(scan.encrypted, 2);
    assert.equal(await raw(1, 'plexToken'), 'plain-one');
  });

  it('encrypts again with the new key, then writes plain with only the previous key', async () => {
    await setRaw(
      1,
      'plexToken',
      encryptWith(OLD.key, 'one', 'db:user.plexToken')
    );
    setSecretKeys({ current: NEW, previous: OLD });
    const rotated = await passDatabaseSecrets();
    assert.equal(rotated.reencrypted, 1);
    assert.equal(rotated.encrypted, 1, 'the seeded plain token');

    setSecretKeys({ current: NEW });
    assert.equal(await tokenOf(1), 'one');

    setSecretKeys({ previous: NEW });
    const off = await passDatabaseSecrets();
    assert.equal(off.decrypted, 2);
    assert.equal(await raw(1, 'plexToken'), 'one');
    assert.equal(await raw(2, 'plexToken'), '1234');
  });

  it('counts what no key opens, and leaves it alone', async () => {
    const stored = encryptWith(OLD.key, 'one', 'db:user.plexToken');
    await setRaw(1, 'plexToken', stored);
    setSecretKeys({ current: NEW });
    const pass = await passDatabaseSecrets();
    assert.deepEqual(pass.unreadable, { 'user.plexToken': 1 });
    assert.equal(await raw(1, 'plexToken'), stored);
  });

  it('reads Emby tokens moved from the Jellyfin column, and stores them for Emby', async () => {
    setSecretKeys({ current: NEW });
    await setRaw(
      1,
      'embyAuthToken',
      encryptWith(NEW.key, 'emby-token', 'db:user.jellyfinAuthToken')
    );
    const user = await getRepository(User).findOneOrFail({
      select: { id: true, embyAuthToken: true },
      where: { id: 1 },
    });
    assert.equal(user.embyAuthToken, 'emby-token');

    const pass = await passDatabaseSecrets();
    assert.equal(pass.reencrypted, 1);
    setSecretKeys({ current: NEW });
    const after = await raw(1, 'embyAuthToken');
    assert.ok(isEncrypted(after));
    const reread = await getRepository(User).findOneOrFail({
      select: { id: true, embyAuthToken: true },
      where: { id: 1 },
    });
    assert.equal(reread.embyAuthToken, 'emby-token');
  });

  it('runs at startup and leaves an install without a key as it was', async () => {
    await storeSecretsAtStartup();
    assert.equal(await raw(1, 'plexToken'), '1234');

    setSecretKeys({ current: NEW });
    await getSettings().load();
    await storeSecretsAtStartup();
    assert.ok(isEncrypted(await raw(1, 'plexToken')));
  });
});

describe('Settings → Health', () => {
  it('says whether secrets are encrypted, never showing one', async () => {
    let [check] = await secretsChecks();
    assert.equal(check.secrets?.state, 'plain');
    assert.equal(check.status, 'ok');

    setSecretKeys({ current: NEW });
    [check] = await secretsChecks();
    assert.deepEqual(check.secrets, { state: 'encrypted', keyId: NEW.id });

    const stored = encryptWith(OLD.key, 'glasswing', 'db:user.plexToken');
    await setRaw(1, 'plexToken', stored);
    [check] = await secretsChecks();
    assert.equal(check.secrets?.state, 'unreadable');
    assert.equal(check.status, 'error');
    assert.equal(check.count, 1);
    assert.deepEqual(check.items, [
      { title: 'Database: user.plexToken', detail: '1 row' },
    ]);
    const shown = JSON.stringify(check);
    assert.ok(!shown.includes(stored));
    assert.ok(!shown.includes('glasswing'));
    assert.match(check.detail ?? '', /isn't the key/);
  });

  it('lists every secret it cannot read', async (t) => {
    t.mock.method(getSettings(), 'unreadableSecrets', () =>
      Array.from({ length: 12 }, (_, i) => `radarr.${i}.apiKey`)
    );
    const [check] = await secretsChecks();
    assert.deepEqual([check.count, check.items.length], [12, 12]);
  });
});

describe('API answers with secrets encrypted', () => {
  const app = express();
  app.use(express.json());
  app.use(
    session({ secret: 'test-secret', resave: false, saveUninitialized: false })
  );
  app.use('/api/v1', routes);

  const signIn = async (email: string) => {
    const agent = request.agent(app);
    const res = await agent
      .post('/api/v1/auth/local')
      .send({ email, password: 'test1234' });
    assert.equal(res.status, 200, res.text);
    return agent;
  };

  const SECRETS = ['glasswing-ai-key', 'harbour-radarr-key', 'lantern-plex'];

  it('send no one a secret they weren’t sent before, and never ciphertext', async () => {
    setSecretKeys({ current: NEW });
    const settings = getSettings();
    settings.main.localLogin = true;
    settings.ai = { ...settings.ai, apiKey: 'glasswing-ai-key' };
    settings.radarr = [
      {
        id: 7,
        name: 'Radarr',
        hostname: 'radarr.example.com',
        port: 7878,
        apiKey: 'harbour-radarr-key',
        useSsl: false,
        activeProfileId: 1,
        activeProfileName: 'Any',
        activeDirectory: '/films',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: false,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        minimumAvailability: 'released',
      },
    ];
    await settings.save();
    await settings.load();
    await setRaw(2, 'plexToken', 'lantern-plex');
    await passDatabaseSecrets();
    assert.ok(isEncrypted(await raw(2, 'plexToken')));

    const friend = await signIn('friend@seerr.dev');
    const admin = await signIn('admin@seerr.dev');
    const answers: [string, request.Response][] = [
      ['public', await request(app).get('/api/v1/settings/public')],
      ['me', await friend.get('/api/v1/auth/me')],
      ['main (friend)', await friend.get('/api/v1/settings/main')],
      ['user (friend)', await friend.get('/api/v1/user/2')],
      ['user (admin)', await admin.get('/api/v1/user/2')],
      ['users', await admin.get('/api/v1/user?take=10')],
      ['ai', await admin.get('/api/v1/settings/ai')],
    ];
    for (const [name, answer] of answers) {
      for (const secret of SECRETS) {
        assert.ok(!answer.text.includes(secret), name);
      }
      assert.ok(!answer.text.includes(SECRET_PREFIX), name);
    }

    // Admins see what they saw before: the Radarr key, plain.
    const radarr = await admin.get('/api/v1/settings/radarr');
    assert.equal(radarr.status, 200);
    assert.equal(radarr.body[0].apiKey, 'harbour-radarr-key');
    assert.ok(!radarr.text.includes(SECRET_PREFIX));
  });

  it('refuses a value that looks encrypted, from anyone', async () => {
    const looksSealed = encryptWith(OLD.key, 'x', 'db:user_settings.x');
    const friend = await signIn('friend@seerr.dev');
    const own = await friend
      .post('/api/v1/user/2/settings/notifications')
      .send({ pushbulletAccessToken: looksSealed });
    assert.equal(own.status, 400, own.text);
    const [row] = await dataSource.query(
      `SELECT "pushbulletAccessToken" AS "value" FROM "user_settings" WHERE "userId" = ${p(1)}`,
      [2]
    );
    assert.notEqual(row?.value, looksSealed);

    const admin = await signIn('admin@seerr.dev');
    const main = await admin
      .post('/api/v1/settings/main')
      .send({ applicationTitle: `${SECRET_PREFIX}static-garden` });
    assert.equal(main.status, 400, main.text);
    assert.notEqual(
      getSettings().main.applicationTitle,
      `${SECRET_PREFIX}static-garden`
    );
  });
});

describe('writing a token that looks encrypted', () => {
  it('encrypts it as the plain text it is, so it reads back as entered', async () => {
    setSecretKeys({ current: NEW });
    const looksSealed = encryptWith(OLD.key, 'x', 'db:user.plexToken');
    await getRepository(User).update(1, { plexToken: looksSealed });
    const stored = await raw(1, 'plexToken');
    assert.notEqual(stored, looksSealed, 'encrypted, not passed through');
    assert.equal(await tokenOf(1), looksSealed);
    const [check] = await secretsChecks();
    assert.equal(check.secrets?.state, 'encrypted');
  });
});

describe('startup with settings up to date', () => {
  it('leaves settings.json as it is', async () => {
    setSecretKeys({ current: NEW });
    const settings = getSettings();
    settings.ai = { ...settings.ai, apiKey: 'glasswing-ai-key' };
    await settings.save();
    await settings.load();
    await storeSecretsAtStartup();
    const before = await fs.readFile(SETTINGS_PATH, 'utf-8');
    await settings.load();
    await storeSecretsAtStartup();
    assert.equal(await fs.readFile(SETTINGS_PATH, 'utf-8'), before);
  });

  it('writes it when the key ids it names change', async () => {
    setSecretKeys({ current: NEW });
    const settings = getSettings();
    await settings.save();
    // Written while the database still needed the old key.
    const file = JSON.parse(await fs.readFile(SETTINGS_PATH, 'utf-8'));
    file.secrets = { keyIds: [NEW.id, OLD.id] };
    await fs.writeFile(SETTINGS_PATH, JSON.stringify(file, undefined, ' '));
    await settings.load();
    await storeSecretsAtStartup();
    const saved = JSON.parse(await fs.readFile(SETTINGS_PATH, 'utf-8'));
    assert.deepEqual(saved.secrets.keyIds, [NEW.id]);
  });
});
