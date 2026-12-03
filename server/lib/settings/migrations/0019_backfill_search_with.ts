import type { AllSettings } from '@server/lib/settings';
import type { MigrationContext } from '@server/lib/settings/migrator';

/**
 * Backfill can now search via Sonarr, Radarr and Lidarr as well as Prowlarr.
 * Installs from before keep searching as they did: with Prowlarr when it is
 * set up; without it Backfill couldn't run, so it now searches the *arrs.
 * Runs only while the choice is unset, so it never overrides an admin's.
 */
const migrateBackfillSearchWith = (
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  settings: any,
  context?: MigrationContext
): AllSettings => {
  const backfill = settings.backfill;
  if (
    !backfill ||
    typeof backfill !== 'object' ||
    ['prowlarr', 'arrs', 'both'].includes(backfill.searchWith)
  ) {
    return settings;
  }
  const prowlarr = backfill.prowlarr;
  // A key that couldn't be read is still set up.
  const hasKey =
    !!prowlarr?.apiKey || !!context?.unreadable.has('backfill.prowlarr.apiKey');
  backfill.searchWith =
    prowlarr && prowlarr.hostname && hasKey ? 'prowlarr' : 'arrs';
  return settings;
};

export default migrateBackfillSearchWith;
