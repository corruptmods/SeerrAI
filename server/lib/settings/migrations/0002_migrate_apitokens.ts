import JellyfinAPI from '@server/api/jellyfin';
import { MediaServerType } from '@server/constants/server';
import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import type { AllSettings } from '@server/lib/settings';
import type { MigrationContext } from '@server/lib/settings/migrator';
import { getHostname } from '@server/utils/getHostname';

const migrateApiTokens = async (
  settings: any,
  context?: MigrationContext
): Promise<AllSettings> => {
  const mediaServerType = settings.main.mediaServerType;
  // Emby keeps its own settings, with its key, since 0010: the Jellyfin ones
  // are then empty on purpose, and trying to fill them stopped every start.
  if (
    mediaServerType === MediaServerType.EMBY &&
    Array.isArray(settings.migrations) &&
    settings.migrations.includes('0010_media_servers')
  ) {
    return settings;
  }
  if (
    !settings.jellyfin?.apiKey &&
    // A key that couldn't be read is still set: making a new one would
    // replace it (and the admin's token may be unreadable too).
    !context?.unreadable.has('jellyfin.apiKey') &&
    (mediaServerType === MediaServerType.JELLYFIN ||
      mediaServerType === MediaServerType.EMBY)
  ) {
    const userRepository = getRepository(User);
    const admin = await userRepository.findOne({
      where: { id: 1 },
      select: {
        id: true,
        jellyfinAuthToken: true,
        jellyfinUserId: true,
        jellyfinDeviceId: true,
      },
      order: { id: 'ASC' },
    });
    if (!admin) {
      return settings;
    }
    const jellyfinClient = new JellyfinAPI(
      getHostname(settings.jellyfin),
      admin.jellyfinAuthToken,
      admin.jellyfinDeviceId
    );
    jellyfinClient.setUserId(admin.jellyfinUserId ?? '');
    try {
      const apiKey = await jellyfinClient.createApiToken('Seerr');
      settings.jellyfin.apiKey = apiKey;
    } catch {
      throw new Error(
        "Failed to create Jellyfin API token from admin account. Please check your network configuration or edit your settings.json by adding an 'apiKey' field inside of the 'jellyfin' section to fix this issue."
      );
    }
  }
  return settings;
};

export default migrateApiTokens;
