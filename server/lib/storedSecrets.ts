import dataSource from '@server/datasource';
import {
  SecretColumnTransformer,
  noteSecretsStatus,
  openSecret,
  sealSecret,
  secretKeys,
  secretsStatus,
  unreadableReason,
} from '@server/lib/secrets';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import type { DataSource } from 'typeorm';

/** A database column marked with secretColumn. */
export interface SecretColumnRef {
  table: string;
  column: string;
  primary: string;
  transformer: SecretColumnTransformer;
}

/** Every column holding a secret, found by its transformer. */
export const secretColumns = (source: DataSource = dataSource) =>
  source.entityMetadatas.flatMap((metadata) => {
    const primary = metadata.primaryColumns;
    if (primary.length !== 1) {
      return [];
    }
    return metadata.columns.flatMap((column): SecretColumnRef[] =>
      column.transformer instanceof SecretColumnTransformer
        ? [
            {
              table: metadata.tableName,
              column: column.databaseName,
              primary: primary[0].databaseName,
              transformer: column.transformer,
            },
          ]
        : []
    );
  });

/** What a pass over the database found or did. */
export interface DatabaseSecretsPass {
  /** Plain values encrypted with the current key. */
  encrypted: number;
  /** Values encrypted again: with the new key, or for the right column. */
  reencrypted: number;
  /** Values written back as plain text, with no current key. */
  decrypted: number;
  /** Values no key given opens, by `table.column`. */
  unreadable: Record<string, number>;
}

const BATCH = 500;

/**
 * Goes through every secret column, a batch at a time, and stores each value
 * as asked: encrypted with the current key, or plain without one. Values no
 * key opens are counted and left alone. With `write` off it only counts.
 * Safe to stop part-way and run again: each row is written on its own, and
 * only if it still holds what was read.
 */
export const passDatabaseSecrets = async (
  write = true,
  source: DataSource = dataSource
): Promise<DatabaseSecretsPass> => {
  const result: DatabaseSecretsPass = {
    encrypted: 0,
    reencrypted: 0,
    decrypted: 0,
    unreadable: {},
  };
  const keys = secretKeys();
  const postgres = source.options.type === 'postgres';
  const param = (n: number) => (postgres ? `$${n}` : '?');
  const q = (name: string) => source.driver.escape(name);

  for (const ref of secretColumns(source)) {
    const { aad, aliasAads } = ref.transformer;
    let after: number | string | null = null;
    for (;;) {
      const rows: Record<string, unknown>[] = await source.query(
        `SELECT ${q(ref.primary)} AS "id", ${q(ref.column)} AS "value" FROM ${q(
          ref.table
        )} WHERE ${q(ref.column)} IS NOT NULL AND ${q(ref.column)} <> ''${
          after === null ? '' : ` AND ${q(ref.primary)} > ${param(1)}`
        } ORDER BY ${q(ref.primary)} LIMIT ${BATCH}`,
        after === null ? [] : [after]
      );
      if (!rows.length) {
        break;
      }
      after = rows[rows.length - 1].id as number | string;

      for (const row of rows) {
        const value = String(row.value);
        const opened = openSecret(value, aad, aliasAads, keys);
        if (!opened.readable) {
          const name = `${ref.table}.${ref.column}`;
          result.unreadable[name] = (result.unreadable[name] ?? 0) + 1;
          continue;
        }
        let next: string | undefined;
        if (opened.stored === 'plain') {
          if (keys.current) {
            next = sealSecret(opened.value, aad, keys);
            result.encrypted++;
          }
        } else if (!opened.current) {
          next = keys.current
            ? sealSecret(opened.value, aad, keys)
            : opened.value;
          if (keys.current) {
            result.reencrypted++;
          } else {
            result.decrypted++;
          }
        }
        if (next !== undefined && write) {
          await source.query(
            `UPDATE ${q(ref.table)} SET ${q(ref.column)} = ${param(1)} WHERE ${q(
              ref.primary
            )} = ${param(2)} AND ${q(ref.column)} = ${param(3)}`,
            [next, row.id, value]
          );
        }
      }
    }
  }
  return result;
};

const total = (counts: Record<string, number>) =>
  Object.values(counts).reduce((sum, n) => sum + n, 0);

/**
 * At startup, after settings are loaded: stores every secret in the database
 * as asked, and says what happened, how rotating or turning encryption off
 * went, and what can't be read.
 */
export const storeSecretsAtStartup = async (): Promise<void> => {
  const keys = secretKeys();
  const settings = getSettings();
  const opened = settings.openedSecrets;
  const label = 'Secrets';

  // Nothing to do, and nothing to say, for an install that never used a key.
  if (
    !keys.current &&
    !keys.previous &&
    !opened.unreadable &&
    !secretsStatus().storedKeyIds.length
  ) {
    const scan = await passDatabaseSecrets(false);
    noteSecretsStatus({ databaseUnreadable: total(scan.unreadable) });
    if (!total(scan.unreadable)) {
      return;
    }
  }

  const pass = await passDatabaseSecrets(true);
  const databaseUnreadable = total(pass.unreadable);
  noteSecretsStatus({ databaseUnreadable });
  // settings.json carries the old key's id while anything needs it; it is
  // written only if that changed (loading wrote whatever else needed it).
  await settings.saveIfKeyIdsChanged();

  if (keys.current) {
    const encrypted = opened.plain + pass.encrypted;
    if (encrypted) {
      logger.info(
        `Encrypted ${encrypted} stored secret${encrypted === 1 ? '' : 's'} with key ${keys.current.id}.`,
        { label }
      );
    }
    const rotated = opened.stale + pass.reencrypted;
    if (rotated) {
      logger.info(
        `Encrypted ${rotated} stored secret${rotated === 1 ? '' : 's'} again with the new key ${keys.current.id}.`,
        { label }
      );
    }
  } else if (keys.previous) {
    const decrypted = opened.stale + pass.decrypted;
    logger.info(
      `Encryption of stored secrets is off: ${decrypted} secret${decrypted === 1 ? ' is' : 's are'} now stored as plain text.`,
      { label }
    );
  }

  const unreadable = opened.unreadable + databaseUnreadable;
  if (unreadable) {
    logger.error(
      `${unreadable} stored secret${unreadable === 1 ? '' : 's'} can't be read, so ${unreadable === 1 ? 'it acts' : 'they act'} as unset. ${unreadableReason(keys)} Give that key and restart; nothing is deleted meanwhile.`,
      {
        label,
        settings: settings.unreadableSecrets(),
        database: pass.unreadable,
      }
    );
  } else if (keys.previous) {
    logger.info(
      'Every stored secret is readable without the previous key: SEERR_SECRETS_PREVIOUS_KEY_FILE (or SEERR_SECRETS_PREVIOUS_KEY) can now be removed.',
      { label }
    );
  }
};
