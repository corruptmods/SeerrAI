import {
  SECRET_PREFIX,
  SecretKeyError,
  decryptWith,
  encryptWith,
  isEncrypted,
  keyIdOf,
  openSecret,
  parseKey,
  readSecretKeys,
  sealSecret,
  secretColumn,
  setSecretKeys,
} from '@server/lib/secrets';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';

const keyOf = (key: Buffer) => ({ key, id: keyIdOf(key) });
const ONE = randomBytes(32);
const TWO = randomBytes(32);

const dirs: string[] = [];

afterEach(async () => {
  setSecretKeys(undefined);
  await Promise.all(
    dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true }))
  );
});

describe('encrypting a value', () => {
  it('opens what it sealed, for the same field only', () => {
    const sealed = encryptWith(ONE, 'glasswing-token', 'settings:ai.apiKey');
    assert.ok(sealed.startsWith(SECRET_PREFIX));
    assert.ok(!sealed.includes('glasswing'));
    assert.equal(
      decryptWith(ONE, sealed, 'settings:ai.apiKey'),
      'glasswing-token'
    );
    assert.equal(
      decryptWith(ONE, sealed, 'settings:radarr[id=1].apiKey'),
      undefined,
      'moved to another field, it does not open'
    );
    assert.equal(decryptWith(TWO, sealed, 'settings:ai.apiKey'), undefined);
  });

  it('gives a different text each time', () => {
    const a = encryptWith(ONE, 'same', 'field');
    const b = encryptWith(ONE, 'same', 'field');
    assert.notEqual(a, b);
  });

  it('refuses a tampered or cut-short value', () => {
    const sealed = encryptWith(ONE, 'static-garden', 'field');
    const raw = Buffer.from(sealed.slice(SECRET_PREFIX.length), 'base64url');
    raw[raw.length - 1] ^= 1;
    assert.equal(
      decryptWith(ONE, SECRET_PREFIX + raw.toString('base64url'), 'field'),
      undefined
    );
    assert.equal(decryptWith(ONE, `${SECRET_PREFIX}AAAA`, 'field'), undefined);
    assert.equal(decryptWith(ONE, 'plain text', 'field'), undefined);
  });
});

describe('keys', () => {
  it('reads base64, base64url and hex, with whitespace trimmed', () => {
    assert.deepEqual(parseKey(` ${ONE.toString('base64')}\n`, 'x'), ONE);
    assert.deepEqual(parseKey(ONE.toString('base64url'), 'x'), ONE);
    assert.deepEqual(parseKey(`${ONE.toString('hex')}\r\n`, 'x'), ONE);
  });

  it('refuses a key that is not 32 bytes, without repeating it', () => {
    for (const bad of [
      '',
      'lantern-song',
      randomBytes(16).toString('base64'),
      randomBytes(33).toString('hex'),
    ]) {
      assert.throws(
        () => parseKey(bad, 'SEERR_SECRETS_KEY'),
        (e: unknown) =>
          e instanceof SecretKeyError &&
          e.message.includes('SEERR_SECRETS_KEY') &&
          (!bad || !e.message.includes(bad))
      );
    }
  });

  it('names a key by a fingerprint that is not the key', () => {
    const id = keyIdOf(ONE);
    assert.match(id, /^[0-9a-f]{12}$/);
    assert.equal(keyIdOf(Buffer.from(ONE)), id, 'the same key, the same id');
    assert.notEqual(keyIdOf(TWO), id);
    assert.ok(!ONE.toString('hex').includes(id));
  });

  it('takes the file over the variable, and the previous key apart', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'seerr-key-'));
    dirs.push(dir);
    const file = path.join(dir, 'seerr-secrets.key');
    await fs.writeFile(file, `${ONE.toString('base64')}\n`);

    const keys = readSecretKeys({
      SEERR_SECRETS_KEY_FILE: file,
      SEERR_SECRETS_KEY: TWO.toString('base64'),
      SEERR_SECRETS_PREVIOUS_KEY: TWO.toString('hex'),
    });
    assert.equal(keys.current?.id, keyIdOf(ONE));
    assert.equal(keys.previous?.id, keyIdOf(TWO));

    assert.deepEqual(readSecretKeys({}), {
      current: undefined,
      previous: undefined,
    });
    assert.equal(
      readSecretKeys({ SEERR_SECRETS_PREVIOUS_KEY_FILE: file }).current,
      undefined,
      'only a previous key: turning encryption off'
    );
  });

  it('refuses a key file that is missing or wrong', async () => {
    assert.throws(
      () =>
        readSecretKeys({
          SEERR_SECRETS_KEY_FILE: '/nonexistent/seerr-secrets.key',
        }),
      /SEERR_SECRETS_KEY_FILE names \/nonexistent\/seerr-secrets.key, which can't be read/
    );
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'seerr-key-'));
    dirs.push(dir);
    const file = path.join(dir, 'short.key');
    await fs.writeFile(file, 'harbour-lights');
    assert.throws(
      () => readSecretKeys({ SEERR_SECRETS_KEY_FILE: file }),
      SecretKeyError
    );
  });
});

describe('opening stored values', () => {
  it('opens plain, current and previous values, and says which', () => {
    const keys = { current: keyOf(ONE), previous: keyOf(TWO) };
    assert.deepEqual(openSecret('plain', 'f', [], keys), {
      readable: true,
      value: 'plain',
      stored: 'plain',
    });
    assert.deepEqual(openSecret(encryptWith(ONE, 'a', 'f'), 'f', [], keys), {
      readable: true,
      value: 'a',
      stored: 'encrypted',
      current: true,
    });
    assert.deepEqual(openSecret(encryptWith(TWO, 'b', 'f'), 'f', [], keys), {
      readable: true,
      value: 'b',
      stored: 'encrypted',
      current: false,
    });
    assert.deepEqual(
      openSecret(encryptWith(ONE, 'c', 'old'), 'f', ['old'], keys),
      { readable: true, value: 'c', stored: 'encrypted', current: false },
      'a value moved from another field opens, to be written again'
    );
    assert.deepEqual(
      openSecret(encryptWith(randomBytes(32), 'd', 'f'), 'f', [], keys),
      { readable: false }
    );
  });

  it('seals only with a current key, and leaves empty values empty', () => {
    assert.equal(sealSecret('x', 'f', {}), 'x');
    assert.equal(sealSecret('', 'f', { current: keyOf(ONE) }), '');
    assert.ok(isEncrypted(sealSecret('x', 'f', { current: keyOf(ONE) })));
  });
});

describe('secret columns', () => {
  it('stores encrypted, reads plain, and writes an unchanged value the same', () => {
    setSecretKeys({ current: keyOf(ONE) });
    const column = secretColumn('user.plexToken');
    const stored = column.to('glasswing') as string;
    assert.ok(isEncrypted(stored));
    assert.equal(column.from(stored), 'glasswing');
    assert.equal(
      column.to(column.from(stored)),
      stored,
      'what was read goes back as it was, so TypeORM sees no change'
    );
    assert.equal(column.to(null), null);
    assert.equal(column.to(undefined), undefined);
    assert.equal(column.to(''), '');
  });

  it('reads plain values, and stores plain without a key', () => {
    setSecretKeys({});
    const column = secretColumn('user.plexToken');
    assert.equal(column.from('static-garden'), 'static-garden');
    assert.equal(column.to('static-garden'), 'static-garden');
    assert.equal(column.from(null), null);
  });

  it('encrypts a value that only looks encrypted, as the text it is', () => {
    const looksSealed = encryptWith(TWO, 'x', 'db:user.plexToken');
    setSecretKeys({ current: keyOf(ONE) });
    const column = secretColumn('user.plexToken');
    const stored = column.to(looksSealed) as string;
    assert.notEqual(stored, looksSealed);
    assert.equal(column.from(stored), looksSealed);
    const sealedSetting = sealSecret(`${SECRET_PREFIX}AAAA`, 'f', {
      current: keyOf(ONE),
    });
    assert.notEqual(sealedSetting, `${SECRET_PREFIX}AAAA`);
    assert.equal(decryptWith(ONE, sealedSetting, 'f'), `${SECRET_PREFIX}AAAA`);
  });

  it('reads a value no key opens as unset', () => {
    setSecretKeys({ current: keyOf(ONE) });
    const stored = secretColumn('user.plexToken').to('lantern') as string;
    setSecretKeys({});
    assert.equal(secretColumn('user.plexToken').from(stored), undefined);
    setSecretKeys({ current: keyOf(TWO) });
    assert.equal(secretColumn('user.plexToken').from(stored), undefined);
    setSecretKeys({ current: keyOf(TWO), previous: keyOf(ONE) });
    assert.equal(secretColumn('user.plexToken').from(stored), 'lantern');
  });
});
