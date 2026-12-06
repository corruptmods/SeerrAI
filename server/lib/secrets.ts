import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from 'crypto';
import { readFileSync } from 'fs';
import type { ValueTransformer } from 'typeorm';

/**
 * Encryption of stored secrets (API keys, tokens, passwords) in settings.json
 * and the database. Optional: without a key everything is stored as before,
 * in plain text. See docs/seerr-ai/install.md#encrypting-stored-secrets.
 *
 * A value is stored as `enc:v1:<base64url(iv | tag | ciphertext)>`:
 * AES-256-GCM with a random 12-byte IV, and the field's name as additional
 * data, so a value copied into another field doesn't open there.
 */

export const SECRET_PREFIX = 'enc:v1:';

const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

export interface SecretKey {
  key: Buffer;
  /** A short fingerprint naming the key; never the key itself. */
  id: string;
}

export interface SecretKeys {
  /** New values are encrypted with this one. None: they are stored plain. */
  current?: SecretKey;
  /** Read only, for rotating to a new key or turning encryption off. */
  previous?: SecretKey;
}

/** A key that can't be used; Seerr AI refuses to start with one. */
export class SecretKeyError extends Error {}

/** A key's fingerprint: an HMAC of a fixed text, so it says nothing of the key. */
export const keyIdOf = (key: Buffer): string =>
  createHmac('sha256', key)
    .update('seerr-ai secrets key id')
    .digest('hex')
    .slice(0, 12);

/** 32 bytes from base64 (or base64url) or hex text, whitespace trimmed. */
export const parseKey = (text: string, source: string): Buffer => {
  const trimmed = text.replace(/\s+/g, '');
  let key: Buffer | undefined;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    key = Buffer.from(trimmed, 'hex');
  } else if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(trimmed)) {
    const decoded = Buffer.from(trimmed, 'base64');
    if (decoded.length === KEY_BYTES) {
      key = decoded;
    }
  }
  if (!key) {
    throw new SecretKeyError(
      `${source} must hold 32 random bytes as base64 or hex, such as the output of "openssl rand -base64 32". The key given can't be used.`
    );
  }
  return key;
};

type Env = Record<string, string | undefined>;

const keyFrom = (
  env: Env,
  fileVar: string,
  valueVar: string
): SecretKey | undefined => {
  const file = env[fileVar]?.trim();
  let key: Buffer | undefined;
  if (file) {
    let text: string;
    try {
      text = readFileSync(file, 'utf-8');
    } catch (e) {
      throw new SecretKeyError(
        `${fileVar} names ${file}, which can't be read: ${
          (e as NodeJS.ErrnoException).code ?? (e as Error).message
        }.`
      );
    }
    key = parseKey(text, `The file ${fileVar} names`);
  } else if (env[valueVar]?.trim()) {
    key = parseKey(env[valueVar] as string, valueVar);
  }
  return key ? { key, id: keyIdOf(key) } : undefined;
};

/**
 * Reads the keys from SEERR_SECRETS_KEY_FILE or SEERR_SECRETS_KEY (the file
 * wins), and the previous key from SEERR_SECRETS_PREVIOUS_KEY_FILE or
 * SEERR_SECRETS_PREVIOUS_KEY. Throws SecretKeyError for one that can't be used.
 */
export const readSecretKeys = (env: Env = process.env): SecretKeys => {
  const current = keyFrom(env, 'SEERR_SECRETS_KEY_FILE', 'SEERR_SECRETS_KEY');
  const previous = keyFrom(
    env,
    'SEERR_SECRETS_PREVIOUS_KEY_FILE',
    'SEERR_SECRETS_PREVIOUS_KEY'
  );
  return {
    current,
    previous: previous && previous.id !== current?.id ? previous : undefined,
  };
};

let keys: SecretKeys | undefined;

/** The keys in use, read once. */
export const secretKeys = (): SecretKeys => {
  if (!keys) {
    keys = readSecretKeys();
  }
  return keys;
};

/** Tests: use these keys, or read the environment again. */
export const setSecretKeys = (next?: SecretKeys): void => {
  keys = next;
  sealed.clear();
  status.databaseUnreadable = 0;
  status.settingsUnreadable = 0;
};

export const isEncrypted = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith(SECRET_PREFIX);

export const encryptWith = (
  key: Buffer,
  plaintext: string,
  aad: string
): string => {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf-8'));
  const body = Buffer.concat([
    cipher.update(plaintext, 'utf-8'),
    cipher.final(),
  ]);
  return (
    SECRET_PREFIX +
    Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')
  );
};

/** The plain text, or undefined when this key and field don't open it. */
export const decryptWith = (
  key: Buffer,
  value: string,
  aad: string
): string | undefined => {
  if (!isEncrypted(value)) {
    return undefined;
  }
  const raw = Buffer.from(value.slice(SECRET_PREFIX.length), 'base64url');
  if (raw.length < IV_BYTES + TAG_BYTES) {
    return undefined;
  }
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key,
      raw.subarray(0, IV_BYTES)
    );
    decipher.setAAD(Buffer.from(aad, 'utf-8'));
    decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    return Buffer.concat([
      decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)),
      decipher.final(),
    ]).toString('utf-8');
  } catch {
    return undefined;
  }
};

export type OpenedSecret =
  /** Stored as plain text. */
  | { readable: true; value: string; stored: 'plain' }
  /**
   * Encrypted. `current` means stored as it should be: with the current key,
   * for this field. Anything else is written again (rotation, or a value
   * moved from a field it was encrypted for).
   */
  | { readable: true; value: string; stored: 'encrypted'; current: boolean }
  /** Encrypted with a key that isn't given. */
  | { readable: false };

/**
 * Opens a stored value. `aliases` are other fields' names the value may have
 * been encrypted for before it was moved here.
 */
export const openSecret = (
  value: string,
  aad: string,
  aliases: readonly string[] = [],
  given: SecretKeys = secretKeys()
): OpenedSecret => {
  if (!isEncrypted(value)) {
    return { readable: true, value, stored: 'plain' };
  }
  for (const which of ['current', 'previous'] as const) {
    const key = given[which];
    if (!key) {
      continue;
    }
    for (const name of [aad, ...aliases]) {
      const plain = decryptWith(key.key, value, name);
      if (plain !== undefined) {
        return {
          readable: true,
          value: plain,
          stored: 'encrypted',
          current: which === 'current' && name === aad,
        };
      }
    }
  }
  return { readable: false };
};

/**
 * Last ciphertext read for each field and value, so writing back a value
 * that didn't change writes the same text (TypeORM compares the two to see
 * what changed). Reusing an IV for the same key, field and plain text gives
 * the same ciphertext, which says nothing new.
 */
const sealed = new Map<string, string>();
const SEALED_LIMIT = 5000;

const remember = (aad: string, plain: string, cipher: string) => {
  const key = `${aad}\0${plain}`;
  sealed.delete(key);
  sealed.set(key, cipher);
  if (sealed.size > SEALED_LIMIT) {
    sealed.delete(sealed.keys().next().value as string);
  }
};

/**
 * The value as it should be stored: encrypted with the current key, or plain
 * without one. Empty stays empty. A value given here is always plain text,
 * even one that looks encrypted (kept ciphertext never comes through here).
 */
export const sealSecret = (
  value: string,
  aad: string,
  given: SecretKeys = secretKeys()
): string => {
  if (!value || !given.current) {
    return value;
  }
  return encryptWith(given.current.key, value, aad);
};

/**
 * A TypeORM transformer for a column holding a secret. Unreadable values
 * (encrypted with a key that isn't given) load as undefined, so they act as
 * unset, and TypeORM leaves an undefined property out when the row is saved.
 */
export class SecretColumnTransformer implements ValueTransformer {
  constructor(
    /** The field's name for encryption: `table.column`. */
    public readonly field: string,
    /** Names the value may have been encrypted under before it moved here. */
    public readonly aliases: readonly string[] = []
  ) {}

  get aad(): string {
    return `db:${this.field}`;
  }

  get aliasAads(): string[] {
    return this.aliases.map((alias) => `db:${alias}`);
  }

  from(value: string | null | undefined): string | null | undefined {
    if (typeof value !== 'string' || !isEncrypted(value)) {
      return value;
    }
    const opened = openSecret(value, this.aad, this.aliasAads);
    if (!opened.readable) {
      // Undefined, not null: TypeORM never writes an undefined property, so
      // saving the row can't wipe what it couldn't read.
      return undefined;
    }
    if (opened.stored === 'encrypted' && opened.current) {
      remember(this.aad, opened.value, value);
    }
    return opened.value;
  }

  to(value: unknown): unknown {
    // Plain text, even if it looks encrypted: unreadable values load as
    // undefined, so ciphertext read from the column never comes back here.
    if (typeof value !== 'string' || !value) {
      return value;
    }
    const current = secretKeys().current;
    if (!current) {
      return value;
    }
    const known = sealed.get(`${this.aad}\0${value}`);
    if (known && decryptWith(current.key, known, this.aad) === value) {
      return known;
    }
    const cipher = encryptWith(current.key, value, this.aad);
    remember(this.aad, value, cipher);
    return cipher;
  }
}

/**
 * Whether a request body holds a string that looks encrypted. Such a value
 * would be stored as is without a key and then read as unreadable, so input
 * that looks like ciphertext is refused.
 */
export const holdsSealedValue = (value: unknown, depth = 0): boolean => {
  if (typeof value === 'string') {
    return isEncrypted(value);
  }
  if (depth > 20 || typeof value !== 'object' || value === null) {
    return false;
  }
  return Object.values(value).some((entry) =>
    holdsSealedValue(entry, depth + 1)
  );
};

/** Marks a column as a secret: `@Column({ transformer: secretColumn('user.plexToken') })`. */
export const secretColumn = (
  field: string,
  aliases: readonly string[] = []
): SecretColumnTransformer => new SecretColumnTransformer(field, aliases);

/** What startup found, for Settings → Health and the logs. */
const status = {
  /** Values in settings.json no key given opens. */
  settingsUnreadable: 0,
  /** Values in the database no key given opens, as of the last scan. */
  databaseUnreadable: 0,
  /** Key ids settings.json says its secrets were encrypted with. */
  storedKeyIds: [] as string[],
};

export const secretsStatus = (): Readonly<typeof status> => status;

export const noteSecretsStatus = (next: Partial<typeof status>): void => {
  Object.assign(status, next);
};

export type SecretsState = 'encrypted' | 'plain' | 'unreadable';

/** A plain description of why secrets can't be read, for logs and Health. */
export const unreadableReason = (
  given: SecretKeys = secretKeys(),
  storedKeyIds: readonly string[] = status.storedKeyIds
): string => {
  const stored = storedKeyIds.length
    ? ` They were encrypted with key ${storedKeyIds.join(' or ')}.`
    : '';
  if (!given.current && !given.previous) {
    return `No key is given (SEERR_SECRETS_KEY_FILE or SEERR_SECRETS_KEY).${stored}`;
  }
  const ids = [given.current?.id, given.previous?.id].filter(Boolean);
  return `The key given (${ids.join(', ')}) isn't the key these secrets were encrypted with.${stored}`;
};
