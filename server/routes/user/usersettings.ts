import type { JellyfinLoginResponse } from '@server/api/jellyfin';
import JellyfinAPI from '@server/api/jellyfin';
import PlexTvAPI from '@server/api/plextv';
import PushoverAPI from '@server/api/pushover';
import type { SiloAccount } from '@server/api/silo/types';
import type {
  ApiKeyCreatedResponse,
  ApiKeyLifetime,
  ApiKeyListResponse,
  SiriKeyResponse,
} from '@server/constants/apiKeys';
import {
  API_KEY_LIFETIMES,
  DEFAULT_API_KEY_LIFETIME,
  MAX_API_KEYS_PER_PERSON,
  MAX_API_KEY_NAME_LENGTH,
} from '@server/constants/apiKeys';
import { ApiErrorCode } from '@server/constants/error';
import {
  cleanNavHidden,
  cleanNavOrder,
  isDefaultNavOrder,
} from '@server/constants/navigation';
import { cleanDefaultProfiles } from '@server/constants/requestDefaults';
import { cleanAppearance } from '@server/constants/theme';
import { UserType, maskedToken } from '@server/constants/user';
import { getRepository } from '@server/datasource';
import DiscoverSlider from '@server/entity/DiscoverSlider';
import OidcLink from '@server/entity/OidcLink';
import { User } from '@server/entity/User';
import UserApiKey from '@server/entity/UserApiKey';
import UserPasskey from '@server/entity/UserPasskey';
import { UserSettings } from '@server/entity/UserSettings';
import type {
  UserSettingsGeneralResponse,
  UserSettingsNotificationsResponse,
} from '@server/interfaces/api/userSettingsInterfaces';
import {
  DiscoverNetworksError,
  sanitizeDiscoverNetworks,
} from '@server/lib/discoverNetworks';
import { sendEmailConfirmation } from '@server/lib/emailConfirmation';
import { cleanFeatureList, featureEnabled } from '@server/lib/features';
import { mayEditUser, mayManageUser } from '@server/lib/manageUser';
import type {
  JellyfinFamilyKind,
  MediaServerKind,
} from '@server/lib/mediaServers';
import {
  USERNAME,
  USER_ID,
  USER_TYPE,
  connectedServers,
  hostnameFor,
  isConnected,
  isJellyfinFamily,
  jellyfinAccountColumns,
  jellyfinFamily,
  primaryServer,
  serverName,
} from '@server/lib/mediaServers';
import { Notification } from '@server/lib/notifications';
import { linkUsable, usableProviderLinks } from '@server/lib/oidc';
import { passkeySummary } from '@server/lib/passkeys';
import { Permission } from '@server/lib/permissions';
import {
  apiKeyStatus,
  expiresAtFor,
  keySummary,
  makeKey,
} from '@server/lib/personalApiKeys';
import { cleanSeasonNote, seasonNoteValue } from '@server/lib/seasons';
import { getSettings } from '@server/lib/settings';
import { endSessions } from '@server/lib/signIn';
import { addressGroupOf } from '@server/lib/signInLimiter';
import type { SiloEpoch } from '@server/lib/silo';
import {
  SILO_RESETTING,
  siloEpoch,
  siloEpochCurrent,
  siloResetPending,
} from '@server/lib/silo';
import {
  SiloSignInError,
  assertSiloSignInEpoch,
  cancelSiloDevice,
  checkSiloDevice,
  siloAvatarPath,
  siloPasswordSignIn,
  siloProfiles,
  startSiloDevice,
} from '@server/lib/siloAccounts';
import { forgetWatched } from '@server/lib/watched';
import logger from '@server/logger';
import { isAuthenticated } from '@server/middleware/auth';
import { refuseSealedValues } from '@server/middleware/refuseSealed';
import { quickConnectSecret } from '@server/routes/auth';
import { checkAvatarChanged } from '@server/routes/avatarproxy';
import { ApiError } from '@server/types/error';
import {
  isOwnProfile,
  isOwnProfileOrAdmin,
} from '@server/utils/profileMiddleware';
import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import gravatarUrl from 'gravatar-url';
import net from 'net';
import { In, IsNull, LessThan, MoreThan, Not, Or } from 'typeorm';
import { z } from 'zod';
import { canMakePermissionsChange } from '.';
import personalCssRoutes from './customCss';

/**
 * Trakt usernames: letters, digits, dots, dashes and underscores, not only
 * dots ("." and ".." would change which Trakt page is read).
 */
const TRAKT_USERNAME = /^(?=.*[\w-])[\w.-]{1,64}$/;

const userSettingsRoutes = Router({ mergeParams: true });

userSettingsRoutes.use(refuseSealedValues);

userSettingsRoutes.use('/css', personalCssRoutes);

userSettingsRoutes.get<{ id: string }, UserSettingsGeneralResponse>(
  '/main',
  isOwnProfileOrAdmin(),
  async (req, res, next) => {
    const {
      main: { defaultQuotas },
    } = getSettings();
    const userRepository = getRepository(User);

    try {
      const user = await userRepository.findOne({
        where: { id: Number(req.params.id) },
      });

      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }

      return res.status(200).json({
        username: user.username,
        email: user.email,
        locale: user.settings?.locale,
        discoverRegion: user.settings?.discoverRegion,
        streamingRegion: user.settings?.streamingRegion,
        originalLanguage: user.settings?.originalLanguage,
        movieQuotaLimit: user.movieQuotaLimit,
        movieQuotaDays: user.movieQuotaDays,
        tvQuotaLimit: user.tvQuotaLimit,
        tvQuotaDays: user.tvQuotaDays,
        musicQuotaLimit: user.musicQuotaLimit,
        musicQuotaDays: user.musicQuotaDays,
        playlistLink: user.playlistLink,
        globalMovieQuotaDays: defaultQuotas.movie.quotaDays,
        globalMovieQuotaLimit: defaultQuotas.movie.quotaLimit,
        globalTvQuotaDays: defaultQuotas.tv.quotaDays,
        globalTvQuotaLimit: defaultQuotas.tv.quotaLimit,
        globalMusicQuotaDays: defaultQuotas.music?.quotaDays,
        globalMusicQuotaLimit: defaultQuotas.music?.quotaLimit,
        watchlistSyncMovies: user.settings?.watchlistSyncMovies,
        watchlistSyncTv: user.settings?.watchlistSyncTv,
        traktUsername: user.settings?.traktUsername ?? null,
        defaultProfiles: user.settings?.defaultProfiles ?? [],
      });
    } catch (e) {
      next({ status: 500, message: e.message });
    }
  }
);

userSettingsRoutes.post<
  { id: string },
  UserSettingsGeneralResponse,
  UserSettingsGeneralResponse
>('/main', isOwnProfileOrAdmin(), async (req, res, next) => {
  const userRepository = getRepository(User);

  try {
    const user = await userRepository.findOne({
      where: { id: Number(req.params.id) },
    });

    if (!user) {
      return next({ status: 404, message: 'User not found.' });
    }

    // Only the owner changes the owner's or another admin's settings: an
    // admin's email receives their password reset link.
    if (!mayEditUser(req.user, user)) {
      return next({
        status: 403,
        message: "You do not have permission to modify this user's settings.",
      });
    }

    const oldEmail = user.email;
    // The email receives password reset links, so as with a password, a key
    // can't change it: never a personal key, and the server's key only for
    // another user. Leaving it out, or the same address in other case, keeps it.
    const byKey =
      req.authMethod === 'personalKey' ||
      (req.authMethod !== 'session' && req.user?.id === user.id);
    const sameEmail = (a?: string, b?: string) =>
      (a ?? '').toLowerCase() === (b ?? '').toLowerCase();
    user.username = req.body.username;
    if (user.userType !== UserType.PLEX) {
      user.email =
        byKey && (!req.body.email || sameEmail(req.body.email, oldEmail))
          ? oldEmail
          : req.body.email ||
            user.jellyfinUsername ||
            user.embyUsername ||
            user.email;
    }

    if (byKey && !sameEmail(oldEmail, user.email)) {
      return next({
        status: 403,
        message:
          'An email address can only be changed while signed in, not with a key.',
      });
    }

    const existingUser = await userRepository.findOne({
      where: { email: user.email, id: Not(user.id) },
    });

    if (oldEmail !== user.email && existingUser) {
      throw new ApiError(400, ApiErrorCode.InvalidEmail);
    }

    // An email someone sets on themselves is unconfirmed until confirmed from
    // the link sent to it. One the owner or a user manager sets, the owner's
    // own, or their server username counts as confirmed.
    const emailChanged = !sameEmail(oldEmail, user.email);
    if (emailChanged) {
      user.emailVerified =
        user.id === 1 ||
        req.user?.id !== user.id ||
        [user.jellyfinUsername, user.embyUsername, user.siloUsername].some(
          (name) => sameEmail(name ?? undefined, user.email)
        );
    }

    // Only user managers may change quotas.
    if (
      !user.hasPermission(Permission.MANAGE_USERS) &&
      req.user?.id !== user.id
    ) {
      user.movieQuotaDays = req.body.movieQuotaDays;
      user.movieQuotaLimit = req.body.movieQuotaLimit;
      user.tvQuotaDays = req.body.tvQuotaDays;
      user.tvQuotaLimit = req.body.tvQuotaLimit;
      user.musicQuotaDays = req.body.musicQuotaDays;
      user.musicQuotaLimit = req.body.musicQuotaLimit;
      // Left as it is by pages and apps that don't send it.
      if (typeof req.body.playlistLink === 'boolean') {
        user.playlistLink = req.body.playlistLink;
      }
    }

    // A Trakt username in Trakt's format; blank clears it.
    const traktUsername =
      typeof req.body.traktUsername === 'string'
        ? req.body.traktUsername.trim()
        : undefined;
    if (traktUsername && !TRAKT_USERNAME.test(traktUsername)) {
      return next({
        status: 400,
        message: 'That is not a Trakt username.',
      });
    }

    // Saved profiles for servers that exist; left out keeps them.
    const defaultProfiles =
      req.body.defaultProfiles === undefined
        ? undefined
        : cleanDefaultProfiles(req.body.defaultProfiles).filter((entry) =>
            (getSettings()[entry.service] ?? []).some(
              (server) => server.id === entry.serverId
            )
          );

    if (!user.settings) {
      user.settings = new UserSettings({
        user,
        defaultProfiles,
        locale: req.body.locale,
        discoverRegion: req.body.discoverRegion,
        streamingRegion: req.body.streamingRegion,
        originalLanguage: req.body.originalLanguage,
        watchlistSyncMovies: req.body.watchlistSyncMovies,
        watchlistSyncTv: req.body.watchlistSyncTv,
        traktUsername: traktUsername || null,
      });
    } else {
      user.settings.locale = req.body.locale;
      user.settings.discoverRegion = req.body.discoverRegion;
      user.settings.streamingRegion = req.body.streamingRegion;
      user.settings.originalLanguage = req.body.originalLanguage;
      user.settings.watchlistSyncMovies = req.body.watchlistSyncMovies;
      user.settings.watchlistSyncTv = req.body.watchlistSyncTv;
      if (traktUsername !== undefined) {
        const renamed =
          (user.settings.traktUsername ?? null) !== (traktUsername || null);
        user.settings.traktUsername = traktUsername || null;
        // Their Trakt history is read afresh under a new name.
        if (renamed) {
          forgetWatched(user.id);
        }
      }
      if (defaultProfiles !== undefined) {
        user.settings.defaultProfiles = defaultProfiles;
      }
    }

    const savedUser = await userRepository.save(user);
    if (emailChanged && !savedUser.emailVerified) {
      void sendEmailConfirmation(savedUser);
    }

    return res.status(200).json({
      username: savedUser.username,
      locale: savedUser.settings?.locale,
      discoverRegion: savedUser.settings?.discoverRegion,
      streamingRegion: savedUser.settings?.streamingRegion,
      originalLanguage: savedUser.settings?.originalLanguage,
      watchlistSyncMovies: savedUser.settings?.watchlistSyncMovies,
      watchlistSyncTv: savedUser.settings?.watchlistSyncTv,
      traktUsername: savedUser.settings?.traktUsername ?? null,
      defaultProfiles: savedUser.settings?.defaultProfiles ?? [],
      email: savedUser.email,
    });
  } catch (e) {
    if (e.errorCode) {
      return next({
        status: e.statusCode,
        message: e.errorCode,
      });
    }
    return next({ status: 500, message: e.message });
  }
});

userSettingsRoutes.get<{ id: string }, { hasPassword: boolean }>(
  '/password',
  isOwnProfileOrAdmin(),
  async (req, res, next) => {
    const userRepository = getRepository(User);

    try {
      const user = await userRepository.findOne({
        where: { id: Number(req.params.id) },
        select: { id: true, password: true },
      });

      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }

      return res.status(200).json({ hasPassword: !!user.password });
    } catch (e) {
      next({ status: 500, message: e.message });
    }
  }
);

userSettingsRoutes.post<
  { id: string },
  null,
  { currentPassword?: string; newPassword: string }
>('/password', isOwnProfileOrAdmin(), async (req, res, next) => {
  const userRepository = getRepository(User);

  try {
    const user = await userRepository.findOne({
      where: { id: Number(req.params.id) },
    });

    const userWithPassword = await userRepository.findOne({
      select: { id: true, password: true },
      where: { id: Number(req.params.id) },
    });

    if (!user || !userWithPassword) {
      return next({ status: 404, message: 'User not found.' });
    }

    if (req.body.newPassword.length < 8) {
      return next({
        status: 400,
        message: 'Password must be at least 8 characters.',
      });
    }

    if (!mayEditUser(req.user, user)) {
      return next({
        status: 403,
        message: "You do not have permission to modify this user's password.",
      });
    }

    // A key can't set a sign-in password: never a personal key, and the
    // server's key only for another user, as an admin would.
    if (
      req.authMethod === 'personalKey' ||
      (req.authMethod !== 'session' && req.user?.id === user.id)
    ) {
      return next({
        status: 403,
        message: 'A password can only be set while signed in, not with a key.',
      });
    }

    // A user manager editing someone else sets it without the current one.
    if (
      req.user?.hasPermission(Permission.MANAGE_USERS) &&
      req.user?.id !== user.id
    ) {
      await user.setPassword(req.body.newPassword);
      await userRepository.update(user.id, { password: user.password });
      // Sign out everywhere: the new password is the only way back in.
      await endSessions(user.id);
      logger.debug('Password overriden by user.', {
        label: 'User Settings',
        userEmail: user.email,
        changingUser: req.user.email,
      });
      return res.status(204).send();
    }

    // Check currentPassword when one is set; only the copy loaded with the
    // password has it.
    if (
      userWithPassword.password &&
      (!req.body.currentPassword ||
        !(await userWithPassword.passwordMatch(req.body.currentPassword)))
    ) {
      logger.debug(
        'Attempt to change password for user failed. Invalid current password provided.',
        { label: 'User Settings', userEmail: user.email }
      );
      return next({ status: 403, message: 'Current password is invalid.' });
    }

    await user.setPassword(req.body.newPassword);
    await userRepository.update(user.id, { password: user.password });
    // Sign out everywhere else; this session stays.
    await endSessions(user.id, req.sessionID);

    return res.status(204).send();
  } catch (e) {
    next({ status: 500, message: e.message });
  }
});

/*
 * Linked accounts: one per connected media server. Linking needs a sign-in
 * there, an account no other user has, and access to that server. It changes
 * the account type only for a password-only account.
 */

/**
 * Session only, never a key: linking a sign-in or setting a password would
 * let a possibly leaked key become a full sign-in.
 */
const signedInOnly = (req: Request, _res: Response, next: NextFunction) =>
  req.authMethod === 'session'
    ? next()
    : next({
        status: 403,
        message: 'This can only be done while signed in, not with a key.',
      });

/** The address Jellyfin and Emby are told a sign-in comes from. */
const clientIpOf = (req: Request): string | undefined => {
  const ip = req.ip;
  if (ip && net.isIPv4(ip)) {
    return ip;
  }
  if (ip && net.isIPv6(ip)) {
    return ip.startsWith('::ffff:') ? ip.substring(7) : ip;
  }
  return undefined;
};

/** The device id Seerr signs in to Jellyfin or Emby with for this user. */
const deviceIdFor = (user: User): string =>
  Buffer.from(
    user.id === 1 ? 'BOT_seerr' : `BOT_seerr_${user.username ?? ''}`
  ).toString('base64');

/**
 * The server POST and DELETE /linked-accounts/jellyfin act on: Jellyfin, or
 * Emby when it is the one connected (for callers from before Emby had its
 * own routes).
 */
const jellyfinRouteKind = (user?: Partial<User>): JellyfinFamilyKind =>
  user?.jellyfinUserId || isConnected('jellyfin') || !isConnected('emby')
    ? 'jellyfin'
    : 'emby';

/** Links a Jellyfin or Emby account the user signed in to. */
const linkJellyfinAccount = async (
  user: User,
  kind: JellyfinFamilyKind,
  account: JellyfinLoginResponse,
  deviceId: string
): Promise<{ status: number; body?: unknown }> => {
  const userRepository = getRepository(User);

  if (
    await userRepository.exists({
      where: { [USER_ID[kind]]: account.User.Id },
    })
  ) {
    return {
      status: 422,
      body: {
        message: 'The specified account is already linked to a Seerr user',
      },
    };
  }

  if (account.User.Policy?.IsDisabled) {
    return {
      status: 403,
      body: {
        code: ApiErrorCode.AccountDisabled,
        message: `This ${serverName(kind)} account is switched off.`,
      },
    };
  }

  await userRepository.update(user.id, {
    ...jellyfinAccountColumns(kind, {
      userId: account.User.Id,
      username: account.User.Name,
      authToken: account.AccessToken,
      deviceId,
    }),
    // Only a password account takes this server's account type.
    ...(user.userType === UserType.LOCAL ? { userType: USER_TYPE[kind] } : {}),
  });

  return { status: 204 };
};

/**
 * Unlinks a media server account if the user can still sign in afterwards
 * (password, another connected server's account, or an enabled single
 * sign-on provider). The owner keeps their primary server account, and
 * their Plex account while Plex is connected: Seerr reaches Plex with it.
 */
const unlinkAccount = async (
  req: Request,
  userId: number,
  kind: MediaServerKind
): Promise<{ status: number; body?: unknown }> => {
  const userRepository = getRepository(User);
  const user = await userRepository
    .createQueryBuilder('user')
    .addSelect('user.password')
    .where({ id: userId })
    .getOne();

  if (!user) {
    return { status: 404, body: { message: 'User not found.' } };
  }

  // Only the owner may unlink another admin's account.
  if (!mayEditUser(req.user, user)) {
    return {
      status: 403,
      body: {
        message: "You do not have permission to modify this user's settings.",
      },
    };
  }

  if (user.id === 1 && kind === primaryServer()) {
    return {
      status: 400,
      body: {
        message: `The owner's ${serverName(kind)} account cannot be unlinked while ${serverName(kind)} is the primary media server.`,
      },
    };
  }
  if (user.id === 1 && kind === 'plex' && isConnected('plex')) {
    return {
      status: 400,
      body: {
        message:
          "The owner's Plex account cannot be unlinked while Plex is connected: Seerr reaches Plex with it.",
      },
    };
  }
  // A Jellyfin or Emby server with no account chosen for Seerr is read as
  // the owner's (jellyfinAdmin); without it, scans fail.
  if (
    user.id === 1 &&
    isJellyfinFamily(kind) &&
    isConnected(kind) &&
    !jellyfinFamily(kind).adminUserId
  ) {
    return {
      status: 400,
      body: {
        message: `The owner's ${serverName(kind)} account cannot be unlinked while Seerr reads ${serverName(kind)} as it. Reconnect ${serverName(kind)} in Settings → Media Servers with another administrator first.`,
      },
    };
  }

  const others = connectedServers().filter(
    (other) => other !== kind && !!user[USER_ID[other]]
  );
  if (
    !user.password &&
    others.length === 0 &&
    (await usableProviderLinks(user.id)).length === 0
  ) {
    return {
      status: 400,
      body: {
        message:
          'Set a password first, or link another account: without one this person could not sign in.',
      },
    };
  }

  const changes: Partial<User> =
    kind === 'plex'
      ? {
          plexId: null,
          plexUsername: null,
          plexToken: null,
          plexTokenExpiredAt: null,
        }
      : kind === 'silo'
        ? { siloUserId: null, siloUsername: null, siloProfileId: null }
        : jellyfinAccountColumns(kind, {
            userId: null,
            username: null,
            authToken: null,
            deviceId: null,
          });

  // The account type moves to another linked account, primary server
  // first, else it becomes a password account.
  if (user.userType === USER_TYPE[kind]) {
    const next = others[0];
    changes.userType = next ? USER_TYPE[next] : UserType.LOCAL;
    if (next && isJellyfinFamily(next)) {
      changes.avatar = `/avatarproxy/${user[USER_ID[next]]}`;
    } else if (next === 'silo' && user.siloUserId) {
      changes.avatar = siloAvatarPath(user.siloUserId);
    } else if (!next && user.avatar.startsWith('/avatarproxy/')) {
      // The avatar came from the account being unlinked.
      changes.avatar = gravatarUrl(user.email || 'none', {
        default: 'mm',
        size: 200,
      });
    }
  }

  await userRepository.update(user.id, changes);
  // Whoever signed in through that account must not stay signed in.
  await endSessions(
    user.id,
    req.user?.id === user.id ? req.sessionID : undefined
  );
  return { status: 204 };
};

userSettingsRoutes.post<{ id: string }>(
  '/linked-accounts/plex',
  isOwnProfile(),
  signedInOnly,
  async (req, res) => {
    const userRepository = getRepository(User);
    const user = req.user;

    if (!user) {
      return res.status(404).json({ code: ApiErrorCode.Unauthorized });
    }
    if (!isConnected('plex')) {
      return res.status(500).json({ message: 'Plex login is disabled' });
    }

    try {
      const account = await new PlexTvAPI(req.body.authToken).getUser();

      // Refuse an account that is already linked.
      if (await userRepository.exists({ where: { plexId: account.id } })) {
        return res.status(422).json({
          message: 'This Plex account is already linked to a Seerr user',
        });
      }

      // A Plex or password account must link the Plex account with its own
      // email. Jellyfin and Emby users have their username as email, so it
      // can't be compared.
      if (
        (user.userType === UserType.PLEX || user.userType === UserType.LOCAL) &&
        user.email !== account.email.toLowerCase()
      ) {
        return res.status(422).json({
          message:
            'This Plex account is registered under a different email address.',
        });
      }

      // The owner must share the Plex server with this account.
      const owner = await userRepository.findOneOrFail({
        select: { id: true, plexId: true, plexToken: true },
        where: { id: 1 },
      });
      if (
        account.id !== owner.plexId &&
        !(await new PlexTvAPI(owner.plexToken ?? '').checkUserAccess(
          account.id
        ))
      ) {
        return res.status(403).json({
          message: 'This Plex account does not have access to the Plex server.',
        });
      }

      await userRepository.update(user.id, {
        plexId: account.id,
        plexUsername: account.username,
        plexToken: account.authToken,
        plexTokenExpiredAt: null,
        // Only a password account becomes a Plex account.
        ...(user.userType === UserType.LOCAL
          ? { userType: UserType.PLEX }
          : {}),
      });

      return res.status(204).send();
    } catch (e) {
      logger.error('Failed to link Plex account to user.', {
        label: 'API',
        ip: req.ip,
        errorMessage: e.message,
      });
      return res.status(401).json({ code: ApiErrorCode.InvalidAuthToken });
    }
  }
);

userSettingsRoutes.delete<{ id: string }>(
  '/linked-accounts/plex',
  isOwnProfileOrAdmin(),
  async (req, res) => {
    try {
      const { status, body } = await unlinkAccount(
        req,
        Number(req.params.id),
        'plex'
      );
      return body ? res.status(status).json(body) : res.status(status).send();
    } catch (e) {
      return res.status(500).json({ message: e.message });
    }
  }
);

/** Links a Jellyfin or Emby account by username and password. */
const linkWithPassword =
  (kindOf: () => JellyfinFamilyKind) =>
  async (
    req: Request<
      { id: string },
      unknown,
      { username: string; password: string }
    >,
    res: Response
  ) => {
    const userRepository = getRepository(User);
    const user = req.user;

    if (!user) {
      return res.status(401).json({ code: ApiErrorCode.Unauthorized });
    }
    const kind = kindOf();
    if (!isConnected(kind)) {
      return res
        .status(500)
        .json({ message: `${serverName(kind)} login is disabled` });
    }

    // Refuse an account that is already linked.
    if (
      await userRepository.exists({
        where: { [USERNAME[kind]]: req.body.username },
      })
    ) {
      return res.status(422).json({
        message: 'The specified account is already linked to a Seerr user',
      });
    }

    const deviceId = deviceIdFor(user);
    const jellyfinserver = new JellyfinAPI(
      hostnameFor(kind),
      undefined,
      deviceId,
      kind
    );

    try {
      const account = await jellyfinserver.login(
        req.body.username,
        req.body.password,
        clientIpOf(req)
      );
      const { status, body } = await linkJellyfinAccount(
        user,
        kind,
        account,
        deviceId
      );
      return body ? res.status(status).json(body) : res.status(status).send();
    } catch (e) {
      logger.error('Failed to link account to user.', {
        label: 'API',
        ip: req.ip,
        error: e,
      });
      if (
        e instanceof ApiError &&
        e.errorCode === ApiErrorCode.InvalidCredentials
      ) {
        return res.status(401).json({ code: e.errorCode });
      }

      return res.status(500).send();
    }
  };

userSettingsRoutes.post<{ id: string }>(
  '/linked-accounts/jellyfin',
  isOwnProfile(),
  signedInOnly,
  linkWithPassword(() => jellyfinRouteKind())
);

userSettingsRoutes.post<{ id: string }>(
  '/linked-accounts/emby',
  isOwnProfile(),
  signedInOnly,
  linkWithPassword(() => 'emby')
);

userSettingsRoutes.delete<{ id: string }>(
  '/linked-accounts/jellyfin',
  isOwnProfileOrAdmin(),
  async (req, res) => {
    try {
      const target = await getRepository(User).findOne({
        select: { id: true, jellyfinUserId: true },
        where: { id: Number(req.params.id) },
      });
      const { status, body } = await unlinkAccount(
        req,
        Number(req.params.id),
        jellyfinRouteKind(target ?? undefined)
      );
      return body ? res.status(status).json(body) : res.status(status).send();
    } catch (e) {
      return res.status(500).json({ message: e.message });
    }
  }
);

userSettingsRoutes.delete<{ id: string }>(
  '/linked-accounts/emby',
  isOwnProfileOrAdmin(),
  async (req, res) => {
    try {
      const { status, body } = await unlinkAccount(
        req,
        Number(req.params.id),
        'emby'
      );
      return body ? res.status(status).json(body) : res.status(status).send();
    } catch (e) {
      return res.status(500).json({ message: e.message });
    }
  }
);

/*
 * Linking a Silo account: by signing in to Silo (name and password), or with
 * a code approved in Silo. Seerr AI signs out of Silo again at once either
 * way. Their profile is then chosen with My profile (none: every profile).
 */

/** Links the Silo account the user just proved is theirs. */
const linkSiloAccount = async (
  user: User,
  account: SiloAccount,
  epoch: SiloEpoch
): Promise<{ status: number; body?: unknown }> => {
  const userRepository = getRepository(User);
  // The account is the Silo's that answered: refused if a reset was marked
  // since, before anything here is read or written for it.
  assertSiloSignInEpoch(epoch);
  if (await userRepository.exists({ where: { siloUserId: account.id } })) {
    return {
      status: 422,
      body: {
        message: 'The specified account is already linked to a Seerr user',
      },
    };
  }
  const local = user.userType === UserType.LOCAL;
  assertSiloSignInEpoch(epoch);
  await userRepository.update(user.id, {
    siloUserId: account.id,
    siloUsername: account.username,
    siloProfileId: null,
    siloRelinkUntil: null,
    // Only a password account takes Silo's account type, and its picture.
    ...(local
      ? { userType: UserType.SILO, avatar: siloAvatarPath(account.id) }
      : {}),
  });
  return { status: 204 };
};

/** A failed Silo sign-in while linking, as the page shows it. */
const siloLinkFailure = (res: Response, e: unknown) => {
  if (e instanceof SiloSignInError) {
    return res
      .status(e.status)
      .json(
        e.reason === 'credentials'
          ? { code: ApiErrorCode.InvalidCredentials, message: e.message }
          : e.reason === 'passwordChange'
            ? { code: ApiErrorCode.PasswordChangeRequired, message: e.message }
            : { message: e.message }
      );
  }
  logger.error('Failed to link a Silo account', {
    label: 'API',
    errorMessage: e instanceof Error ? e.message : String(e),
  });
  return res.status(500).json({ message: 'Silo could not be linked.' });
};

const siloLinkBody = z.object({
  username: z.string().min(1).max(256),
  password: z.string().max(1024).optional().default(''),
});
const siloHandleBody = z.object({
  handle: z.string().regex(/^[a-f0-9]{48}$/),
});

userSettingsRoutes.post<{ id: string }>(
  '/linked-accounts/silo',
  isOwnProfile(),
  signedInOnly,
  async (req, res) => {
    const user = req.user;
    if (!user) {
      return res.status(401).json({ code: ApiErrorCode.Unauthorized });
    }
    if (!isConnected('silo')) {
      return res.status(400).json({ message: 'Silo is not connected.' });
    }
    const parsed = siloLinkBody.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Enter a username.' });
    }
    try {
      const epoch = siloEpoch();
      const account = await siloPasswordSignIn(
        parsed.data.username,
        parsed.data.password
      );
      const { status, body } = await linkSiloAccount(user, account, epoch);
      return body ? res.status(status).json(body) : res.status(status).send();
    } catch (e) {
      return siloLinkFailure(res, e);
    }
  }
);

userSettingsRoutes.post<{ id: string }>(
  '/linked-accounts/silo/device/start',
  isOwnProfile(),
  signedInOnly,
  async (req, res) => {
    if (!req.user) {
      return res.status(401).json({ code: ApiErrorCode.Unauthorized });
    }
    if (!isConnected('silo')) {
      return res.status(400).json({ message: 'Silo is not connected.' });
    }
    try {
      return res
        .status(200)
        .json(await startSiloDevice(addressGroupOf(req.ip), req.user.id));
    } catch (e) {
      return siloLinkFailure(res, e);
    }
  }
);

userSettingsRoutes.post<{ id: string }>(
  '/linked-accounts/silo/device/check',
  isOwnProfile(),
  signedInOnly,
  async (req, res) => {
    const user = req.user;
    if (!user) {
      return res.status(401).json({ code: ApiErrorCode.Unauthorized });
    }
    const parsed = siloHandleBody.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid request body.' });
    }
    try {
      const check = await checkSiloDevice(parsed.data.handle, user.id);
      if (check.status !== 'approved') {
        return res.status(200).json(check);
      }
      const { status, body } = await linkSiloAccount(
        user,
        check.account,
        check.epoch
      );
      return status === 204
        ? res.status(200).json({ status: 'approved' })
        : res.status(status).json(body);
    } catch (e) {
      return siloLinkFailure(res, e);
    }
  }
);

/** Withdraws a code someone started for linking and no longer wants. */
userSettingsRoutes.post<{ id: string }>(
  '/linked-accounts/silo/device/cancel',
  isOwnProfile(),
  signedInOnly,
  async (req, res) => {
    if (!req.user) {
      return res.status(401).json({ code: ApiErrorCode.Unauthorized });
    }
    const parsed = siloHandleBody.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid request body.' });
    }
    // Only their own code; anyone else's handle changes nothing.
    await cancelSiloDevice(parsed.data.handle, req.user.id);
    return res.status(204).send();
  }
);

userSettingsRoutes.delete<{ id: string }>(
  '/linked-accounts/silo',
  isOwnProfileOrAdmin(),
  async (req, res) => {
    try {
      const { status, body } = await unlinkAccount(
        req,
        Number(req.params.id),
        'silo'
      );
      return body ? res.status(status).json(body) : res.status(status).send();
    } catch (e) {
      return res.status(500).json({ message: e.message });
    }
  }
);

/** The user whose Silo profile is read or chosen, if the caller may. */
const siloProfileOwner = async (
  req: Request
): Promise<{ status: number; message?: string; user?: User }> => {
  const user = await getRepository(User).findOne({
    where: { id: Number(req.params.id) },
  });
  if (!user) return { status: 404, message: 'User not found.' };
  if (!mayEditUser(req.user, user)) {
    return {
      status: 403,
      message: "You do not have permission to modify this user's settings.",
    };
  }
  if (!user.siloUserId) {
    return { status: 404, message: 'No Silo account is linked.' };
  }
  if (!isConnected('silo')) {
    return { status: 400, message: 'Silo is not connected.' };
  }
  // Their link names an account on the old Silo until a different one's
  // reset is done.
  if (siloResetPending()) {
    return { status: 503, message: SILO_RESETTING };
  }
  return { status: 200, user };
};

/*
 * "My profile": the household profile on their Silo account that is theirs.
 * None chosen counts every profile on the account.
 */
userSettingsRoutes.get<{ id: string }>(
  '/linked-accounts/silo/profiles',
  isOwnProfileOrAdmin(),
  async (req, res) => {
    const { status, message, user } = await siloProfileOwner(req);
    if (!user) return res.status(status).json({ message });
    try {
      const epoch = siloEpoch();
      const profiles = await siloProfiles(user.siloUserId ?? '');
      if (!siloEpochCurrent(epoch)) {
        return res.status(503).json({ message: SILO_RESETTING });
      }
      return res.status(200).json({
        profileId: user.siloProfileId ?? null,
        profiles: profiles.map((profile) => ({
          id: profile.id,
          name: profile.name,
          primary: profile.is_primary,
          child: !!profile.is_child,
        })),
      });
    } catch (e) {
      logger.warn("Could not read a Silo account's profiles", {
        label: 'API',
        errorMessage: e instanceof Error ? e.message : String(e),
      });
      return res
        .status(502)
        .json({ message: "Silo's profiles could not be read." });
    }
  }
);

userSettingsRoutes.put<{ id: string }>(
  '/linked-accounts/silo/profile',
  isOwnProfileOrAdmin(),
  async (req, res) => {
    const parsed = z
      .object({ profileId: z.string().min(1).max(128).nullable() })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: 'Invalid request body.' });
    }
    const { status, message, user } = await siloProfileOwner(req);
    if (!user) return res.status(status).json({ message });
    const { profileId } = parsed.data;
    const epoch = siloEpoch();
    if (profileId) {
      let profiles;
      try {
        profiles = await siloProfiles(user.siloUserId ?? '');
      } catch {
        return res
          .status(502)
          .json({ message: "Silo's profiles could not be read." });
      }
      if (!profiles.some((profile) => profile.id === profileId)) {
        return res
          .status(400)
          .json({ message: 'That profile is not on their Silo account.' });
      }
    }
    if (!siloEpochCurrent(epoch)) {
      return res.status(503).json({ message: SILO_RESETTING });
    }
    await getRepository(User).update(user.id, { siloProfileId: profileId });
    // Their picture follows the chosen profile.
    const fresh = await getRepository(User).findOneOrFail({
      where: { id: user.id },
    });
    if (fresh.avatar.startsWith('/avatarproxy/silo/')) {
      const { changed } = await checkAvatarChanged(fresh, 'silo');
      if (changed) {
        await getRepository(User).update(user.id, {
          avatar: siloAvatarPath(user.siloUserId ?? '', fresh.avatarVersion),
        });
      }
    }
    return res.status(200).json({ profileId });
  }
);

/*
 * Single sign-on links, made by signing in at the provider (routes/oidc.ts),
 * listed and removed here. Links to a disabled or removed provider, or from
 * before its issuer URL changed, are kept and shown as unavailable.
 */
userSettingsRoutes.get<{ id: string }>(
  '/linked-accounts/oidc',
  isOwnProfileOrAdmin(),
  async (req, res) => {
    const links = await getRepository(OidcLink).find({
      where: { user: { id: Number(req.params.id) } },
      order: { id: 'ASC' },
    });
    const providers = getSettings().oidc.providers;
    return res.status(200).json(
      links.map((link) => {
        const provider = providers.find((p) => p.id === link.provider);
        return {
          provider: link.provider,
          // A removed provider's name is gone; its id derives from it.
          name: provider?.name ?? link.provider,
          logoUrl: provider?.logoUrl ?? '',
          username: link.username ?? null,
          available: linkUsable(link),
        };
      })
    );
  }
);

/**
 * Removes a single sign-on link if the user can still sign in afterwards
 * (password, a connected media server account, or another enabled
 * provider). A link unusable for sign-in can always be removed.
 */
userSettingsRoutes.delete<{ id: string; providerId: string }>(
  '/linked-accounts/oidc/:providerId',
  isOwnProfileOrAdmin(),
  async (req, res) => {
    const user = await getRepository(User)
      .createQueryBuilder('user')
      .addSelect('user.password')
      .where({ id: Number(req.params.id) })
      .getOne();
    if (!user) {
      return res.status(404).json({ message: 'User not found.' });
    }
    if (!mayEditUser(req.user, user)) {
      return res.status(403).json({
        message: "You do not have permission to modify this user's settings.",
      });
    }

    const links = getRepository(OidcLink);
    const link = await links.findOne({
      where: { user: { id: user.id }, provider: req.params.providerId },
    });
    if (!link) {
      return res.status(404).json({ message: 'That account is not linked.' });
    }

    const otherWayIn =
      !!user.password ||
      connectedServers().some((kind) => !!user[USER_ID[kind]]) ||
      (await usableProviderLinks(user.id)).some(
        (other) => other.id !== link.id
      );
    if (linkUsable(link) && !otherWayIn) {
      return res.status(400).json({
        message:
          'Set a password first, or link another account: without one this person could not sign in.',
      });
    }

    await links.delete(link.id);
    // Whoever signed in through that account must not stay signed in.
    await endSessions(
      user.id,
      req.user?.id === user.id ? req.sessionID : undefined
    );
    return res.status(204).send();
  }
);

userSettingsRoutes.post<{ secret: string }>(
  '/linked-accounts/jellyfin/quickconnect',
  isOwnProfile(),
  signedInOnly,
  async (req, res) => {
    const user = req.user;
    if (!user) {
      return res.status(401).json({ code: ApiErrorCode.Unauthorized });
    }

    const result = quickConnectSecret.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ message: 'Invalid secret format' });
    }

    const { secret } = result.data;

    if (!isConnected('jellyfin')) {
      return res
        .status(403)
        .json({ message: 'Quick Connect is only supported by Jellyfin.' });
    }

    const jellyfinServer = new JellyfinAPI(
      hostnameFor('jellyfin'),
      undefined,
      undefined,
      'jellyfin'
    );

    try {
      const account = await jellyfinServer.authenticateQuickConnect(secret);
      const { status, body } = await linkJellyfinAccount(
        user,
        'jellyfin',
        account,
        deviceIdFor(user)
      );
      return body ? res.status(status).json(body) : res.status(status).send();
    } catch (e) {
      logger.error('Failed to link account with Quick Connect.', {
        label: 'API',
        ip: req.ip,
        error: e,
      });

      const status = e instanceof ApiError ? e.statusCode : 500;
      return res.status(status).send();
    }
  }
);

/** A stored notification token as the API shows it. */
const masked = (token: string | undefined | null) =>
  token ? maskedToken : undefined;

/** A token sent back: the mask keeps the stored one. */
const unmasked = (
  sent: string | undefined | null,
  stored?: string | null
): string | undefined =>
  sent === maskedToken ? (stored ?? undefined) : (sent ?? undefined);

/** Pushover's sounds, with the user's own stored application token. */
userSettingsRoutes.get<{ id: string }>(
  '/notifications/pushover/sounds',
  isOwnProfileOrAdmin(),
  async (req, res, next) => {
    try {
      const user = await getRepository(User).findOne({
        where: { id: Number(req.params.id) },
      });
      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }
      if (!mayEditUser(req.user, user)) {
        return next({
          status: 403,
          message: "You do not have permission to view this user's settings.",
        });
      }
      const token = user.settings?.pushoverApplicationToken;
      if (!token) return res.status(200).json([]);
      return res.status(200).json(await new PushoverAPI().getSounds(token));
    } catch (e) {
      logger.debug('Could not get Pushover sounds', {
        label: 'API',
        errorMessage: e instanceof Error ? e.message : String(e),
      });
      return next({ status: 500, message: 'Could not get Pushover sounds.' });
    }
  }
);

userSettingsRoutes.get<{ id: string }, UserSettingsNotificationsResponse>(
  '/notifications',
  isOwnProfileOrAdmin(),
  async (req, res, next) => {
    const userRepository = getRepository(User);
    const settings = getSettings()?.notifications.agents;

    try {
      const user = await userRepository.findOne({
        where: { id: Number(req.params.id) },
      });

      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }

      // As for changing them: only the owner sees the owner's or another
      // admin's, which hold their notification service tokens.
      if (!mayEditUser(req.user, user)) {
        return next({
          status: 403,
          message: "You do not have permission to view this user's settings.",
        });
      }

      return res.status(200).json({
        emailEnabled: settings.email.enabled,
        pgpKey: user.settings?.pgpKey,
        discordEnabled:
          settings?.discord.enabled && settings.discord.options.enableMentions,
        // Discord only posts to the channel, and list activity never goes to
        // one, so it can't reach anyone here.
        discordEnabledTypes:
          settings?.discord.enabled && settings.discord.options.enableMentions
            ? (settings.discord.types ?? 0) & ~Notification.LIST_ACTIVITY
            : 0,
        discordBotApprovals:
          settings.discordBot.enabled &&
          !!settings.discordBot.options.channelId &&
          user.hasPermission(Permission.MANAGE_REQUESTS),
        discordIds: user.settings?.discordIds ?? [],
        pushbulletAccessToken: masked(user.settings?.pushbulletAccessToken),
        pushoverApplicationToken: masked(
          user.settings?.pushoverApplicationToken
        ),
        pushoverUserKey: masked(user.settings?.pushoverUserKey),
        pushoverSound: user.settings?.pushoverSound,
        telegramEnabled: settings.telegram.enabled,
        telegramBotUsername: settings.telegram.options.botUsername,
        telegramChatId: user.settings?.telegramChatId,
        telegramMessageThreadId: user.settings?.telegramMessageThreadId,
        telegramSendSilently: user.settings?.telegramSendSilently,
        webPushEnabled: settings.webpush.enabled,
        notificationTypes: user.settings?.notificationTypes ?? {},
      });
    } catch (e) {
      next({ status: 500, message: e.message });
    }
  }
);

userSettingsRoutes.post<{ id: string }, UserSettingsNotificationsResponse>(
  '/notifications',
  isOwnProfileOrAdmin(),
  async (req, res, next) => {
    const userRepository = getRepository(User);

    try {
      const user = await userRepository.findOne({
        where: { id: Number(req.params.id) },
      });

      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }

      // Only the owner changes the owner's or another admin's settings.
      if (!mayEditUser(req.user, user)) {
        return next({
          status: 403,
          message: "You do not have permission to modify this user's settings.",
        });
      }

      const discordIds =
        req.body.discordIds?.filter((id: string) => id !== '') ?? [];

      if (!user.settings) {
        user.settings = new UserSettings({
          user,
          pgpKey: req.body.pgpKey,
          discordIds,
          pushbulletAccessToken: unmasked(req.body.pushbulletAccessToken),
          pushoverApplicationToken: unmasked(req.body.pushoverApplicationToken),
          pushoverUserKey: unmasked(req.body.pushoverUserKey),
          pushoverSound: req.body.pushoverSound,
          telegramChatId: req.body.telegramChatId,
          telegramMessageThreadId: req.body.telegramMessageThreadId,
          telegramSendSilently: req.body.telegramSendSilently,
          notificationTypes: req.body.notificationTypes,
        });
      } else {
        user.settings.pgpKey = req.body.pgpKey;
        user.settings.discordIds = discordIds;
        user.settings.pushbulletAccessToken = unmasked(
          req.body.pushbulletAccessToken,
          user.settings.pushbulletAccessToken
        );
        user.settings.pushoverApplicationToken = unmasked(
          req.body.pushoverApplicationToken,
          user.settings.pushoverApplicationToken
        );
        user.settings.pushoverUserKey = unmasked(
          req.body.pushoverUserKey,
          user.settings.pushoverUserKey
        );
        // Forms other than Pushover's don't send the sound: keep it.
        if (req.body.pushoverSound !== undefined) {
          user.settings.pushoverSound = req.body.pushoverSound;
        }
        user.settings.telegramChatId = req.body.telegramChatId;
        user.settings.telegramMessageThreadId =
          req.body.telegramMessageThreadId;
        user.settings.telegramSendSilently = req.body.telegramSendSilently;
        user.settings.notificationTypes = Object.assign(
          {},
          user.settings.notificationTypes,
          req.body.notificationTypes
        );
      }

      await userRepository.save(user);

      return res.status(200).json({
        pgpKey: user.settings.pgpKey,
        discordIds: user.settings.discordIds ?? [],
        pushbulletAccessToken: masked(user.settings.pushbulletAccessToken),
        pushoverApplicationToken: masked(
          user.settings.pushoverApplicationToken
        ),
        pushoverUserKey: masked(user.settings.pushoverUserKey),
        pushoverSound: user.settings.pushoverSound,
        telegramChatId: user.settings.telegramChatId,
        telegramMessageThreadId: user.settings.telegramMessageThreadId,
        telegramSendSilently: user.settings.telegramSendSilently,
        notificationTypes: user.settings.notificationTypes,
      });
    } catch (e) {
      next({ status: 500, message: e.message });
    }
  }
);

userSettingsRoutes.get<{ id: string }, { permissions?: number }>(
  '/permissions',
  isAuthenticated(Permission.MANAGE_USERS),
  async (req, res, next) => {
    const userRepository = getRepository(User);

    try {
      const user = await userRepository.findOne({
        where: { id: Number(req.params.id) },
      });

      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }

      return res.status(200).json({ permissions: user.permissions });
    } catch (e) {
      next({ status: 500, message: e.message });
    }
  }
);

userSettingsRoutes.post<
  { id: string },
  { permissions?: number },
  { permissions: number }
>(
  '/permissions',
  isAuthenticated(Permission.MANAGE_USERS),
  async (req, res, next) => {
    const userRepository = getRepository(User);

    try {
      const user = await userRepository.findOne({
        where: { id: Number(req.params.id) },
      });

      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }

      // Nobody sets their own or the owner's permissions; only the owner
      // changes another admin's.
      if (!mayManageUser(req.user, user)) {
        return next({
          status: 403,
          message: 'You do not have permission to modify this user',
        });
      }

      if (!canMakePermissionsChange(req.body.permissions, req.user)) {
        return next({
          status: 403,
          message: 'You do not have permission to grant this level of access',
        });
      }
      user.permissions = req.body.permissions;

      await userRepository.save(user);

      return res.status(200).json({ permissions: user.permissions });
    } catch (e) {
      next({ status: 500, message: e.message });
    }
  }
);

/*
 * The fork's optional features this user turned off. Features an admin
 * turned off for everyone stay off regardless.
 */
userSettingsRoutes.get<{ id: string }>(
  '/features',
  isOwnProfileOrAdmin(),
  async (req, res, next) => {
    try {
      const user = await getRepository(User).findOne({
        where: { id: Number(req.params.id) },
      });
      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }
      return res
        .status(200)
        .json({ disabled: user.settings?.disabledFeatures ?? [] });
    } catch (e) {
      return next({ status: 500, message: e.message });
    }
  }
);

userSettingsRoutes.post<{ id: string }>(
  '/features',
  isOwnProfileOrAdmin(),
  async (req, res, next) => {
    const disabled = cleanFeatureList(
      (req.body as { disabled?: unknown }).disabled
    );
    if (!disabled) {
      return next({ status: 400, message: 'A list of features is required.' });
    }
    try {
      const user = await getRepository(User).findOne({
        where: { id: Number(req.params.id) },
      });
      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }
      // As everywhere: only the owner changes the owner's or another admin's.
      if (!mayEditUser(req.user, user)) {
        return next({
          status: 403,
          message: "You do not have permission to modify this user's settings.",
        });
      }
      const repository = getRepository(UserSettings);
      if (user.settings) {
        await repository.update(user.settings.id, {
          disabledFeatures: disabled,
        });
      } else {
        await repository.save(
          new UserSettings({ user, disabledFeatures: disabled })
        );
      }
      return res.status(200).json({ disabled });
    } catch (e) {
      return next({ status: 500, message: e.message });
    }
  }
);

/**
 * Home page rows this user hid, by slider id. Rows an admin turned off stay
 * off regardless.
 */
userSettingsRoutes.get<{ id: string }>(
  '/discover',
  isOwnProfileOrAdmin(),
  async (req, res, next) => {
    try {
      const user = await getRepository(User).findOne({
        where: { id: Number(req.params.id) },
      });
      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }
      return res.status(200).json({
        hidden: user.settings?.hiddenSliders ?? [],
        networks: user.settings?.discoverNetworks ?? null,
      });
    } catch (e) {
      return next({ status: 500, message: e.message });
    }
  }
);

userSettingsRoutes.post<{ id: string }>(
  '/discover',
  isOwnProfileOrAdmin(),
  async (req, res, next) => {
    const body = req.body as { hidden?: unknown; networks?: unknown };
    const raw = body.hidden;
    const sentNetworks = 'networks' in body;
    if (
      (raw === undefined && !sentNetworks) ||
      (raw !== undefined &&
        (!Array.isArray(raw) || !raw.every((n) => Number.isInteger(n))))
    ) {
      return next({
        status: 400,
        message: 'A list of slider ids, or of networks, is required.',
      });
    }
    // Their own Networks row list, validated and rewritten; null or empty
    // for the default list.
    let networks: string | null | undefined;
    if (sentNetworks) {
      try {
        networks = sanitizeDiscoverNetworks(
          body.networks as string | null | undefined
        );
      } catch (e) {
        if (e instanceof DiscoverNetworksError) {
          return res.status(400).json({ message: e.message });
        }
        throw e;
      }
    }
    // Only existing rows, deduplicated.
    let hidden: number[] | undefined;
    if (raw !== undefined) {
      const existing = new Set(
        (
          await getRepository(DiscoverSlider).find({ select: { id: true } })
        ).map((s) => s.id)
      );
      hidden = [...new Set(raw as number[])].filter((id) => existing.has(id));
    }
    const changes: Partial<UserSettings> = {
      ...(hidden !== undefined && { hiddenSliders: hidden }),
      ...(networks !== undefined && { discoverNetworks: networks }),
    };
    try {
      const user = await getRepository(User).findOne({
        where: { id: Number(req.params.id) },
      });
      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }
      if (!mayEditUser(req.user, user)) {
        return next({
          status: 403,
          message: "You do not have permission to modify this user's settings.",
        });
      }
      const repository = getRepository(UserSettings);
      if (user.settings) {
        await repository.update(user.settings.id, changes);
      } else {
        await repository.save(new UserSettings({ user, ...changes }));
      }
      return res.status(200).json({
        hidden: hidden ?? user.settings?.hiddenSliders ?? [],
        networks:
          networks !== undefined
            ? networks
            : (user.settings?.discoverNetworks ?? null),
      });
    } catch (e) {
      return next({ status: 500, message: e.message });
    }
  }
);

/*
 * A user's own look (Profile → Settings → Appearance): mode, accent, dark
 * background and extras, or null for the server default. Affects only their
 * screens.
 */
userSettingsRoutes.get<{ id: string }>(
  '/appearance',
  isOwnProfileOrAdmin(),
  async (req, res, next) => {
    try {
      const user = await getRepository(User).findOne({
        where: { id: Number(req.params.id) },
      });
      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }
      return res.status(200).json({
        appearance: user.settings?.appearance ?? null,
        serverDefault: getSettings().fullPublicSettings.themeDefault,
      });
    } catch (e) {
      return next({ status: 500, message: e.message });
    }
  }
);

userSettingsRoutes.post<{ id: string }>(
  '/appearance',
  isOwnProfileOrAdmin(),
  async (req, res, next) => {
    const asked = (req.body as { appearance?: unknown }).appearance;
    const appearance = asked === null ? null : cleanAppearance(asked);
    if (appearance === undefined) {
      return next({
        status: 400,
        message: 'A look, or null for the server’s default, is required.',
      });
    }
    try {
      const user = await getRepository(User).findOne({
        where: { id: Number(req.params.id) },
      });
      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }
      if (!mayEditUser(req.user, user)) {
        return next({
          status: 403,
          message: "You do not have permission to modify this user's settings.",
        });
      }
      const repository = getRepository(UserSettings);
      if (user.settings) {
        await repository.update(user.settings.id, { appearance });
      } else {
        await repository.save(new UserSettings({ user, appearance }));
      }
      return res.status(200).json({
        appearance,
        serverDefault: getSettings().fullPublicSettings.themeDefault,
      });
    } catch (e) {
      return next({ status: 500, message: e.message });
    }
  }
);

/*
 * The answer to a seasonal theme's first-time note: keep it, or turn it off
 * until it ends. Stored on the account so other devices don't ask again.
 */
userSettingsRoutes.post<{ id: string }>(
  '/appearance/season',
  isOwnProfile(),
  async (req, res, next) => {
    const body = req.body as Record<string, unknown>;
    const seasonNote =
      typeof body.season === 'string' &&
      (body.choice === 'keep' || body.choice === 'off') &&
      Object.keys(body).length === 2
        ? cleanSeasonNote(seasonNoteValue(body.season, body.choice))
        : undefined;
    if (!seasonNote) {
      return next({
        status: 400,
        message:
          'A season, such as halloween-2026, and keep or off are required.',
      });
    }
    try {
      const user = await getRepository(User).findOne({
        where: { id: Number(req.params.id) },
      });
      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }
      const repository = getRepository(UserSettings);
      if (user.settings) {
        await repository.update(user.settings.id, { seasonNote });
      } else {
        await repository.save(new UserSettings({ user, seasonNote }));
      }
      return res.status(200).json({ seasonNote });
    } catch (e) {
      return next({ status: 500, message: e.message });
    }
  }
);

/*
 * This user's sidebar and phone menu order and hidden items, by item name
 * (server/constants/navigation.ts). Set from their home page; affects only
 * their sidebar.
 */
userSettingsRoutes.get<{ id: string }>(
  '/sidebar',
  isOwnProfileOrAdmin(),
  async (req, res, next) => {
    try {
      const user = await getRepository(User).findOne({
        where: { id: Number(req.params.id) },
      });
      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }
      return res.status(200).json({
        order: user.settings?.sidebarOrder ?? [],
        hidden: user.settings?.sidebarHidden ?? [],
      });
    } catch (e) {
      return next({ status: 500, message: e.message });
    }
  }
);

userSettingsRoutes.post<{ id: string }>(
  '/sidebar',
  isOwnProfileOrAdmin(),
  async (req, res, next) => {
    const body = req.body as { order?: unknown; hidden?: unknown };
    const isNames = (value: unknown) =>
      Array.isArray(value) && value.every((name) => typeof name === 'string');
    if (
      (body.order === undefined && body.hidden === undefined) ||
      (body.order !== undefined && !isNames(body.order)) ||
      (body.hidden !== undefined && !isNames(body.hidden))
    ) {
      return next({
        status: 400,
        message: 'A list of sidebar items to order, or to hide, is required.',
      });
    }
    // Unknown names are dropped. The default order is stored as no order, so
    // items added later take their default place and the phone menu keeps
    // its own order.
    const order =
      body.order === undefined
        ? undefined
        : isDefaultNavOrder(cleanNavOrder(body.order) ?? [])
          ? []
          : (cleanNavOrder(body.order) ?? []);
    const hidden =
      body.hidden === undefined ? undefined : cleanNavHidden(body.hidden);
    const changes: Partial<UserSettings> = {
      ...(order !== undefined && { sidebarOrder: order }),
      ...(hidden !== undefined && { sidebarHidden: hidden }),
    };
    try {
      const user = await getRepository(User).findOne({
        where: { id: Number(req.params.id) },
      });
      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }
      if (!mayEditUser(req.user, user)) {
        return next({
          status: 403,
          message: "You do not have permission to modify this user's settings.",
        });
      }
      const repository = getRepository(UserSettings);
      if (user.settings) {
        await repository.update(user.settings.id, changes);
      } else {
        await repository.save(new UserSettings({ user, ...changes }));
      }
      return res.status(200).json({
        order: order ?? user.settings?.sidebarOrder ?? [],
        hidden: hidden ?? user.settings?.sidebarHidden ?? [],
      });
    } catch (e) {
      return next({ status: 500, message: e.message });
    }
  }
);

/*
 * Another user's passkeys, for user managers: see which devices can sign in
 * as them and remove a lost one. Only the user adds or renames. As with
 * passwords, only the owner touches the owner's or another admin's.
 */
const passkeyManager = async (
  req: Request<{ id: string }>
): Promise<User | { status: number; message: string }> => {
  const user = await getRepository(User).findOne({
    where: { id: Number(req.params.id) },
  });
  if (!user) {
    return { status: 404, message: 'User not found.' };
  }
  if (!mayEditUser(req.user, user)) {
    return {
      status: 403,
      message: "You do not have permission to manage this user's passkeys.",
    };
  }
  return user;
};

userSettingsRoutes.get<{ id: string }>(
  '/passkeys',
  isAuthenticated(Permission.MANAGE_USERS),
  async (req, res, next) => {
    try {
      const user = await passkeyManager(req);
      if (!(user instanceof User)) {
        return next(user);
      }
      const passkeys = await getRepository(UserPasskey).find({
        where: { user: { id: user.id } },
        order: { createdAt: 'ASC' },
      });
      return res.status(200).json(passkeys.map(passkeySummary));
    } catch (e) {
      return next({ status: 500, message: e.message });
    }
  }
);

userSettingsRoutes.delete<{ id: string; passkeyId: string }>(
  '/passkeys/:passkeyId',
  isAuthenticated(Permission.MANAGE_USERS),
  async (req, res, next) => {
    try {
      const user = await passkeyManager(req);
      if (!(user instanceof User)) {
        return next(user);
      }
      const result = await getRepository(UserPasskey).delete({
        id: Number(req.params.passkeyId),
        user: { id: user.id },
      });
      if (!result.affected) {
        return next({ status: 404, message: 'Passkey not found.' });
      }
      // End the user's other sessions, so the device it was on is signed out.
      await endSessions(
        user.id,
        req.user?.id === user.id ? req.sessionID : undefined
      );
      logger.info('Passkey removed by an admin', {
        label: 'Auth',
        userId: user.id,
        passkeyId: Number(req.params.passkeyId),
        removedBy: req.user?.id,
      });
      return res.status(204).send();
    } catch (e) {
      return next({ status: 500, message: e.message });
    }
  }
);

/*
 * Personal API keys (lib/personalApiKeys). Users create and revoke their own
 * once an admin allows it (Settings → Users). User managers can list and
 * revoke another user's keys but never see a secret, which nobody can after
 * creation; as with passkeys, only the owner touches the owner's or another
 * admin's.
 */
/** Keys listed with a person's API keys: their own and browser apps'. */
const LISTED_SCOPE = Or(IsNull(), In(['browser']));

const apiKeyOwner = async (
  req: Request<{ id: string }>
): Promise<User | { status: number; message: string }> => {
  const user = await getRepository(User).findOne({
    where: { id: Number(req.params.id) },
  });
  if (!user) {
    return { status: 404, message: 'User not found.' };
  }
  if (
    req.user?.id !== user.id &&
    !(
      req.user?.hasPermission(Permission.MANAGE_USERS) &&
      mayManageUser(req.user, user)
    )
  ) {
    return {
      status: 403,
      message: "You do not have permission to manage this user's API keys.",
    };
  }
  return user;
};

userSettingsRoutes.get<{ id: string }, ApiKeyListResponse>(
  '/api-keys',
  async (req, res, next) => {
    try {
      const user = await apiKeyOwner(req);
      if (!(user instanceof User)) {
        return next(user);
      }
      // Siri keys are listed on the Siri page; browser apps' keys here.
      const keys = await getRepository(UserApiKey).find({
        where: { userId: user.id, scope: LISTED_SCOPE },
        order: { createdAt: 'ASC', id: 'ASC' },
      });
      return res.status(200).json({
        keys: keys.map(keySummary),
        status: apiKeyStatus(user),
        limit: MAX_API_KEYS_PER_PERSON,
      });
    } catch (e) {
      return next({ status: 500, message: e.message });
    }
  }
);

userSettingsRoutes.post<
  { id: string },
  ApiKeyCreatedResponse,
  { name?: unknown; expiresInDays?: unknown }
>('/api-keys', isOwnProfile(), async (req, res, next) => {
  const user = req.user as User;
  // Session only: a possibly leaked key can't create its successor, nor can
  // the server's key acting for the user.
  if (req.authMethod !== 'session') {
    return next({
      status: 403,
      message: 'API keys can only be made while signed in, not with a key.',
    });
  }
  const status = apiKeyStatus(user);
  if (status !== 'on') {
    return next({
      status: 403,
      message:
        status === 'off'
          ? 'Personal API keys are turned off on this server.'
          : 'Only admins and people who manage users may make API keys.',
    });
  }

  const name =
    typeof req.body.name === 'string' ? req.body.name.trim() : undefined;
  if (!name || name.length > MAX_API_KEY_NAME_LENGTH) {
    return next({
      status: 400,
      message: `Give the key a name of up to ${MAX_API_KEY_NAME_LENGTH} characters.`,
    });
  }
  const lifetime =
    req.body.expiresInDays === undefined
      ? DEFAULT_API_KEY_LIFETIME
      : req.body.expiresInDays;
  if (!API_KEY_LIFETIMES.includes(lifetime as ApiKeyLifetime)) {
    return next({
      status: 400,
      message: 'A key lasts 30 days, 90 days, a year, or never expires.',
    });
  }

  try {
    const repository = getRepository(UserApiKey);
    const now = new Date();
    // Delete keys expired a month or more, so they don't pile up.
    await repository.delete({
      userId: user.id,
      expiresAt: LessThan(new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)),
    });
    const live = await repository.count({
      where: [
        { userId: user.id, scope: LISTED_SCOPE, expiresAt: IsNull() },
        { userId: user.id, scope: LISTED_SCOPE, expiresAt: MoreThan(now) },
      ],
    });
    if (live >= MAX_API_KEYS_PER_PERSON) {
      return next({
        status: 400,
        message: `You can have up to ${MAX_API_KEYS_PER_PERSON} API keys. Revoke one you no longer use first.`,
      });
    }

    let made = makeKey();
    // The public id is random; retry on a clash.
    while (await repository.exists({ where: { publicId: made.publicId } })) {
      made = makeKey();
    }
    const saved = await repository.save(
      new UserApiKey({
        userId: user.id,
        publicId: made.publicId,
        secretHash: made.secretHash,
        name,
        createdAt: now,
        expiresAt: expiresAtFor(lifetime as ApiKeyLifetime, now),
      })
    );
    logger.info('Personal API key created', {
      label: 'API Key',
      userId: user.id,
      keyId: saved.id,
      publicId: saved.publicId,
      name,
      expiresAt: saved.expiresAt?.toISOString() ?? 'never',
    });
    return res.status(201).json({ key: keySummary(saved), secret: made.key });
  } catch (e) {
    return next({ status: 500, message: e.message });
  }
});

userSettingsRoutes.delete<{ id: string; keyId: string }>(
  '/api-keys/:keyId',
  async (req, res, next) => {
    try {
      const user = await apiKeyOwner(req);
      if (!(user instanceof User)) {
        return next(user);
      }
      const repository = getRepository(UserApiKey);
      const key = await repository.findOne({
        where: {
          id: Number(req.params.keyId),
          userId: user.id,
          scope: LISTED_SCOPE,
        },
      });
      if (!key) {
        return next({ status: 404, message: 'API key not found.' });
      }
      await repository.delete(key.id);
      logger.info('Personal API key revoked', {
        label: 'API Key',
        userId: user.id,
        keyId: key.id,
        publicId: key.publicId,
        name: key.name,
        revokedBy: req.user?.id,
      });
      return res.status(204).send();
    } catch (e) {
      return next({ status: 500, message: e.message });
    }
  }
);

/*
 * A user's Siri key: one key that only reports what is playing (lib/siri),
 * for the "Fix this show" shortcut. Created on their Siri page while signed
 * in, even when personal API keys are off; a new one replaces the old. User
 * managers can see and revoke it, like other keys.
 */
const mayUseSiri = (user: User) =>
  featureEnabled('siri', user) &&
  user.hasPermission([Permission.CREATE_ISSUES, Permission.MANAGE_ISSUES], {
    type: 'or',
  });

userSettingsRoutes.get<{ id: string }, SiriKeyResponse>(
  '/siri',
  async (req, res, next) => {
    try {
      const user = await apiKeyOwner(req);
      if (!(user instanceof User)) {
        return next(user);
      }
      const key = await getRepository(UserApiKey).findOne({
        where: { userId: user.id, scope: 'siri' },
        order: { createdAt: 'DESC', id: 'DESC' },
      });
      const { main } = getSettings();
      return res.status(200).json({
        key: key ? keySummary(key) : null,
        shortcutUrl: main.siriShortcutUrl ?? '',
        applicationUrl: main.applicationUrl ?? '',
      });
    } catch (e) {
      return next({ status: 500, message: e.message });
    }
  }
);

userSettingsRoutes.post<{ id: string }, ApiKeyCreatedResponse>(
  '/siri',
  isOwnProfile(),
  async (req, res, next) => {
    const user = req.user as User;
    if (req.authMethod !== 'session') {
      return next({
        status: 403,
        message: 'A Siri key can only be made while signed in, not with a key.',
      });
    }
    if (!mayUseSiri(user)) {
      return next({
        status: 403,
        message: featureEnabled('siri', user)
          ? 'Reporting with Siri needs permission to report problems.'
          : 'Reporting with Siri is turned off.',
      });
    }
    try {
      const repository = getRepository(UserApiKey);
      const before = await repository.find({
        where: { userId: user.id, scope: 'siri' },
      });
      let made = makeKey();
      while (await repository.exists({ where: { publicId: made.publicId } })) {
        made = makeKey();
      }
      const saved = await repository.save(
        new UserApiKey({
          userId: user.id,
          publicId: made.publicId,
          secretHash: made.secretHash,
          name: 'Siri',
          scope: 'siri',
          createdAt: new Date(),
          expiresAt: null,
        })
      );
      // Revoke the old key once the new one exists.
      if (before.length) {
        await repository.delete(before.map((k) => k.id));
      }
      logger.info('Siri key created', {
        label: 'API Key',
        userId: user.id,
        keyId: saved.id,
        publicId: saved.publicId,
        replaced: before.map((k) => k.publicId),
      });
      return res.status(201).json({ key: keySummary(saved), secret: made.key });
    } catch (e) {
      return next({ status: 500, message: e.message });
    }
  }
);

userSettingsRoutes.delete<{ id: string }>('/siri', async (req, res, next) => {
  try {
    const user = await apiKeyOwner(req);
    if (!(user instanceof User)) {
      return next(user);
    }
    const repository = getRepository(UserApiKey);
    const keys = await repository.find({
      where: { userId: user.id, scope: 'siri' },
    });
    if (!keys.length) {
      return next({ status: 404, message: 'There is no Siri key.' });
    }
    await repository.delete(keys.map((k) => k.id));
    logger.info('Siri key revoked', {
      label: 'API Key',
      userId: user.id,
      keyIds: keys.map((k) => k.id),
      revokedBy: req.user?.id,
    });
    return res.status(204).send();
  } catch (e) {
    return next({ status: 500, message: e.message });
  }
});

export default userSettingsRoutes;
