import type {
  TmdbMovieDetails,
  TmdbTvDetails,
} from '@server/api/themoviedb/interfaces';
import { MediaType } from '@server/constants/media';
import type { ProfileService } from '@server/constants/requestDefaults';
import { mappedFolder } from '@server/constants/requestDefaults';
import type { SeriesType } from '@server/constants/seriesType';
import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import type { OverrideRulesResult } from '@server/lib/overrideRules';
import { Permission } from '@server/lib/permissions';
import { radarrRouting } from '@server/lib/radarrRouting';
import { chosenServerFor, defaultServerFor } from '@server/lib/requestServers';
import type { RadarrSettings, SonarrSettings } from '@server/lib/settings';
import { sonarrRouting } from '@server/lib/sonarrRouting';
import logger from '@server/logger';
import { isEqual, sortBy } from 'lodash';
import type { Repository } from 'typeorm';

/**
 * Whether someone may choose a request's server, quality profile, folder and
 * tags; everyone else gets the defaults.
 */
export const choosesAdvancedOptions = (user?: User | null): boolean =>
  !!user?.hasPermission(
    [Permission.REQUEST_ADVANCED, Permission.MANAGE_REQUESTS],
    { type: 'or' }
  );

/**
 * The quality profile someone saved for their requests to a server, while
 * they may choose profiles. Anime uses their anime one only where the server
 * has an anime profile of its own, as anime routing does.
 */
export const savedProfileFor = (
  user: User | null | undefined,
  service: ProfileService,
  server: { id: number; activeAnimeProfileId?: number },
  anime = false
): number | undefined => {
  if (!choosesAdvancedOptions(user)) {
    return undefined;
  }
  const forAnime =
    service !== 'lidarr' && anime && !!server.activeAnimeProfileId;
  return user?.settings?.defaultProfiles?.find(
    (entry) =>
      entry.service === service &&
      entry.serverId === server.id &&
      !!entry.anime === forAnime
  )?.profileId;
};

/**
 * The requester's saved profile for a request sent without one, if they may
 * still choose profiles and the server still has it; else nothing, so the
 * server's default is used.
 */
export const requesterProfile = async ({
  userId,
  service,
  server,
  anime,
  profiles,
  users = getRepository(User),
}: {
  userId?: number;
  service: ProfileService;
  server: { id: number; name: string; activeAnimeProfileId?: number };
  anime?: boolean;
  /** The server's quality profiles, asked only when there is one to check. */
  profiles: () => Promise<{ id: number }[]>;
  /** Where to read the requester, e.g. inside the sending transaction. */
  users?: Pick<Repository<User>, 'findOne'>;
}): Promise<number | undefined> => {
  if (!userId) {
    return undefined;
  }
  const user = await users.findOne({ where: { id: userId } });
  const saved = savedProfileFor(user, service, server, anime);
  if (!saved) {
    return undefined;
  }
  try {
    if ((await profiles()).some((profile) => profile.id === saved)) {
      return saved;
    }
    logger.info(
      'The requester’s default quality profile is gone; using the server’s',
      { label: 'Media Request', server: server.name, profileId: saved }
    );
  } catch (e) {
    logger.warn('Could not check the requester’s default quality profile', {
      label: 'Media Request',
      server: server.name,
      errorMessage: e instanceof Error ? e.message : String(e),
    });
  }
  return undefined;
};

/** The Radarr or Sonarr server a movie or series request goes to, if any. */
export const targetServerFor = (request: {
  type: MediaType;
  serverId?: number | null;
  is4k?: boolean;
}): RadarrSettings | SonarrSettings | undefined =>
  (chosenServerFor(request) ?? defaultServerFor(request)) as
    RadarrSettings | SonarrSettings | undefined;

interface RoutedTitle {
  type: MediaType;
  server: RadarrSettings | SonarrSettings;
  tmdbMedia: TmdbMovieDetails | TmdbTvDetails;
  requester: User;
  seriesType?: SeriesType | null;
  animeSetting?: boolean | null;
}

/**
 * What a movie or series is sent with when its request names nothing, as
 * MediaRequestSubscriber works it out. The folder still depends on the
 * profile's mapping (mappedFolder).
 */
export const sentDefaults = ({
  type,
  server,
  tmdbMedia,
  requester,
  seriesType,
  animeSetting,
}: RoutedTitle) => {
  const movie = type === MediaType.MOVIE;
  const routing = movie
    ? {
        ...radarrRouting(
          tmdbMedia,
          server as RadarrSettings,
          seriesType,
          animeSetting
        ),
        languageProfile: undefined,
      }
    : sonarrRouting(
        tmdbMedia,
        server as SonarrSettings,
        seriesType,
        animeSetting
      );
  return {
    profileId:
      savedProfileFor(
        requester,
        movie ? 'radarr' : 'sonarr',
        server,
        routing.anime
      ) ?? routing.qualityProfile,
    rootFolder: routing.rootFolder,
    languageProfileId: routing.languageProfile,
    tags: routing.tags,
  };
};

/** A request's profile, folder and tags; null or undefined is "not chosen". */
export interface RequestOptions {
  profileId?: number | null;
  rootFolder?: string | null;
  languageProfileId?: number | null;
  tags?: number[] | null;
}

/**
 * A request's options without those that only repeat the defaults. The request
 * window sends every field, touched or not; saved as chosen, an untouched one
 * would outlast a later change to the title's anime setting, a saved profile
 * or the server's defaults. One a matching rule also sets is kept: it was
 * picked over the rule, or is the rule's.
 */
export const withoutDefaults = (
  options: RequestOptions,
  title: RoutedTitle,
  rule: Pick<OverrideRulesResult, 'profileId' | 'rootFolder' | 'tags'>,
  /** The tags the rules were given, which they return when none matches. */
  askedTags: number[] | null | undefined = options.tags
): RequestOptions => {
  const defaults = sentDefaults(title);
  const profileId =
    options.profileId === defaults.profileId && !rule.profileId
      ? null
      : options.profileId;
  const folder =
    mappedFolder(title.server, profileId || defaults.profileId) ??
    defaults.rootFolder;
  return {
    profileId,
    rootFolder:
      options.rootFolder === folder && !rule.rootFolder
        ? null
        : options.rootFolder,
    languageProfileId:
      options.languageProfileId === defaults.languageProfileId
        ? null
        : options.languageProfileId,
    tags:
      options.tags &&
      rule.tags === (askedTags ?? null) &&
      isEqual(sortBy(options.tags), sortBy(defaults.tags))
        ? null
        : options.tags,
  };
};

/**
 * The folder an edited movie or series request is saved with: the one its
 * quality profile maps to on its server, unless a request manager picked
 * another; else the folder given.
 */
export const editedRequestFolder = ({
  editor,
  type,
  serverId,
  is4k,
  profileId,
  rootFolder,
}: {
  editor?: User;
  type: MediaType;
  serverId?: number | null;
  is4k: boolean;
  profileId?: number | null;
  rootFolder?: string;
}): string | undefined => {
  if (rootFolder && editor?.hasPermission(Permission.MANAGE_REQUESTS)) {
    return rootFolder;
  }
  return (
    mappedFolder(targetServerFor({ type, serverId, is4k }), profileId) ??
    rootFolder
  );
};
