import PlexAPI from '@server/api/plexapi';
import PlexTvAPI from '@server/api/plextv';
import type { PersonalApiKeyAccess } from '@server/constants/apiKeys';
import { PERSONAL_API_KEY_ACCESS } from '@server/constants/apiKeys';
import {
  MOST_BROWSER_APP_SITES,
  browserOriginFrom,
} from '@server/constants/browserApps';
import { ApiErrorCode } from '@server/constants/error';
import { MIN_IMAGE_CACHE_MAX_MB } from '@server/constants/images';
import { MediaType } from '@server/constants/media';
import { cleanThemeDefaults } from '@server/constants/theme';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import { User } from '@server/entity/User';
import type { PlexConnection } from '@server/interfaces/api/plexInterfaces';
import type {
  LogMessage,
  LogsResultsResponse,
  SettingsAboutResponse,
} from '@server/interfaces/api/settingsInterfaces';
import { refreshMusicJobs, scheduledJobs } from '@server/job/schedule';
import animeCheck from '@server/lib/animeCheck';
import type { AvailableCacheIds } from '@server/lib/cache';
import cacheManager from '@server/lib/cache';
import resourceMonitor from '@server/lib/containerResources';
import { cleanFeatureList } from '@server/lib/features';
import {
  runHealthCheck,
  runHealthChecks,
  searchableStuckTitles,
  serviceChecks,
} from '@server/lib/health';
import ImageProxy, { imageConversionAvailable } from '@server/lib/imageproxy';
import matchWatch from '@server/lib/matchWatch';
import { MediaEventType, recordMediaEvent } from '@server/lib/mediaHistory';
import { applyMediaServerLogin } from '@server/lib/mediaServerAdmin';
import {
  MEDIA_ID,
  MEDIA_SERVER_KINDS,
  serverName,
} from '@server/lib/mediaServers';
import type { MusicImageSource } from '@server/lib/music/imageSources';
import { MUSIC_IMAGE_ORIGINS } from '@server/lib/music/imageSources';
import { applyNetworkSettings } from '@server/lib/networkSettings';
import { Permission } from '@server/lib/permissions';
import type { FixBy } from '@server/lib/plexFixMatch';
import {
  canFix,
  fixMatch,
  fixingOn,
  recentFixes,
  undoFix,
} from '@server/lib/plexFixMatch';
import type { MediaServerName } from '@server/lib/plexMatchCheck';
import plexMatchCheck from '@server/lib/plexMatchCheck';
import { plexFullScanner } from '@server/lib/scanners/plex';
import { searchAllMissing } from '@server/lib/searchMissing';
import { cleanSeasons, seasonSettings } from '@server/lib/seasons';
import type { AnimeMode, JobId, MainSettings } from '@server/lib/settings';
import {
  ANIME_MODES,
  animeAutoReasons,
  animeLibrarySetUp,
  getSettings,
} from '@server/lib/settings';
import logger from '@server/logger';
import { isAuthenticated } from '@server/middleware/auth';
import { requireMusicSettings } from '@server/middleware/music';
import { perUserRateLimit } from '@server/middleware/perUserRateLimit';
import { refuseSealedValues } from '@server/middleware/refuseSealed';
import discoverSettingRoutes from '@server/routes/settings/discover';
import { canMakePermissionsChange } from '@server/routes/user';
import { appDataPath } from '@server/utils/appDataVolume';
import { getAppVersion } from '@server/utils/appVersion';
import { dnsCache } from '@server/utils/dnsCache';
import { isProxyAddress } from '@server/utils/trustedProxies';
import { Router } from 'express';
import fs from 'fs';
import { escapeRegExp, merge, omit, set, sortBy } from 'lodash';
import { rescheduleJob, scheduleJob } from 'node-schedule';
import path from 'path';
import { In } from 'typeorm';
import { URL } from 'url';
import { z } from 'zod';
import aiSettingsRoutes from './ai';
import backfillSettingsRoutes from './backfill';
import bazarrSettingsRoutes from './bazarr';
import serverCssRoutes from './customCss';
import downloadClientRoutes from './downloadClients';
import jellyfinSettingsRoutes from './jellyfin';
import libraryAccessRoutes from './libraryAccess';
import lidarrRoutes from './lidarr';
import maintainerrSettingsRoutes from './maintainerr';
import mediaServerRoutes from './mediaServers';
import metadataRoutes from './metadata';
import musicSettingsRoutes from './music';
import notificationRoutes from './notifications';
import oidcSettingsRoutes from './oidc';
import qualityRoutes from './quality';
import radarrRoutes from './radarr';
import siloRoutes from './silo';
import sonarrRoutes from './sonarr';
import tautulliSettingsRoutes from './tautulli';
import traktSettingsRoutes from './trakt';

const settingsRoutes = Router();

settingsRoutes.use(refuseSealedValues);

settingsRoutes.use('/notifications', notificationRoutes);
settingsRoutes.use('/radarr', radarrRoutes);
settingsRoutes.use('/maintainerr', maintainerrSettingsRoutes);
settingsRoutes.use('/trakt', traktSettingsRoutes);
settingsRoutes.use('/bazarr', bazarrSettingsRoutes);
settingsRoutes.use('/tautulli', tautulliSettingsRoutes);
settingsRoutes.use('/backfill', backfillSettingsRoutes);
settingsRoutes.use('/quality', qualityRoutes);
settingsRoutes.use('/download-clients', downloadClientRoutes);
settingsRoutes.use('/ai', aiSettingsRoutes);
settingsRoutes.use('/sonarr', sonarrRoutes);
settingsRoutes.use('/lidarr', lidarrRoutes);
settingsRoutes.use('/music', musicSettingsRoutes);
settingsRoutes.use('/discover', discoverSettingRoutes);
settingsRoutes.use('/metadatas', metadataRoutes);
settingsRoutes.use('/jellyfin', jellyfinSettingsRoutes('jellyfin'));
settingsRoutes.use('/emby', jellyfinSettingsRoutes('emby'));
settingsRoutes.use('/silo', siloRoutes);
settingsRoutes.use('/media-servers', mediaServerRoutes);
settingsRoutes.use('/library-access', libraryAccessRoutes);
settingsRoutes.use('/oidc', oidcSettingsRoutes);
settingsRoutes.use('/appearance/css', serverCssRoutes);

const libraryUpdateSchema = z.object({
  enabled: z.boolean(),
});

/**
 * Main settings as this user may see them. The server API key acts as the
 * owner (user 1) unless it names someone else, so only the owner sees it:
 * another admin holding it could do what only the owner may, such as change
 * another admin's password or make someone an admin.
 */
const filteredMainSettings = (
  user: User | undefined,
  main: MainSettings
): Partial<MainSettings> => (user?.id === 1 ? main : omit(main, 'apiKey'));

settingsRoutes.get('/main', (req, res, next) => {
  const settings = getSettings();

  if (!req.user) {
    return next({ status: 400, message: 'User missing from request.' });
  }

  res.status(200).json(filteredMainSettings(req.user, settings.main));
});

settingsRoutes.post('/main', async (req, res, next) => {
  const settings = getSettings();

  const limitAsked = (req.body as { imageCacheMaxMb?: unknown })
    .imageCacheMaxMb;
  if (limitAsked !== undefined) {
    const mb = Number(limitAsked);
    if (!Number.isInteger(mb) || mb < MIN_IMAGE_CACHE_MAX_MB) {
      return next({
        status: 400,
        message: `The image cache limit must be a whole number of MB, at least ${MIN_IMAGE_CACHE_MAX_MB}.`,
      });
    }
    req.body.imageCacheMaxMb = mb;
  }
  const limitBefore = ImageProxy.sizeLimit();

  const keysAsked = (req.body as { personalApiKeys?: unknown }).personalApiKeys;
  if (
    keysAsked !== undefined &&
    !PERSONAL_API_KEY_ACCESS.includes(keysAsked as PersonalApiKeyAccess)
  ) {
    return next({
      status: 400,
      message: `Personal API keys must be one of: ${PERSONAL_API_KEY_ACCESS.join(', ')}.`,
    });
  }
  const keysBefore = settings.main.personalApiKeys ?? 'off';

  const animeAsked = req.body as { anime?: unknown; animeCheck?: unknown };
  if (
    (animeAsked.anime !== undefined &&
      !(ANIME_MODES as readonly unknown[]).includes(animeAsked.anime)) ||
    (animeAsked.animeCheck !== undefined &&
      typeof animeAsked.animeCheck !== 'boolean')
  ) {
    return next({
      status: 400,
      message: 'Anime must be auto, on or off, and Anime Check true or false.',
    });
  }

  // Only the owner may make new accounts admins, as with any other account.
  const defaultsAsked = (req.body as { defaultPermissions?: number })
    .defaultPermissions;
  if (
    defaultsAsked !== undefined &&
    defaultsAsked !== settings.main.defaultPermissions &&
    !canMakePermissionsChange(defaultsAsked, req.user)
  ) {
    return next({
      status: 403,
      message: 'You do not have permission to grant this level of access',
    });
  }

  // The primary media server is changed only under Settings → Media Servers,
  // the API key only by making a new one.
  const update = omit(req.body, 'mediaServerType', 'apiKey');
  settings.main = merge(settings.main, update);
  // This one sign-in switch applies to each connected server's own.
  applyMediaServerLogin(update.mediaServerLogin);
  await settings.save();

  if (keysAsked !== undefined && keysAsked !== keysBefore) {
    logger.info('Who may make personal API keys changed', {
      label: 'API Key',
      from: keysBefore,
      to: keysAsked,
      changedBy: req.user?.id,
    });
  }

  // A lower limit takes effect now, not at the next cleanup.
  if (ImageProxy.sizeLimit() < limitBefore) {
    ImageProxy.trimToLimit().catch(() => undefined);
  }

  return res.status(200).json(filteredMainSettings(req.user, settings.main));
});

/*
 * The fork's optional features turned off for everyone. Set as a whole list:
 * /main merges, and a merge can't remove a list entry.
 */
settingsRoutes.get('/features', (_req, res) => {
  return res
    .status(200)
    .json({ disabled: getSettings().main.disabledFeatures ?? [] });
});

settingsRoutes.post('/features', async (req, res, next) => {
  const disabled = cleanFeatureList(
    (req.body as { disabled?: unknown }).disabled
  );
  if (!disabled) {
    return next({ status: 400, message: 'A list of features is required.' });
  }
  const settings = getSettings();
  settings.main.disabledFeatures = disabled;
  await settings.save();
  // Music jobs stop while music is off for everyone.
  refreshMusicJobs();
  return res.status(200).json({ disabled });
});

/**
 * iCloud link to the admin-shared "Fix this show" shortcut, offered on every
 * Siri page. Empty for none.
 */
const SHORTCUT_LINK =
  /^https:\/\/(?:www\.)?icloud\.com\/shortcuts\/[0-9a-f]{32}\/?$/i;

settingsRoutes.get('/siri', (_req, res) => {
  return res
    .status(200)
    .json({ shortcutUrl: getSettings().main.siriShortcutUrl ?? '' });
});

settingsRoutes.post('/siri', async (req, res, next) => {
  const asked = (req.body as { shortcutUrl?: unknown }).shortcutUrl;
  const shortcutUrl = typeof asked === 'string' ? asked.trim() : undefined;
  if (
    shortcutUrl === undefined ||
    (shortcutUrl && !SHORTCUT_LINK.test(shortcutUrl))
  ) {
    return next({
      status: 400,
      message:
        'Paste the link iCloud gives when you share the shortcut: https://www.icloud.com/shortcuts/…',
    });
  }
  const settings = getSettings();
  settings.main.siriShortcutUrl = shortcutUrl;
  await settings.save();
  return res.status(200).json({ shortcutUrl });
});

/** Settings → Services → Anime, as GET and POST /settings/anime return it. */
const animeSettingsView = () => {
  const settings = getSettings();
  return {
    mode: settings.main.anime ?? 'auto',
    enabled: settings.animeOn,
    librarySetUp: animeLibrarySetUp(settings.sonarr, settings.radarr),
    // What auto sees, whichever mode is chosen.
    autoReasons: animeAutoReasons(settings.sonarr, settings.radarr),
    check: settings.main.animeCheck !== false,
    excludedCountries: settings.main.animeExcludedCountries ?? [],
  };
};

/*
 * Anime handling: on, off, or auto (on while some Sonarr or Radarr has an
 * anime library or an override rule routes anime); whether Anime Check runs; and what counts as anime:
 * countries whose anime counts only when in Japanese (utils/isAnime), set as
 * a whole list like the features. A POST changes only the fields it sends.
 */
settingsRoutes.get('/anime', (_req, res) => {
  return res.status(200).json(animeSettingsView());
});

settingsRoutes.post('/anime', async (req, res, next) => {
  const body = (req.body ?? {}) as {
    mode?: unknown;
    check?: unknown;
    excludedCountries?: unknown;
  };
  const { mode, check, excludedCountries: asked } = body;
  if (mode === undefined && check === undefined && asked === undefined) {
    return next({
      status: 400,
      message: 'Send a mode, check or excludedCountries to change.',
    });
  }
  if (
    mode !== undefined &&
    !(ANIME_MODES as readonly unknown[]).includes(mode)
  ) {
    return next({
      status: 400,
      message: 'The anime mode must be auto, on or off.',
    });
  }
  if (check !== undefined && typeof check !== 'boolean') {
    return next({
      status: 400,
      message: 'Whether Anime Check runs must be true or false.',
    });
  }
  if (
    asked !== undefined &&
    (!Array.isArray(asked) ||
      asked.some(
        (code) => typeof code !== 'string' || !/^[a-z]{2}$/i.test(code)
      ))
  ) {
    return next({
      status: 400,
      message: 'A list of two-letter country codes is required.',
    });
  }
  const settings = getSettings();
  if (mode !== undefined) {
    settings.main.anime = mode as AnimeMode;
  }
  if (check !== undefined) {
    settings.main.animeCheck = check as boolean;
  }
  if (asked !== undefined) {
    settings.main.animeExcludedCountries = [
      ...new Set((asked as string[]).map((code) => code.toUpperCase())),
    ].sort();
  }
  await settings.save();
  return res.status(200).json(animeSettingsView());
});

/*
 * Server default look (Settings → Appearance) for anyone without their own,
 * and the sign-in page. Users can still choose their own in their profile.
 */
settingsRoutes.get('/appearance', (_req, res) => {
  return res
    .status(200)
    .json({ default: getSettings().fullPublicSettings.themeDefault });
});

settingsRoutes.post('/appearance', async (req, res, next) => {
  const body = req.body as Record<string, unknown>;
  const asked = cleanThemeDefaults(body.default);
  if (!asked || Object.keys(body).some((key) => key !== 'default')) {
    return next({
      status: 400,
      message: 'A mode, accent and dark background are required.',
    });
  }
  const settings = getSettings();
  settings.appearance.default = asked;
  await settings.save();
  return res.status(200).json({ default: asked });
});

/*
 * The server's seasonal themes and their dates (Settings → Appearance).
 * Users can still turn them off for themselves.
 */
settingsRoutes.get('/appearance/seasons', (_req, res) => {
  return res
    .status(200)
    .json({ seasons: seasonSettings(getSettings().appearance.seasons) });
});

settingsRoutes.post('/appearance/seasons', async (req, res, next) => {
  const body = req.body as Record<string, unknown>;
  const settings = getSettings();
  const seasons = cleanSeasons(
    body.seasons,
    seasonSettings(settings.appearance.seasons)
  );
  if (!seasons || Object.keys(body).some((key) => key !== 'seasons')) {
    return next({
      status: 400,
      message:
        'Each season needs to be on or off, with a first and last day such as 10-24.',
    });
  }
  settings.appearance.seasons = seasons;
  await settings.save();
  return res.status(200).json({ seasons });
});

settingsRoutes.get('/network', (req, res) => {
  const settings = getSettings();

  res.status(200).json(settings.network);
});

settingsRoutes.post('/network', async (req, res) => {
  const settings = getSettings();
  const {
    trustedProxies: asked,
    browserApps: browserAsked,
    ...rest
  } = req.body as {
    trustedProxies?: string[];
    browserApps?: { enabled?: boolean; origins?: string[] };
  };

  // Trust These Proxies: kept as entered, each checked as Express will parse
  // it at startup, so a typo can't stop startup or silently trust nothing.
  const trustedProxies = asked
    ?.map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  const invalidProxy = trustedProxies?.find((entry) => !isProxyAddress(entry));
  if (invalidProxy !== undefined) {
    return res.status(400).json({
      message: `"${invalidProxy}" is not an address or range, such as 203.0.113.5 or 203.0.113.0/24.`,
      invalidProxy,
    });
  }

  // Allowed Sites: exact origins, each once.
  const browserEntries = browserAsked?.origins
    ?.map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  const invalidOrigin = browserEntries?.find(
    (entry) => !browserOriginFrom(entry)
  );
  if (invalidOrigin !== undefined) {
    return res.status(400).json({
      message: `"${invalidOrigin}" is not a site address, such as https://watch.pluet.app.`,
      invalidOrigin,
    });
  }
  const browserOrigins = browserEntries && [
    ...new Set(browserEntries.map((entry) => browserOriginFrom(entry) ?? '')),
  ];
  if (browserOrigins && browserOrigins.length > MOST_BROWSER_APP_SITES) {
    return res.status(400).json({
      message: `Allow up to ${MOST_BROWSER_APP_SITES} sites.`,
    });
  }

  const previous = structuredClone(settings.network);
  settings.network = merge(settings.network, rest);
  // Set, not merged: a merge keeps entries past the end of a shorter list.
  if (trustedProxies) {
    settings.network.trustedProxies = trustedProxies;
  }
  if (browserAsked) {
    settings.network.browserApps = {
      enabled:
        typeof browserAsked.enabled === 'boolean'
          ? browserAsked.enabled
          : settings.network.browserApps.enabled,
      origins: browserOrigins ?? settings.network.browserApps.origins,
    };
  }
  await settings.save();
  // In effect from the next request; the proxy check runs in the background.
  applyNetworkSettings(settings.network, previous).catch((e) =>
    logger.error('Could not apply the network settings', {
      label: 'Settings',
      errorMessage: e instanceof Error ? e.message : String(e),
    })
  );

  return res.status(200).json(settings.network);
});

settingsRoutes.post('/main/regenerate', async (req, res, next) => {
  const settings = getSettings();

  if (!req.user) {
    return next({ status: 500, message: 'User missing from request.' });
  }
  // The key acts as the owner, so it is the owner's to replace.
  if (req.user.id !== 1) {
    return next({
      status: 403,
      message: 'Only the owner can regenerate the API key.',
    });
  }

  const main = await settings.regenerateApiKey();

  return res.status(200).json(filteredMainSettings(req.user, main));
});

settingsRoutes.get('/plex', (_req, res) => {
  const settings = getSettings();

  res.status(200).json(settings.plex);
});

settingsRoutes.post('/plex', async (req, res, next) => {
  const userRepository = getRepository(User);
  const settings = getSettings();
  try {
    const admin = await userRepository.findOneOrFail({
      select: { id: true, plexToken: true },
      where: { id: 1 },
    });

    // `connected` and `signIn` are changed only under Settings → Media
    // Servers.
    const changes = omit(req.body, 'connected', 'signIn');

    // Tested before it is used: one that doesn't answer must change nothing.
    const plexClient = new PlexAPI({
      plexToken: admin.plexToken,
      plexSettings: { ...settings.plex, ...changes },
    });

    const result = await plexClient.getStatus();

    if (!result?.MediaContainer?.machineIdentifier) {
      throw new Error('Server not found');
    }

    Object.assign(settings.plex, changes);

    // Plex numbers every server's libraries 1, 2, 3…, so another server's
    // toggles and last scans would land on this one's libraries.
    const machineId = result.MediaContainer.machineIdentifier;
    if (settings.plex.machineId && settings.plex.machineId !== machineId) {
      settings.plex.libraries = [];
      settings.plex.musicLibraries = [];
    }
    settings.plex.machineId = machineId;
    settings.plex.name = result.MediaContainer.friendlyName;

    await settings.save();
  } catch (e) {
    logger.error('Something went wrong testing Plex connection', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to connect to Plex.',
    });
  }

  return res.status(200).json(settings.plex);
});

settingsRoutes.get('/plex/devices/servers', async (req, res, next) => {
  const userRepository = getRepository(User);
  try {
    const admin = await userRepository.findOneOrFail({
      select: { id: true, plexToken: true },
      where: { id: 1 },
    });
    const plexTvClient = admin.plexToken
      ? new PlexTvAPI(admin.plexToken)
      : null;
    const devices = (await plexTvClient?.getDevices())?.filter((device) => {
      return device.provides.includes('server') && device.owned;
    });
    const settings = getSettings();

    if (devices) {
      await Promise.all(
        devices.map(async (device) => {
          const plexDirectConnections: PlexConnection[] = [];

          device.connection.forEach((connection) => {
            const url = new URL(connection.uri);

            if (url.hostname !== connection.address) {
              const plexDirectConnection = { ...connection };
              plexDirectConnection.address = url.hostname;
              plexDirectConnections.push(plexDirectConnection);

              // The IP connection uses HTTP; the plex.direct copy keeps HTTPS.
              connection.protocol = 'http';
            }
          });

          plexDirectConnections.forEach((plexDirectConnection) => {
            device.connection.push(plexDirectConnection);
          });

          await Promise.all(
            device.connection.map(async (connection) => {
              const plexDeviceSettings = {
                ...settings.plex,
                ip: connection.address,
                port: connection.port,
                useSsl: connection.protocol === 'https',
              };
              const plexClient = new PlexAPI({
                plexToken: admin.plexToken,
                plexSettings: plexDeviceSettings,
                timeout: 5000,
              });

              try {
                await plexClient.getStatus();
                connection.status = 200;
                connection.message = 'OK';
              } catch (e) {
                connection.status = 500;
                connection.message = e.message.split(':')[0];
              }
            })
          );
        })
      );
    }
    return res.status(200).json(devices);
  } catch (e) {
    logger.error('Something went wrong retrieving Plex server list', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve Plex server list.',
    });
  }
});

settingsRoutes.get('/plex/library', (_req, res) => {
  const settings = getSettings();

  return res.status(200).json(settings.plex.libraries);
});

settingsRoutes.put('/plex/library/:libraryId', async (req, res, next) => {
  const settings = getSettings();

  const bodyResult = libraryUpdateSchema.safeParse(req.body);

  if (!bodyResult.success) {
    return next({ status: 400, message: 'Invalid request body.' });
  }

  const library = settings.plex.libraries.find(
    (l) => l.id === req.params.libraryId
  );

  if (!library) {
    return next({ status: 404, message: 'Library does not exist.' });
  }

  library.enabled = bodyResult.data.enabled;
  await settings.save();

  return res.status(200).json(library);
});

// Plex music libraries found by the sync below; only while music is on for
// everyone.
settingsRoutes.get('/plex/music-library', requireMusicSettings, (_req, res) => {
  return res.status(200).json(getSettings().plex.musicLibraries ?? []);
});

settingsRoutes.put(
  '/plex/music-library/:libraryId',
  requireMusicSettings,
  async (req, res, next) => {
    const settings = getSettings();
    const bodyResult = libraryUpdateSchema.safeParse(req.body);
    if (!bodyResult.success) {
      return next({ status: 400, message: 'Invalid request body.' });
    }
    const library = (settings.plex.musicLibraries ?? []).find(
      (l) => l.id === req.params.libraryId
    );
    if (!library) {
      return next({ status: 404, message: 'Library does not exist.' });
    }
    library.enabled = bodyResult.data.enabled;
    await settings.save();
    return res.status(200).json(library);
  }
);

settingsRoutes.post('/plex/library/sync', async (_req, res, next) => {
  const settings = getSettings();

  const userRepository = getRepository(User);
  const admin = await userRepository.findOneOrFail({
    select: { id: true, plexToken: true },
    where: { id: 1 },
  });
  const plexapi = new PlexAPI({ plexToken: admin.plexToken });

  try {
    await plexapi.syncLibraries();
  } catch (e) {
    return next({
      status: e.statusCode ?? 500,
      message: e.errorCode ?? ApiErrorCode.Unknown,
    });
  }

  return res.status(200).json(settings.plex.libraries);
});

settingsRoutes.get('/plex/sync', (_req, res) => {
  return res.status(200).json(plexFullScanner.status());
});

settingsRoutes.post('/plex/sync', (req, res) => {
  if (req.body.cancel) {
    plexFullScanner.cancel();
  } else if (req.body.start) {
    plexFullScanner.run();
  }
  return res.status(200).json(plexFullScanner.status());
});

settingsRoutes.get('/health', async (_req, res, next) => {
  try {
    return res.status(200).json(await runHealthChecks());
  } catch (e) {
    return next({ status: 500, message: e.message });
  }
});

/** Only the connected apps, for the pages that list them. */
settingsRoutes.get('/health/services', async (_req, res, next) => {
  try {
    return res.status(200).json(
      (await serviceChecks()).map(({ id, status, reachable }) => ({
        id,
        status,
        reachable: reachable ?? status === 'ok',
      }))
    );
  } catch (e) {
    return next({ status: 500, message: e.message });
  }
});

/** Seerr's container resource usage, with the last day's history. */
settingsRoutes.get('/health/resources', async (_req, res, next) => {
  try {
    return res.status(200).json(await resourceMonitor.history());
  } catch (e) {
    return next({ status: 500, message: e.message });
  }
});

/** One page of one health check's list. */
settingsRoutes.get<{ id: string }>(
  '/health/checks/:id',
  async (req, res, next) => {
    try {
      const check = await runHealthCheck(
        req.params.id,
        Number(req.query.page ?? 1) || 1
      );
      if (!check) {
        return next({ status: 404, message: 'No such check.' });
      }
      return res.status(200).json(check);
    } catch (e) {
      return next({ status: 500, message: e.message });
    }
  }
);

/**
 * Fixes one wrong Plex match listed on the Health page, by key: looks it up
 * in Plex by the Radarr or Sonarr id, matches it, and reads it back.
 */
settingsRoutes.post<never, unknown, { key?: unknown }>(
  '/health/fix-match',
  async (req, res, next) => {
    if (!fixingOn()) {
      return next({
        status: 403,
        message: 'Fixing matches is turned off (Health → Match Check).',
      });
    }
    const key = typeof req.body?.key === 'string' ? req.body.key : '';
    const problem = key ? await matchWatch.findProblem(key) : undefined;
    if (!problem) {
      return next({ status: 404, message: 'That match is not listed now.' });
    }
    if (!canFix(problem)) {
      return next({ status: 400, message: 'Seerr AI can’t fix this one.' });
    }
    try {
      const outcome = await fixMatch(problem, req.user?.id ?? 'auto');
      if (outcome.state === 'fixed' || outcome.state === 'right') {
        await matchWatch.markFixed(problem);
      }
      return res.status(200).json(outcome);
    } catch (e) {
      logger.warn('Could not fix a match in Plex', {
        label: 'Match Check',
        errorMessage: e instanceof Error ? e.message : String(e),
      });
      return next({
        status: 502,
        message: `Plex didn’t take it: ${e instanceof Error ? e.message : String(e)}`,
      });
    }
  }
);

/** Recent match fixes, manual or automatic, newest first. */
settingsRoutes.get('/health/match-fixes', async (_req, res) => {
  const fixes = await recentFixes();
  const ids = [
    ...new Set(
      fixes.flatMap((f) =>
        [f.by, f.undoneBy].filter((by): by is number => typeof by === 'number')
      )
    ),
  ];
  const users = ids.length
    ? await getRepository(User).find({ where: { id: In(ids) } })
    : [];
  const name = (by?: FixBy) =>
    by === undefined
      ? undefined
      : by === 'auto'
        ? null
        : (users.find((u) => u.id === by)?.displayName ?? null);
  return res.status(200).json({
    fixes: fixes.map((f) => ({
      ...f,
      byName: name(f.by),
      undoneByName: name(f.undoneBy),
    })),
  });
});

/** Reverts a fix to Plex's previous match. */
settingsRoutes.post<{ id: string }>(
  '/health/match-fixes/:id/undo',
  async (req, res, next) => {
    try {
      const fix = await undoFix(req.params.id, req.user?.id ?? 'auto');
      return res.status(200).json(fix);
    } catch (e) {
      return next({
        status: 400,
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }
);

/**
 * Searches Radarr and Sonarr for everything the health page lists as stuck
 * and searchable. Films go to each Radarr in one command; a series missing a
 * whole aired season gets a season search.
 */
settingsRoutes.post('/health/search-all-missing', async (req, res, next) => {
  try {
    const titles = await searchableStuckTitles();
    const result = await searchAllMissing(titles);

    for (const media of result.searched) {
      await recordMediaEvent({
        tmdbId: media.tmdbId,
        mediaType: media.mediaType,
        type: MediaEventType.SEARCHED,
        userId: req.user?.id,
        detail: 'Search all, from the health page',
      });
    }

    logger.info('Searched for everything missing', {
      label: 'Health',
      titles: result.titles,
      episodes: result.episodes,
      failed: result.failed.length,
      by: req.user?.displayName,
    });

    return res.status(200).json({
      titles: result.titles,
      episodes: result.episodes,
      failed: result.failed.length,
    });
  } catch (e) {
    return next({ status: 500, message: e.message });
  }
});

/**
 * Deletes requests no longer linked to a title (listed on the health page);
 * they can't be sent, shown or fulfilled. Only rows with no title are
 * touched; their seasons, episode picks and watchers go with them.
 */
settingsRoutes.delete('/health/unlinked-requests', async (req, res, next) => {
  try {
    const removed = await getRepository(MediaRequest).manager.transaction(
      async (manager) => {
        const count = await manager
          .getRepository(MediaRequest)
          .createQueryBuilder('request')
          .where('request.mediaId IS NULL')
          .getCount();
        await manager
          .createQueryBuilder()
          .delete()
          .from(MediaRequest)
          .where('mediaId IS NULL')
          .execute();
        return count;
      }
    );

    logger.info('Removed requests no longer linked to a title', {
      label: 'Health',
      removed,
      by: req.user?.displayName,
    });

    return res.status(200).json({ removed });
  } catch (e) {
    return next({ status: 500, message: e.message });
  }
});

settingsRoutes.get(
  '/plex/users',
  isAuthenticated(Permission.MANAGE_USERS),
  async (req, res, next) => {
    const userRepository = getRepository(User);
    const qb = userRepository.createQueryBuilder('user');

    try {
      const admin = await userRepository.findOneOrFail({
        select: { id: true, plexToken: true },
        where: { id: 1 },
      });
      const plexApi = new PlexTvAPI(admin.plexToken ?? '');
      const plexUsers = (await plexApi.getUsers()).MediaContainer.User.map(
        (user) => user.$
      ).filter((user) => user.email);

      const unimportedPlexUsers: {
        id: string;
        title: string;
        username: string;
        email: string;
        thumb: string;
      }[] = [];

      const plexIds = plexUsers.map((plexUser) => plexUser.id);
      const plexEmails = plexUsers.map((plexUser) =>
        plexUser.email.toLowerCase()
      );
      if (!plexIds.length) plexIds.push('-1');
      if (!plexEmails.length) plexEmails.push('@');

      const existingUsers = await qb
        .where('user.plexId IN (:...plexIds)', { plexIds })
        .orWhere('user.email IN (:...plexEmails)', { plexEmails })
        .getMany();

      await Promise.all(
        plexUsers.map(async (plexUser) => {
          if (
            !existingUsers.find(
              (user) =>
                user.plexId === parseInt(plexUser.id) ||
                user.email === plexUser.email.toLowerCase()
            ) &&
            (await plexApi.checkUserAccess(parseInt(plexUser.id)))
          ) {
            unimportedPlexUsers.push(plexUser);
          }
        })
      );

      return res.status(200).json(sortBy(unimportedPlexUsers, 'username'));
    } catch (e) {
      logger.error('Something went wrong getting unimported Plex users', {
        label: 'API',
        errorMessage: e.message,
      });
      next({
        status: 500,
        message: 'Unable to retrieve unimported Plex users.',
      });
    }
  }
);

settingsRoutes.get(
  '/logs',
  perUserRateLimit({ windowMs: 60 * 1000, limit: 50 }),
  (req, res, next) => {
    const pageSize = req.query.take ? Number(req.query.take) : 25;
    const skip = req.query.skip ? Number(req.query.skip) : 0;
    const search = (req.query.search as string) ?? '';
    const searchRegexp = new RegExp(escapeRegExp(search), 'i');

    let filter: string[] = [];
    switch (req.query.filter) {
      case 'debug':
        filter.push('debug');
      // falls through
      case 'info':
        filter.push('info');
      // falls through
      case 'warn':
        filter.push('warn');
      // falls through
      case 'error':
        filter.push('error');
        break;
      default:
        filter = ['debug', 'info', 'warn', 'error'];
    }

    const logFile = process.env.CONFIG_DIRECTORY
      ? `${process.env.CONFIG_DIRECTORY}/logs/.machinelogs.json`
      : path.join(__dirname, '../../../config/logs/.machinelogs.json');
    const logs: LogMessage[] = [];
    const logMessageProperties = [
      'timestamp',
      'level',
      'label',
      'message',
      'data',
    ];

    const deepValueStrings = (obj: Record<string, unknown>): string[] => {
      const values = [];

      for (const val of Object.values(obj)) {
        if (typeof val === 'string') {
          values.push(val);
        } else if (typeof val === 'number') {
          values.push(val.toString());
        } else if (val !== null && typeof val === 'object') {
          values.push(...deepValueStrings(val as Record<string, unknown>));
        }
      }

      return values;
    };

    try {
      fs.readFileSync(logFile, 'utf-8')
        .split('\n')
        .forEach((line) => {
          if (!line.length) return;

          let logMessage;
          try {
            logMessage = JSON.parse(line);
          } catch {
            // A line cut short by a crash or a full disk.
            return;
          }

          if (!filter.includes(logMessage.level)) {
            return;
          }

          if (
            !Object.keys(logMessage).every((key) =>
              logMessageProperties.includes(key)
            )
          ) {
            Object.keys(logMessage)
              .filter((prop) => !logMessageProperties.includes(prop))
              .forEach((prop) => {
                set(logMessage, `data.${prop}`, logMessage[prop]);
              });
          }

          if (req.query.search) {
            if (
              // label and data can be undefined
              !searchRegexp.test(logMessage.label ?? '') &&
              !searchRegexp.test(logMessage.message) &&
              !deepValueStrings(logMessage.data ?? {}).some((val) =>
                searchRegexp.test(val)
              )
            ) {
              return;
            }
          }

          logs.push(logMessage);
        });

      const displayedLogs = logs.reverse().slice(skip, skip + pageSize);

      return res.status(200).json({
        pageInfo: {
          pages: Math.ceil(logs.length / pageSize),
          pageSize,
          results: logs.length,
          page: Math.ceil(skip / pageSize) + 1,
        },
        results: displayedLogs,
      } as LogsResultsResponse);
    } catch (error) {
      logger.error('Something went wrong while retrieving logs', {
        label: 'Logs',
        errorMessage: error.message,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve logs.',
      });
    }
  }
);

/** Last Match Check: folders the media server matched to another title. */
settingsRoutes.get('/plex-match-check', async (_req, res) => {
  return res.status(200).json(await plexMatchCheck.lastReport());
});

/** Last Match Check findings for one title, if any. */
settingsRoutes.get<
  never,
  unknown,
  never,
  {
    mediaType: 'movie' | 'tv';
    tmdbId?: string;
    tvdbId?: string;
    key?: string;
  }
>('/plex-match-check/title', async (req, res) => {
  const tmdbId = req.query.tmdbId ? Number(req.query.tmdbId) : undefined;
  // Every server's id for the title, so a wrong match is found whichever
  // server's id the page passed.
  const media = tmdbId
    ? await getRepository(Media).findOne({
        where: {
          tmdbId,
          mediaType:
            req.query.mediaType === 'tv' ? MediaType.TV : MediaType.MOVIE,
        },
      })
    : null;
  const keys = media
    ? MEDIA_SERVER_KINDS.flatMap((kind) =>
        MEDIA_ID[kind].flatMap((column) => {
          const key = media[column];
          return key
            ? [{ mediaServer: serverName(kind) as MediaServerName, key }]
            : [];
        })
      )
    : [];
  // The passed key doesn't say which server it is from, so it is used (as a
  // Plex rating key) only when Seerr doesn't have the title.
  const problems = await plexMatchCheck.problemFor(
    req.query.mediaType === 'tv' ? 'series' : 'movie',
    {
      tmdbId,
      tvdbId: req.query.tvdbId ? Number(req.query.tvdbId) : undefined,
      key: media ? undefined : req.query.key,
      keys,
    }
  );
  // Newer findings from the new-request check replace older ones: one
  // problem per server, newest first.
  if (media) {
    const recent = await matchWatch.openProblems(media.id);
    const servers = new Set(recent.map((p) => p.mediaServer ?? 'Plex'));
    problems.splice(
      0,
      problems.length,
      ...recent,
      ...problems.filter((p) => !servers.has(p.mediaServer ?? 'Plex'))
    );
  }
  // `problem` is the first, for pages that show only one.
  return res.status(200).json({ problem: problems[0] ?? null, problems });
});

/** Last Anime Check report: series and movies that disagree with Seerr. */
settingsRoutes.get('/anime-check', async (_req, res) => {
  return res.status(200).json(await animeCheck.lastReport());
});

/** A scheduled job as the jobs list shows it; `off` when switched off. */
const jobView = (job: (typeof scheduledJobs)[number]) => ({
  id: job.id,
  name: job.name,
  type: job.type,
  interval: job.interval,
  cronSchedule: job.cronSchedule,
  nextExecutionTime: job.job.nextInvocation(),
  running: job.running ? job.running() : false,
  off: job.off ? job.off() : false,
});

settingsRoutes.get('/jobs', (_req, res) => {
  return res.status(200).json(scheduledJobs.map(jobView));
});

settingsRoutes.post<{ jobId: string }>('/jobs/:jobId/run', (req, res, next) => {
  const scheduledJob = scheduledJobs.find((job) => job.id === req.params.jobId);

  if (!scheduledJob) {
    return next({ status: 404, message: 'Job not found.' });
  }
  if (scheduledJob.off?.()) {
    return next({
      status: 409,
      message: `${scheduledJob.name} is off, so it can't run.`,
    });
  }

  scheduledJob.job.invoke();

  return res.status(200).json(jobView(scheduledJob));
});

settingsRoutes.post<{ jobId: JobId }>(
  '/jobs/:jobId/cancel',
  (req, res, next) => {
    const scheduledJob = scheduledJobs.find(
      (job) => job.id === req.params.jobId
    );

    if (!scheduledJob) {
      return next({ status: 404, message: 'Job not found.' });
    }

    if (scheduledJob.cancelFn) {
      scheduledJob.cancelFn();
    }

    return res.status(200).json(jobView(scheduledJob));
  }
);

settingsRoutes.post<{ jobId: JobId }>(
  '/jobs/:jobId/schedule',
  async (req, res, next) => {
    const scheduledJob = scheduledJobs.find(
      (job) => job.id === req.params.jobId
    );

    if (!scheduledJob) {
      return next({ status: 404, message: 'Job not found.' });
    }

    // Tried on its own first: rescheduleJob stops the job before reading the
    // new schedule, and takes a blank one as every minute.
    const wanted: unknown = req.body.schedule;
    const probe =
      typeof wanted === 'string' && wanted.trim()
        ? scheduleJob(wanted, () => undefined)
        : null;
    if (!probe) {
      return next({ status: 400, message: 'Invalid job schedule.' });
    }
    probe.cancel();

    const result = rescheduleJob(scheduledJob.job, req.body.schedule);
    const settings = getSettings();

    if (result) {
      settings.jobs[scheduledJob.id].schedule = req.body.schedule;
      await settings.save();

      scheduledJob.cronSchedule = req.body.schedule;

      return res.status(200).json(jobView(scheduledJob));
    } else {
      return next({ status: 400, message: 'Invalid job schedule.' });
    }
  }
);

settingsRoutes.get('/cache', async (_req, res) => {
  const cacheManagerCaches = cacheManager.getAllCaches();

  const apiCaches = Object.values(cacheManagerCaches).map((cache) => ({
    id: cache.id,
    name: cache.name,
    stats: cache.getStats(),
  }));

  const [
    tmdbImageCache,
    tvdbImageCache,
    avatarImageCache,
    musicImageCaches,
    total,
    conversion,
  ] = await Promise.all([
    ImageProxy.getImageStats('tmdb'),
    ImageProxy.getImageStats('tvdb'),
    ImageProxy.getImageStats('avatar'),
    // Music covers and artist images from their three hosts, combined.
    Promise.all(
      (Object.keys(MUSIC_IMAGE_ORIGINS) as MusicImageSource[]).map((source) =>
        ImageProxy.getImageStats(source)
      )
    ),
    ImageProxy.getTotalSize(),
    imageConversionAvailable(),
  ]);

  return res.status(200).json({
    apiCaches,
    imageCache: {
      tmdb: tmdbImageCache,
      tvdb: tvdbImageCache,
      avatar: avatarImageCache,
      music: musicImageCaches.reduce(
        (sum, cache) => ({
          size: sum.size + cache.size,
          imageCount: sum.imageCount + cache.imageCount,
        }),
        { size: 0, imageCount: 0 }
      ),
    },
    imageCacheTotal: {
      size: total,
      limit: ImageProxy.sizeLimit(),
      conversion,
    },
    // Left out while the DNS cache is off, which hides its sections.
    dnsCache: dnsCache && {
      stats: dnsCache.getStats(),
      entries: dnsCache.getCacheEntries(),
    },
  });
});

settingsRoutes.post('/cache/images/flush', async (_req, res, next) => {
  try {
    await ImageProxy.clearAll();
    return res.status(204).send();
  } catch (e) {
    logger.error('Could not clear the image cache', {
      label: 'Image Cache',
      errorMessage: e.message,
    });
    next({ status: 500, message: 'The image cache could not be cleared.' });
  }
});

settingsRoutes.post<{ cacheId: AvailableCacheIds }>(
  '/cache/:cacheId/flush',
  (req, res, next) => {
    const cache = cacheManager.getCache(req.params.cacheId);

    if (cache) {
      cache.flush();
      return res.status(204).send();
    }

    next({ status: 404, message: 'Cache not found.' });
  }
);

settingsRoutes.post<{ dnsEntry: string }>(
  '/cache/dns/:dnsEntry/flush',
  (req, res, next) => {
    const dnsEntry = req.params.dnsEntry;

    if (dnsCache) {
      dnsCache.clear(dnsEntry);
      return res.status(204).send();
    }

    next({ status: 404, message: 'Cache not found.' });
  }
);

settingsRoutes.post(
  '/initialize',
  isAuthenticated(Permission.ADMIN),
  async (_req, res) => {
    const settings = getSettings();

    settings.public.initialized = true;
    await settings.save();

    return res.status(200).json(settings.public);
  }
);

settingsRoutes.get('/about', async (req, res) => {
  const mediaRepository = getRepository(Media);
  const mediaRequestRepository = getRepository(MediaRequest);

  const totalMediaItems = await mediaRepository.count();
  const totalRequests = await mediaRequestRepository.count();

  return res.status(200).json({
    version: getAppVersion(),
    totalMediaItems,
    totalRequests,
    tz: process.env.TZ,
    appDataPath: appDataPath(),
  } as SettingsAboutResponse);
});

export default settingsRoutes;
