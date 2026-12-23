import PlexTvAPI from '@server/api/plextv';
import TautulliAPI from '@server/api/tautulli';
import { ApiErrorCode } from '@server/constants/error';
import { MediaType, VIDEO_MEDIA_TYPES } from '@server/constants/media';
import { UserType } from '@server/constants/user';
import { watchlistSortOf } from '@server/constants/watchlistSort';
import dataSource, { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import { User } from '@server/entity/User';
import { UserPushSubscription } from '@server/entity/UserPushSubscription';
import type { WatchlistResponse } from '@server/interfaces/api/discoverInterfaces';
import type {
  QuotaResponse,
  UserRequestsResponse,
  UserResultsResponse,
  UserWatchDataResponse,
} from '@server/interfaces/api/userInterfaces';
import { featureEnabled } from '@server/lib/features';
import { linkedJellyfinUsers } from '@server/lib/jellyfinUsers';
import {
  mayEditUser,
  mayManageUser,
  plexAccountMayClaim,
  plexProfileChanges,
} from '@server/lib/manageUser';
import type { JellyfinFamilyKind } from '@server/lib/mediaServers';
import {
  USERNAME,
  USER_ID,
  USER_TYPE,
  isConnected,
  jellyfinAccountColumns,
  jellyfinClient as jellyfinClientFor,
  jellyfinFamilyServer,
  serverName,
} from '@server/lib/mediaServers';
import { musicReady } from '@server/lib/music/access';
import { attachAlbumStatuses } from '@server/lib/music/albumStatuses';
import { withNewUserDefaults } from '@server/lib/newUserDefaults';
import {
  Permission,
  hasPermission,
  isPermissionValue,
} from '@server/lib/permissions';
import { isPushServiceEndpoint } from '@server/lib/pushEndpoint';
import { savedWatchlistPage } from '@server/lib/savedWatchlist';
import { getSettings } from '@server/lib/settings';
import {
  SILO_RESETTING,
  SiloResettingError,
  siloResetPending,
} from '@server/lib/silo';
import { importSiloUsers } from '@server/lib/siloUserImport';
import {
  MediaServerRemovalError,
  removeFromMediaServer,
  removeSeerrUser,
} from '@server/lib/userRemoval';
import {
  attachRequestCount,
  attachRequestCounts,
} from '@server/lib/userRequestCounts';
import logger from '@server/logger';
import { isAuthenticated } from '@server/middleware/auth';
import { checkAvatarChanged } from '@server/routes/avatarproxy';
import { titlesWithList, withCards } from '@server/routes/titles';
import { normalizeJellyfinGuid } from '@server/utils/jellyfin';
import { pageOf } from '@server/utils/pagination';
import { isOwnProfileOrAdmin } from '@server/utils/profileMiddleware';
import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import gravatarUrl from 'gravatar-url';
import { findIndex, sortBy } from 'lodash';
import type { EntityManager } from 'typeorm';
import { In, Not } from 'typeorm';
import userSettingsRoutes from './usersettings';

const router = Router();

router.get('/', async (req, res, next) => {
  try {
    const includeIds = [
      ...new Set(
        req.query.includeIds ? req.query.includeIds.toString().split(',') : []
      ),
    ];
    const pageSize = req.query.take
      ? Number(req.query.take)
      : Math.max(10, includeIds.length);
    const skip = req.query.skip ? Number(req.query.skip) : 0;
    const q = req.query.q ? req.query.q.toString().toLowerCase() : '';
    const sortParam = req.query.sort ? req.query.sort.toString() : undefined;
    const sortDirectionQuery = req.query.sortDirection
      ? req.query.sortDirection.toString().toLowerCase()
      : undefined;

    let sortDirection: 'ASC' | 'DESC';
    if (sortDirectionQuery === 'asc') {
      sortDirection = 'ASC';
    } else if (sortDirectionQuery === 'desc') {
      sortDirection = 'DESC';
    } else {
      switch (sortParam) {
        case 'displayname':
          sortDirection = 'ASC';
          break;
        case 'requests':
        case 'updated':
          sortDirection = 'DESC';
          break;
        case 'created':
        case 'usertype':
        case 'role':
        case undefined:
        default:
          sortDirection = 'ASC';
          break;
      }
    }

    let query = getRepository(User).createQueryBuilder('user');

    if (q) {
      // Searching email would let anyone confirm an address exists, so only
      // user managers search it.
      const fields = [
        'user.username',
        'user.plexUsername',
        'user.jellyfinUsername',
        'user.embyUsername',
        'user.siloUsername',
        ...(req.user?.hasPermission(Permission.MANAGE_USERS)
          ? ['user.email']
          : []),
      ];
      query = query.where(
        `(${fields.map((field) => `LOWER(${field}) LIKE :q`).join(' OR ')})`,
        { q: `%${q}%` }
      );
    }

    if (includeIds.length > 0) {
      query.andWhereInIds(includeIds);
    }

    switch (sortParam) {
      case 'created':
        query = query.orderBy('user.createdAt', sortDirection);
        break;
      case 'updated':
        query = query.orderBy('user.updatedAt', sortDirection);
        break;
      case 'displayname':
        // The name everyone sees (User.displayName), never the email.
        query = query
          .addSelect(
            `CASE WHEN (user.username IS NULL OR user.username = '') THEN (
                CASE WHEN (user.plexUsername IS NULL OR user.plexUsername = '') THEN (
                  CASE WHEN (user.jellyfinUsername IS NULL OR user.jellyfinUsername = '') THEN (
                    CASE WHEN (user.embyUsername IS NULL OR user.embyUsername = '') THEN (
                      CASE WHEN (user.siloUsername IS NULL OR user.siloUsername = '') THEN
                        LOWER('User #' || user.id)
                      ELSE
                        LOWER(user.siloUsername)
                      END)
                    ELSE
                      LOWER(user.embyUsername)
                    END)
                  ELSE
                    LOWER(user.jellyfinUsername)
                  END)
                ELSE
                  LOWER(user.plexUsername)
                END)
              ELSE
                LOWER(user.username)
              END`,
            'displayname_sort_key'
          )
          .orderBy('displayname_sort_key', sortDirection);
        break;
      case 'requests':
        query = query
          .addSelect((subQuery) => {
            return subQuery
              .select('COUNT(request.id)', 'request_count')
              .from(MediaRequest, 'request')
              .where('request.requestedBy.id = user.id');
          }, 'request_count')
          .orderBy('request_count', sortDirection);
        break;
      case 'usertype':
        query = query.orderBy('user.userType', sortDirection);
        break;
      case 'role':
        query = query
          .addSelect(
            `CASE
              WHEN user.id = 1 THEN 0
              WHEN (user.permissions & ${Permission.ADMIN}) != 0 THEN 1
              ELSE 2
            END`,
            'role_sort_key'
          )
          .orderBy('role_sort_key', sortDirection);
        break;
      default:
        query = query.orderBy('user.id', sortDirection);
        break;
    }

    const [users, userCount] = await query
      .take(pageSize)
      .skip(skip)
      .distinct(true)
      .getManyAndCount();

    // Not a @RelationCount decorator: that runs parallel counts on one
    // connection.
    await attachRequestCounts(users);

    return res.status(200).json({
      pageInfo: {
        pages: Math.ceil(userCount / pageSize),
        pageSize,
        results: userCount,
        page: Math.ceil(skip / pageSize) + 1,
      },
      results: User.filterMany(
        users,
        req.user?.hasPermission(Permission.MANAGE_USERS)
      ),
    } as UserResultsResponse);
  } catch (e) {
    next({ status: 500, message: e.message });
  }
});

router.post(
  '/',
  isAuthenticated(Permission.MANAGE_USERS),
  async (req, res, next) => {
    try {
      const settings = getSettings();

      const body = req.body;
      const email = body.email || body.username;
      const userRepository = getRepository(User);

      const existingUser = await userRepository
        .createQueryBuilder('user')
        .where('user.email = :email', {
          email: email.toLowerCase(),
        })
        .getOne();

      if (existingUser) {
        return next({
          status: 409,
          message: 'User already exists with submitted email.',
          errors: ['USER_EXISTS'],
        });
      }

      const passedExplicitPassword = body.password && body.password.length > 0;
      const avatar = gravatarUrl(email, { default: 'mm', size: 200 });

      if (
        !passedExplicitPassword &&
        !settings.notifications.agents.email.enabled
      ) {
        throw new Error('Email notifications must be enabled');
      }

      const user = withNewUserDefaults(
        new User({
          email,
          avatar: body.avatar ?? avatar,
          username: body.username,
          password: body.password,
          permissions: settings.main.defaultPermissions,
          plexToken: '',
          userType: UserType.LOCAL,
        })
      );

      if (passedExplicitPassword) {
        await user?.setPassword(body.password);
      } else {
        await user?.generatePassword();
      }

      await userRepository.save(user);
      return res.status(201).json(user.filter());
    } catch (e) {
      next({ status: 500, message: e.message });
    }
  }
);

router.post<
  never,
  unknown,
  {
    endpoint: string;
    p256dh: string;
    auth: string;
    userAgent: string;
  }
>('/registerPushSubscription', async (req, res, next) => {
  // Seerr posts to this address, so it must be a browser push service, not
  // an arbitrary URL.
  if (!isPushServiceEndpoint(req.body.endpoint)) {
    return next({ status: 400, message: 'Not a push service address.' });
  }
  try {
    // A transaction so two requests can't both pass the checks.
    await dataSource.transaction(
      async (transactionalEntityManager: EntityManager) => {
        const transactionalRepo =
          transactionalEntityManager.getRepository(UserPushSubscription);

        // An endpoint is one device. Registered by another user, it changed
        // hands: the previous user's notifications must stop arriving on it.
        const previousOwners = await transactionalRepo.find({
          relations: { user: true },
          where: {
            endpoint: req.body.endpoint,
            user: { id: Not(req.user?.id as number) },
          },
        });
        if (previousOwners.length > 0) {
          await transactionalRepo.remove(previousOwners);
          logger.info('A device used for push notifications changed hands', {
            label: 'API',
            userId: req.user?.id,
          });
        }

        const existingSubscription = await transactionalRepo.findOne({
          relations: { user: true },
          where: {
            endpoint: req.body.endpoint,
            user: { id: req.user?.id },
          },
        });

        if (existingSubscription) {
          // Same endpoint, new auth: update the keys (iOS refresh).
          if (
            existingSubscription.endpoint === req.body.endpoint &&
            existingSubscription.auth !== req.body.auth
          ) {
            existingSubscription.auth = req.body.auth;
            existingSubscription.p256dh = req.body.p256dh;
            existingSubscription.userAgent = req.body.userAgent;

            await transactionalRepo.save(existingSubscription);

            logger.debug(
              'Updated existing push subscription with new keys for same endpoint.',
              { label: 'API' }
            );
            return;
          }

          logger.debug(
            'Duplicate subscription detected. Skipping registration.',
            { label: 'API' }
          );
          return;
        }

        // Delete only true endpoint rotations: same subscription (matched by
        // `auth`), stale endpoint. Matching on `auth` spares sibling devices
        // that merely share a user agent.
        if (req.body.auth) {
          const staleSubscriptions = await transactionalRepo.find({
            relations: { user: true },
            where: {
              user: { id: req.user?.id },
              auth: req.body.auth,
              endpoint: Not(req.body.endpoint),
            },
          });

          if (staleSubscriptions.length > 0) {
            await transactionalRepo.remove(staleSubscriptions);
            logger.debug(
              `Removed ${staleSubscriptions.length} stale push subscription(s) from same device.`,
              { label: 'API' }
            );
          }
        }

        const userPushSubscription = new UserPushSubscription({
          auth: req.body.auth,
          endpoint: req.body.endpoint,
          p256dh: req.body.p256dh,
          userAgent: req.body.userAgent,
          user: req.user,
        });

        await transactionalRepo.save(userPushSubscription);
      }
    );

    return res.status(204).send();
  } catch (e) {
    // Two subscribes for one device can race (the device-state hook and the
    // worker both re-subscribe after a storage reset); the second trips the
    // (endpoint, user) unique constraint. The subscription exists, so report
    // success.
    const code =
      (e as { driverError?: { code?: string }; code?: string })?.driverError
        ?.code ?? (e as { code?: string })?.code;
    const message = e instanceof Error ? e.message : String(e);

    if (
      code === '23505' ||
      code === 'SQLITE_CONSTRAINT_UNIQUE' ||
      /UNIQUE constraint failed|duplicate key value/i.test(message)
    ) {
      logger.debug(
        'Push subscription already registered by a concurrent request.',
        {
          label: 'API',
        }
      );
      return res.status(204).send();
    }

    logger.error('Failed to register user push subscription', {
      label: 'API',
      errorMessage: message,
    });
    next({ status: 500, message: 'Failed to register subscription.' });
  }
});

// Registered before the `/:id` routes so the literal path matches first.
router.get(
  '/pushSubscriptionCounts',
  isAuthenticated(Permission.MANAGE_USERS),
  async (_req, res, next) => {
    try {
      const counts = await getRepository(UserPushSubscription)
        .createQueryBuilder('pushSub')
        .select('pushSub.userId', 'userId')
        .addSelect('COUNT(pushSub.id)', 'deviceCount')
        .groupBy('pushSub.userId')
        .getRawMany<{ userId: number; deviceCount: string | number }>();

      return res.status(200).json(
        counts.map((row) => ({
          userId: Number(row.userId),
          deviceCount: Number(row.deviceCount),
        }))
      );
    } catch (e) {
      logger.error('Failed to fetch push subscription counts', {
        label: 'API',
        errorMessage: e.message,
      });
      next({ status: 500, message: 'Failed to fetch subscription counts.' });
    }
  }
);

/**
 * Push subscriptions follow notification settings: only the owner sees or
 * removes the owner's or another admin's.
 */
const mayEditPushSubscriptions = async (
  req: Request<{ id: string }>,
  _res: Response,
  next: NextFunction
) => {
  try {
    const user = await getRepository(User).findOne({
      where: { id: Number(req.params.id) },
    });
    if (user && !mayEditUser(req.user, user)) {
      return next({
        status: 403,
        message: "You do not have permission to manage this user's devices.",
      });
    }
    return next();
  } catch (e) {
    return next({ status: 500, message: e.message });
  }
};

router.get<{ id: string }>(
  '/:id/pushSubscriptions',
  isOwnProfileOrAdmin(),
  mayEditPushSubscriptions,
  async (req, res, next) => {
    try {
      const userPushSubRepository = getRepository(UserPushSubscription);

      const userPushSubs = await userPushSubRepository.find({
        relations: { user: true },
        where: { user: { id: Number(req.params.id) } },
      });

      return res.status(200).json(userPushSubs);
    } catch {
      next({ status: 404, message: 'User subscriptions not found.' });
    }
  }
);

router.get<{ id: string; endpoint: string }>(
  '/:id/pushSubscription/:endpoint',
  isOwnProfileOrAdmin(),
  mayEditPushSubscriptions,
  async (req, res, next) => {
    try {
      const userPushSubRepository = getRepository(UserPushSubscription);

      const userPushSub = await userPushSubRepository.findOneOrFail({
        relations: {
          user: true,
        },
        where: {
          user: { id: Number(req.params.id) },
          endpoint: req.params.endpoint,
        },
      });

      return res.status(200).json(userPushSub);
    } catch {
      next({ status: 404, message: 'User subscription not found.' });
    }
  }
);

router.delete<{ id: string; endpoint: string }>(
  '/:id/pushSubscription/:endpoint',
  isOwnProfileOrAdmin(),
  mayEditPushSubscriptions,
  async (req, res, next) => {
    try {
      const userPushSubRepository = getRepository(UserPushSubscription);

      const userPushSub = await userPushSubRepository.findOne({
        relations: { user: true },
        where: {
          user: { id: Number(req.params.id) },
          endpoint: req.params.endpoint,
        },
      });

      // Missing subscription: 204, so disabling push doesn't fail.
      if (!userPushSub) {
        return res.status(204).send();
      }

      await userPushSubRepository.remove(userPushSub);
      return res.status(204).send();
    } catch (e) {
      logger.error('Something went wrong deleting the user push subcription', {
        label: 'API',
        endpoint: req.params.endpoint,
        errorMessage: e.message,
      });
      return next({
        status: 500,
        message: 'User push subcription not found',
      });
    }
  }
);

router.get<{ id: string }>('/:id', async (req, res, next) => {
  try {
    const userRepository = getRepository(User);
    const user = await userRepository.findOneOrFail({
      where: { id: Number(req.params.id) },
    });

    // Shown on the profile page.
    await attachRequestCount(user);

    const isOwnProfile = req.user?.id === user.id;
    const isAdmin = req.user?.hasPermission(Permission.MANAGE_USERS);

    return res.status(200).json(user.filter(isOwnProfile || isAdmin));
  } catch {
    next({ status: 404, message: 'User not found.' });
  }
});

router.get<{ jellyfinUserId: string }>(
  '/jellyfin/:jellyfinUserId',
  async (req, res, next) => {
    try {
      const userRepository = getRepository(User);

      const jellyfinUserId = normalizeJellyfinGuid(req.params.jellyfinUserId);
      if (!jellyfinUserId) {
        return next({ status: 400, message: 'Invalid Jellyfin User ID.' });
      }

      // Also match Emby ids, for callers from before Emby had its own.
      const user = await userRepository.findOneOrFail({
        where: [{ jellyfinUserId }, { embyUserId: jellyfinUserId }],
      });

      return res
        .status(200)
        .json(user.filter(req.user?.hasPermission(Permission.MANAGE_USERS)));
    } catch {
      next({ status: 404, message: 'User not found.' });
    }
  }
);

router.use('/:id/settings', userSettingsRoutes);

router.get<{ id: string }, UserRequestsResponse>(
  '/:id/requests',
  async (req, res, next) => {
    const { pageSize, skip } = pageOf(req.query, 20);

    try {
      const user = await getRepository(User).findOne({
        where: { id: Number(req.params.id) },
      });

      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }

      if (
        user.id !== req.user?.id &&
        !req.user?.hasPermission(
          [Permission.MANAGE_REQUESTS, Permission.REQUEST_VIEW],
          { type: 'or' }
        )
      ) {
        return next({
          status: 403,
          message: "You do not have permission to view this user's requests.",
        });
      }

      // Music only when set up and enabled for the viewer.
      const types =
        musicReady() && featureEnabled('music', req.user)
          ? [...VIDEO_MEDIA_TYPES, MediaType.MUSIC]
          : [...VIDEO_MEDIA_TYPES];
      const [requests, requestCount] = await getRepository(MediaRequest)
        .createQueryBuilder('request')
        .leftJoinAndSelect('request.media', 'media')
        .leftJoinAndSelect('request.seasons', 'seasons')
        .leftJoinAndSelect('request.albums', 'albums')
        .leftJoinAndSelect('request.songs', 'songs')
        .leftJoinAndSelect('request.modifiedBy', 'modifiedBy')
        .leftJoinAndSelect('request.requestedBy', 'requestedBy')
        .andWhere('requestedBy.id = :id', {
          id: user.id,
        })
        .andWhere('request.type IN (:...types)', { types })
        .orderBy('request.id', 'DESC')
        .take(pageSize)
        .skip(skip)
        .getManyAndCount();
      await attachAlbumStatuses(requests);

      return res.status(200).json({
        pageInfo: {
          pages: Math.ceil(requestCount / pageSize),
          pageSize,
          results: requestCount,
          page: Math.ceil(skip / pageSize) + 1,
        },
        results: requests,
        ...(String(req.query.titles) === 'true' && {
          titles: await titlesWithList(
            req,
            requests.map((r) => r.media)
          ),
        }),
      });
    } catch (e) {
      next({ status: 500, message: e.message });
    }
  }
);

export const canMakePermissionsChange = (
  permissions: number,
  user?: User
): boolean =>
  // A whole number, 0 or more (or left out, where that's allowed).
  (permissions === undefined || isPermissionValue(permissions)) &&
  // Only the owner may grant admin.
  !(hasPermission(Permission.ADMIN, permissions) && user?.id !== 1);

router.put<
  Record<string, never>,
  Partial<User>[],
  { ids: string[]; permissions: number }
>('/', isAuthenticated(Permission.MANAGE_USERS), async (req, res, next) => {
  try {
    if (!canMakePermissionsChange(req.body.permissions, req.user)) {
      return next({
        status: 403,
        message: 'You do not have permission to grant this level of access',
      });
    }

    const userRepository = getRepository(User);

    // Skip selected users this user may not manage (themselves, the owner,
    // another admin unless they are the owner).
    const users = (
      await userRepository.find({ where: { id: In(req.body.ids) } })
    ).filter((user) => mayManageUser(req.user, user));

    if (users.length > 0) {
      await userRepository.update(
        { id: In(users.map((user) => user.id)) },
        { permissions: req.body.permissions }
      );
    }

    const updatedUsers = await userRepository.find({
      where: { id: In(users.map((user) => user.id)) },
    });

    return res.status(200).json(User.filterMany(updatedUsers));
  } catch (e) {
    next({ status: 500, message: e.message });
  }
});

router.put<{ id: string }>(
  '/:id',
  isAuthenticated(Permission.MANAGE_USERS),
  async (req, res, next) => {
    try {
      const userRepository = getRepository(User);

      const user = await userRepository.findOneOrFail({
        where: { id: Number(req.params.id) },
      });

      // Nobody changes their own permissions; only the owner changes another
      // admin's.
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

      Object.assign(user, {
        username: req.body.username,
        permissions: req.body.permissions,
      });

      await userRepository.update(user.id, {
        username: req.body.username,
        permissions: req.body.permissions,
      });

      return res.status(200).json(user.filter());
    } catch {
      next({ status: 404, message: 'User not found.' });
    }
  }
);

router.delete<{ id: string }>(
  '/:id',
  isAuthenticated(Permission.MANAGE_USERS),
  async (req, res, next) => {
    try {
      const userRepository = getRepository(User);

      const user = await userRepository.findOne({
        where: { id: Number(req.params.id) },
        relations: { requests: true },
      });

      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }

      if (user.id === 1) {
        return next({
          status: 405,
          message: 'This account cannot be deleted.',
        });
      }

      if (user.hasPermission(Permission.ADMIN) && req.user?.id !== 1) {
        return next({
          status: 405,
          message: 'You cannot delete users with administrative privileges.',
        });
      }

      // Also off their media server: ends a Plex friendship, or disables a
      // Jellyfin, Emby or Silo account. First, so a refusal leaves both in
      // place.
      if (req.query.fromMediaServer === 'true') {
        if (!req.user?.hasPermission(Permission.ADMIN)) {
          return next({
            status: 403,
            message: 'Only admins can remove someone from the media server.',
          });
        }
        try {
          const server = await removeFromMediaServer(user);
          logger.info('Removed a user from the media server', {
            label: 'API',
            userId: user.id,
            server,
            removedBy: req.user.id,
          });
        } catch (e) {
          if (e instanceof MediaServerRemovalError) {
            return next({ status: e.status, message: e.message });
          }
          logger.error('Could not remove a user from the media server', {
            label: 'API',
            userId: user.id,
            errorMessage: e instanceof Error ? e.message : String(e),
          });
          return next({
            status: 502,
            message:
              'The media server could not remove them, so the user was not deleted.',
          });
        }
      }

      // Kept out, or the automatic Plex import would re-add them.
      await removeSeerrUser(user, { keepOut: true });
      return res.status(200).json(user.filter());
    } catch (e) {
      logger.error('Something went wrong deleting a user', {
        label: 'API',
        userId: req.params.id,
        errorMessage: e.message,
      });
      return next({
        status: 500,
        message: 'Something went wrong deleting the user',
      });
    }
  }
);

router.post(
  '/import-from-plex',
  isAuthenticated(Permission.MANAGE_USERS),
  async (req, res, next) => {
    try {
      const settings = getSettings();
      const userRepository = getRepository(User);
      const body = req.body as { plexIds: string[] } | undefined;

      if (!isConnected('plex')) {
        return next({ status: 400, message: 'Plex is not connected.' });
      }

      const mainUser = await userRepository.findOneOrFail({
        select: { id: true, plexToken: true },
        where: { id: 1 },
      });
      const mainPlexTv = new PlexTvAPI(mainUser.plexToken ?? '');

      const plexUsersResponse = await mainPlexTv.getUsers();
      const createdUsers: User[] = [];
      const skippedUsers: { id: string; name: string; reason: string }[] = [];
      let refreshedUsers = 0;
      for (const rawUser of plexUsersResponse.MediaContainer.User) {
        const account = rawUser.$;

        if (account.email) {
          const linked = await userRepository.findOne({
            where: { plexId: parseInt(account.id) },
          });
          const sameEmail = linked
            ? null
            : await userRepository
                .createQueryBuilder('user')
                .where('user.email = :email', {
                  email: account.email.toLowerCase(),
                })
                .getOne();
          // Never take over an account with this email that isn't waiting for
          // this Plex account (a password account, or one linked to another
          // Plex account): its owner links Plex themselves.
          const user =
            linked ??
            (sameEmail && plexAccountMayClaim(sameEmail) ? sameEmail : null);

          if (user) {
            // Update Plex name, avatar and email as a Plex sign-in would:
            // never over a Jellyfin or Emby account's, never to another
            // account's email. An account found by email gets this plexId,
            // as a Plex sign-in would.
            await userRepository.update(user.id, {
              ...(await plexProfileChanges(user, account)),
              ...(linked ? {} : { plexId: parseInt(account.id) }),
              plexUsername: account.username,
            });
            refreshedUsers += 1;
          } else if (sameEmail) {
            logger.info(
              'Plex user not imported: their email belongs to another account',
              { label: 'API', userId: sameEmail.id, plexId: account.id }
            );
            if (!body || body.plexIds.includes(account.id)) {
              skippedUsers.push({
                id: account.id,
                name: account.username,
                reason: ApiErrorCode.ExistingAccount,
              });
            }
          } else if (!body || body.plexIds.includes(account.id)) {
            if (await mainPlexTv.checkUserAccess(parseInt(account.id))) {
              const newUser = withNewUserDefaults(
                new User({
                  plexUsername: account.username,
                  email: account.email,
                  permissions: settings.main.defaultPermissions,
                  plexId: parseInt(account.id),
                  plexToken: '',
                  avatar: account.thumb,
                  userType: UserType.PLEX,
                })
              );
              await userRepository.save(newUser);
              createdUsers.push(newUser);
            }
          }
        }
      }

      return res.status(201).json({
        createdUsers: User.filterMany(createdUsers),
        refreshedUsers,
        skippedUsers,
      });
    } catch (e) {
      next({ status: 500, message: e.message });
    }
  }
);

/**
 * Imports Jellyfin or Emby users: new ones (all, or those chosen) get an
 * account; existing ones get their name and avatar refreshed. A user whose
 * name is already another account's email or name is skipped with the
 * reason: they sign in with that account and link this server.
 */
const importJellyfinUsers = async (
  kind: JellyfinFamilyKind,
  chosenIds: string[] | undefined
) => {
  const settings = getSettings();
  const userRepository = getRepository(User);
  const jellyfinClient = await jellyfinClientFor(kind, { asAdmin: true });

  const createdUsers: User[] = [];
  const skippedUsers: { id: string; name: string; reason: string }[] = [];
  let refreshedUsers = 0;

  const jellyfinUsers = (await jellyfinClient.getUsers()).users.filter(
    (jellyfinUser) => normalizeJellyfinGuid(jellyfinUser.Id)
  );
  const linked = await linkedJellyfinUsers(
    jellyfinUsers.map((jellyfinUser) => jellyfinUser.Id),
    kind
  );
  // No list imports everyone new, as on Import Plex Users.
  const chosen = chosenIds
    ? new Set(chosenIds.map((id) => normalizeJellyfinGuid(id)))
    : null;

  for (const jellyfinUser of jellyfinUsers) {
    const jellyfinUserId = normalizeJellyfinGuid(jellyfinUser.Id)!;
    const user = linked.get(jellyfinUserId);

    if (user) {
      // Already imported: refresh the name, and the avatar if it changed and
      // comes from this server, as Import Plex Users does. Settings and
      // permissions are untouched.
      const ownPicture = user.userType === USER_TYPE[kind];
      const { changed } = ownPicture
        ? await checkAvatarChanged(user, kind)
        : { changed: false };
      await userRepository.update(user.id, {
        [USERNAME[kind]]: jellyfinUser.Name,
        ...(changed && user.avatarVersion
          ? {
              avatar: `/avatarproxy/${user[USER_ID[kind]]}?v=${user.avatarVersion}`,
            }
          : {}),
      });
      refreshedUsers += 1;
    } else if (!chosen || chosen.has(jellyfinUserId)) {
      const taken = await userRepository
        .createQueryBuilder('user')
        .where('user.email = :email', {
          email: (jellyfinUser.Name ?? '').toLowerCase(),
        })
        .getExists();
      if (taken) {
        logger.info(
          `${serverName(kind)} user not imported: another account already has their name as its email`,
          { label: 'API', jellyfinUserId: jellyfinUser.Id }
        );
        skippedUsers.push({
          id: jellyfinUser.Id,
          name: jellyfinUser.Name,
          reason: ApiErrorCode.ExistingAccount,
        });
        continue;
      }

      const newUser = withNewUserDefaults(
        new User({
          ...jellyfinAccountColumns(kind, {
            username: jellyfinUser.Name,
            userId: jellyfinUser.Id,
            deviceId: Buffer.from(
              `BOT_seerr_${jellyfinUser.Name ?? ''}`
            ).toString('base64'),
          }),
          email: jellyfinUser.Name,
          permissions: settings.main.defaultPermissions,
          avatar: `/avatarproxy/${jellyfinUser.Id}`,
          userType: USER_TYPE[kind],
        })
      );

      await userRepository.save(newUser);
      createdUsers.push(newUser);
    }
  }

  return {
    createdUsers: User.filterMany(createdUsers),
    refreshedUsers,
    skippedUsers,
  };
};

router.post(
  '/import-from-jellyfin',
  isAuthenticated(Permission.MANAGE_USERS),
  async (req, res, next) => {
    try {
      const body = req.body as { jellyfinUserIds?: string[] } | undefined;
      // Jellyfin, or Emby when it is the one connected (for callers from
      // before Emby had its own import).
      const kind = isConnected('jellyfin')
        ? 'jellyfin'
        : (jellyfinFamilyServer() ?? 'jellyfin');
      if (!isConnected(kind)) {
        return next({ status: 400, message: 'Jellyfin is not connected.' });
      }

      return res
        .status(201)
        .json(await importJellyfinUsers(kind, body?.jellyfinUserIds));
    } catch (e) {
      next({ status: 500, message: e.message });
    }
  }
);

router.post(
  '/import-from-emby',
  isAuthenticated(Permission.MANAGE_USERS),
  async (req, res, next) => {
    try {
      const body = req.body as { embyUserIds?: string[] } | undefined;
      if (!isConnected('emby')) {
        return next({ status: 400, message: 'Emby is not connected.' });
      }

      return res
        .status(201)
        .json(await importJellyfinUsers('emby', body?.embyUserIds));
    } catch (e) {
      next({ status: 500, message: e.message });
    }
  }
);

router.post(
  '/import-from-silo',
  isAuthenticated(Permission.MANAGE_USERS),
  async (req, res, next) => {
    try {
      const body = req.body as { siloUserIds?: string[] } | undefined;
      if (!isConnected('silo')) {
        return next({ status: 400, message: 'Silo is not connected.' });
      }
      if (siloResetPending()) {
        return next({ status: 503, message: SILO_RESETTING });
      }
      return res.status(201).json(await importSiloUsers(body?.siloUserIds));
    } catch (e) {
      next({
        status: e instanceof SiloResettingError ? e.status : 500,
        message: e.message,
      });
    }
  }
);

router.get<{ id: string }, QuotaResponse>(
  '/:id/quota',
  async (req, res, next) => {
    try {
      const userRepository = getRepository(User);

      if (
        Number(req.params.id) !== req.user?.id &&
        !req.user?.hasPermission(
          [Permission.MANAGE_USERS, Permission.MANAGE_REQUESTS],
          { type: 'and' }
        )
      ) {
        return next({
          status: 403,
          message:
            "You do not have permission to view this user's request limits.",
        });
      }

      const user = await userRepository.findOneOrFail({
        where: { id: Number(req.params.id) },
      });

      const quotas = await user.getQuota();

      return res.status(200).json(quotas);
    } catch (e) {
      next({ status: 404, message: e.message });
    }
  }
);

router.get<{ id: string }, UserWatchDataResponse>(
  '/:id/watch_data',
  isOwnProfileOrAdmin(),
  async (req, res, next) => {
    const settings = getSettings().tautulli;

    // Tautulli is Plex's watch history: read only while Plex is connected.
    if (
      !isConnected('plex') ||
      !settings.hostname ||
      !settings.port ||
      !settings.apiKey
    ) {
      return next({
        status: 404,
        message: 'Tautulli API not configured.',
      });
    }

    try {
      const user = await getRepository(User).findOneOrFail({
        where: { id: Number(req.params.id) },
        select: { id: true, plexId: true },
      });

      const tautulli = new TautulliAPI(settings);

      const watchStats = await tautulli.getUserWatchStats(user);
      const watchHistory = await tautulli.getUserWatchHistory(user);

      const recentlyWatched = sortBy(
        await getRepository(Media).find({
          where: [
            {
              mediaType: MediaType.MOVIE,
              ratingKey: In(
                watchHistory
                  .filter((record) => record.media_type === 'movie')
                  .map((record) => record.rating_key)
              ),
            },
            {
              mediaType: MediaType.MOVIE,
              ratingKey4k: In(
                watchHistory
                  .filter((record) => record.media_type === 'movie')
                  .map((record) => record.rating_key)
              ),
            },
            {
              mediaType: MediaType.TV,
              ratingKey: In(
                watchHistory
                  .filter((record) => record.media_type === 'episode')
                  .map((record) => record.grandparent_rating_key)
              ),
            },
            {
              mediaType: MediaType.TV,
              ratingKey4k: In(
                watchHistory
                  .filter((record) => record.media_type === 'episode')
                  .map((record) => record.grandparent_rating_key)
              ),
            },
          ],
        }),
        [
          (media) =>
            findIndex(
              watchHistory,
              (record) =>
                (!!media.ratingKey &&
                  parseInt(media.ratingKey) ===
                    (record.media_type === 'movie'
                      ? record.rating_key
                      : record.grandparent_rating_key)) ||
                (!!media.ratingKey4k &&
                  parseInt(media.ratingKey4k) ===
                    (record.media_type === 'movie'
                      ? record.rating_key
                      : record.grandparent_rating_key))
            ),
        ]
      );

      return res.status(200).json({
        recentlyWatched,
        playCount: watchStats.total_plays,
      });
    } catch (e) {
      logger.error('Something went wrong fetching user watch data', {
        label: 'API',
        errorMessage: e.message,
        userId: req.params.id,
      });
      next({
        status: 500,
        message: 'Failed to fetch user watch data.',
      });
    }
  }
);

router.get<{ id: string }, WatchlistResponse>(
  '/:id/watchlist',
  async (req, res, next) => {
    if (
      Number(req.params.id) !== req.user?.id &&
      !req.user?.hasPermission(
        [Permission.MANAGE_REQUESTS, Permission.WATCHLIST_VIEW],
        {
          type: 'or',
        }
      )
    ) {
      return next({
        status: 403,
        message: "You do not have permission to view this user's Watchlist.",
      });
    }

    const itemsPerPage = 20;
    const page = req.query.page ? Number(req.query.page) : 1;
    const offset = (page - 1) * itemsPerPage;
    const sort = watchlistSortOf(req.query.sort);

    const user = await getRepository(User).findOne({
      where: { id: Number(req.params.id) },
      select: { id: true, plexToken: true },
    });
    if (!user) {
      return next({ status: 404, message: 'User not found.' });
    }

    const [result, total] = await savedWatchlistPage(
      user.id,
      offset,
      itemsPerPage,
      sort
    );
    if (total) {
      return res.json({
        page: page,
        totalPages: Math.ceil(total / itemsPerPage),
        totalResults: total,
        results: await withCards(req, result),
      });
    }

    if (!user.plexToken) {
      return res.json({
        page: 1,
        totalPages: 1,
        totalResults: 0,
        results: [],
      });
    }

    const plexTV = new PlexTvAPI(user.plexToken);

    const watchlist = await plexTV.getWatchlist({ offset, sort });

    return res.json({
      page,
      totalPages: Math.ceil(watchlist.totalSize / itemsPerPage),
      totalResults: watchlist.totalSize,
      results: await withCards(
        req,
        watchlist.items.map((item) => ({
          id: item.tmdbId,
          ratingKey: item.ratingKey,
          title: item.title,
          mediaType:
            item.type === 'show' ? ('tv' as const) : ('movie' as const),
          tmdbId: item.tmdbId,
        }))
      ),
    });
  }
);

export default router;
