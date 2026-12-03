import type { AllSettings } from '@server/lib/settings';
import logger from '@server/logger';
import fs from 'fs/promises';
import path from 'path';

const migrationsDir = path.join(__dirname, 'migrations');

/**
 * Writes a settings file readable only by Seerr's own user. chmod covers a
 * file that already existed; not every filesystem supports it.
 */
export const writeSettingsFile = async (
  file: string,
  data: string
): Promise<void> => {
  await fs.writeFile(file, data, { mode: 0o600 });
  await fs.chmod(file, 0o600).catch(() => undefined);
};

/** settings.json's text for some settings. */
export type SettingsSerializer = (settings: AllSettings) => string;

const plainJson: SettingsSerializer = (settings) =>
  JSON.stringify(settings, undefined, ' ');

/**
 * Runs the settings migrations on `settings` (secrets already opened, so
 * migrations see plain values). `serialize` writes them back (sealing
 * secrets again), and `original` is the file as read, kept as the backup
 * so the backup never holds secrets in plain text that the file didn't.
 */
export const runMigrations = async (
  settings: AllSettings,
  SETTINGS_PATH: string,
  serialize: SettingsSerializer = plainJson,
  original?: string
): Promise<AllSettings> => {
  let migrated = settings;

  try {
    // Keep the previous backup in memory, then back up the current settings.
    const BACKUP_PATH = SETTINGS_PATH.replace('.json', '.old.json');
    let oldBackup: string | null = null;
    try {
      oldBackup = await fs.readFile(BACKUP_PATH, 'utf-8');
    } catch {
      /* empty */
    }
    await writeSettingsFile(BACKUP_PATH, original ?? plainJson(settings));

    const migrations = (await fs.readdir(migrationsDir)).filter(
      (file) => file.endsWith('.js') || file.endsWith('.ts')
    );

    const settingsBefore = JSON.stringify(migrated);

    for (const migration of migrations) {
      try {
        logger.debug(`Checking migration '${migration}'...`, {
          label: 'Settings Migrator',
        });
        const { default: migrationFn } = await import(
          path.join(migrationsDir, migration)
        );
        const newSettings = await migrationFn(structuredClone(migrated));
        if (JSON.stringify(migrated) !== JSON.stringify(newSettings)) {
          logger.debug(`Migration '${migration}' has been applied.`, {
            label: 'Settings Migrator',
          });
        }
        migrated = newSettings;
      } catch (e) {
        // A failed migration stops Seerr.
        logger.error(
          `Error while running migration '${migration}': ${e.message}\n${e.stack}`,
          {
            label: 'Settings Migrator',
          }
        );
        logger.error(
          'A common cause for this error is a permission issue with your configuration folder, a network issue or a corrupted database.',
          {
            label: 'Settings Migrator',
          }
        );
        process.exit();
      }
    }

    const settingsAfter = JSON.stringify(migrated);

    if (settingsBefore !== settingsAfter) {
      // Verify the migrated settings were written.
      const text = serialize(migrated);
      await writeSettingsFile(SETTINGS_PATH, text);
      const fileSaved = await fs.readFile(SETTINGS_PATH, 'utf-8');
      if (fileSaved !== text) {
        throw new Error('Unable to save settings after migration.');
      }
    } else if (oldBackup) {
      // Nothing migrated: restore the previous backup so it doesn't equal
      // settings.json.
      await writeSettingsFile(BACKUP_PATH, oldBackup.toString());
    }
  } catch (e) {
    // A failed migration stops Seerr.
    logger.error(
      `Something went wrong while running settings migrations: ${e.message}`,
      {
        label: 'Settings Migrator',
      }
    );
    logger.error(
      'A common cause for this issue is a permission error of your configuration folder.',
      {
        label: 'Settings Migrator',
      }
    );
    process.exit();
  }

  return migrated;
};
