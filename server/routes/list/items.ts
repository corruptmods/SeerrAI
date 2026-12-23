/**
 * List titles, the current user's markers, and the watched-state suggestions
 * derived from them.
 */
import TheMovieDb from '@server/api/themoviedb';
import { MediaRequestStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import {
  MediaList,
  MediaListItem,
  MediaListWatchSuggestion,
} from '@server/entity/MediaList';
import { MediaRequest } from '@server/entity/MediaRequest';
import { MediaRequestWatcher } from '@server/entity/MediaRequestWatcher';
import type { User } from '@server/entity/User';
import { featureEnabled } from '@server/lib/features';
import { accessibleListIds, loadAccessibleList } from '@server/lib/listAccess';
import { notifyListActivity } from '@server/lib/listActivity';
import { requestListAdd } from '@server/lib/listRequests';
import { listTitle } from '@server/lib/listTitles';
import { refreshWatchSuggestions } from '@server/lib/listWatchSync';
import { getSeriesProgress } from '@server/lib/seriesProgress';
import logger from '@server/logger';
import { isAuthenticated } from '@server/middleware/auth';
import { mapWithConcurrency } from '@server/utils/mapWithConcurrency';
import { Router } from 'express';
import { In, IsNull } from 'typeorm';

const listRoutes = Router();

// Everything the current user has marked, in one request: cards badge
// posters from it, and SWR dedupes this one key instead of a request per card.
listRoutes.get('/markers', isAuthenticated(), async (req, res, next) => {
  try {
    const userId = req.user?.id as number;
    // Titles this user is notified about: their live requests unless muted,
    // plus anything they explicitly watch. Only the titles are read, not who
    // asked, the seasons and the rest.
    const [onLists, ownRequests, watched] = await Promise.all([
      accessibleListIds(userId).then((listIds) =>
        listIds.length
          ? getRepository(MediaListItem).find({
              select: { tmdbId: true, mediaType: true },
              where: { listId: In(listIds) },
            })
          : []
      ),
      getRepository(MediaRequest).find({
        select: {
          id: true,
          media: { id: true, tmdbId: true, mediaType: true },
        },
        where: {
          requestedBy: { id: userId },
          status: In([MediaRequestStatus.PENDING, MediaRequestStatus.APPROVED]),
          requesterMuted: false,
        },
        relations: { media: true },
        loadEagerRelations: false,
      }),
      getRepository(MediaRequestWatcher).find({
        select: {
          id: true,
          request: {
            id: true,
            media: { id: true, tmdbId: true, mediaType: true },
          },
        },
        where: { userId },
        relations: { request: { media: true } },
        loadEagerRelations: false,
      }),
    ]);

    const notify = [...ownRequests, ...watched.map((w) => w.request)]
      .filter((request) => request?.media)
      .map((request) => ({
        tmdbId: request.media.tmdbId,
        mediaType: request.media.mediaType,
      }));

    return res.status(200).json({
      lists: onLists.map((item) => ({
        tmdbId: item.tmdbId,
        mediaType: item.mediaType,
      })),
      notify,
    });
  } catch (e) {
    logger.error('Failed to load markers', {
      label: 'API',
      errorMessage: e.message,
    });
    next({ status: 500, message: 'Failed to load markers.' });
  }
});

/** Max titles per lookup; a collection's films fit easily. */
const CONTAINS_LIMIT = 500;

// Which of the caller's lists contain a title, or each of several
// (tmdbIds=1,2,3: a collection's films), one entry per list and title.
listRoutes.get('/contains', isAuthenticated(), async (req, res, next) => {
  try {
    const userId = req.user?.id as number;
    const mediaType = req.query.mediaType === 'tv' ? 'tv' : 'movie';
    // An array when the API spec has split it, else a string.
    const raw = req.query.tmdbIds as unknown;
    const tmdbIds =
      raw !== undefined
        ? (Array.isArray(raw) ? raw : String(raw).split(','))
            .filter((id) => id !== '')
            .map(Number)
        : [Number(req.query.tmdbId)];

    if (
      !tmdbIds.length ||
      tmdbIds.length > CONTAINS_LIMIT ||
      !tmdbIds.every((id) => Number.isInteger(id) && id > 0)
    ) {
      return next({
        status: 400,
        message: 'A valid tmdbId, or tmdbIds, is required.',
      });
    }

    const accessibleIds = await accessibleListIds(userId);

    if (!accessibleIds.length) {
      return res.status(200).json([]);
    }

    const items = await getRepository(MediaListItem).find({
      where: { listId: In(accessibleIds), tmdbId: In(tmdbIds), mediaType },
    });

    const lists = await getRepository(MediaList).find({
      where: { id: In(items.map((item) => item.listId)) },
    });

    return res.status(200).json(
      items.map((item) => ({
        listId: item.listId,
        listName: lists.find((list) => list.id === item.listId)?.name ?? '',
        tmdbId: item.tmdbId,
      }))
    );
  } catch (e) {
    logger.error('Failed to check list membership', {
      label: 'API',
      errorMessage: e.message,
    });
    next({ status: 500, message: 'Failed to check lists.' });
  }
});

/*
 * The viewer's position in each series on a list, from watch history
 * (Tautulli for Plex, else Jellyfin or Emby). Each user sees their own
 * position on a shared list.
 */
listRoutes.get<{ listId: string }>(
  '/:listId/progress',
  isAuthenticated(),
  async (req, res, next) => {
    try {
      const access = await loadAccessibleList(
        Number(req.params.listId),
        req.user?.id as number
      );

      if (!access) {
        return next({ status: 404, message: 'List not found.' });
      }

      const items = await getRepository(MediaListItem).find({
        select: { tmdbId: true, mediaType: true },
        where: { listId: access.list.id, mediaType: MediaType.TV },
      });

      return res.status(200).json(
        await getSeriesProgress(
          req.user as User,
          items.map((item) => item.tmdbId)
        )
      );
    } catch (e) {
      logger.error('Failed to load series progress', {
        label: 'API',
        errorMessage: e instanceof Error ? e.message : String(e),
      });

      return next({ status: 500, message: 'Unable to load progress.' });
    }
  }
);

// Pending removal suggestions for the caller's own lists. Fetched on app load,
// which also starts the (throttled) watch-history check.
listRoutes.get('/suggestions', isAuthenticated(), async (req, res, next) => {
  try {
    // Disabled: no watch-history check, no suggestions.
    if (!featureEnabled('watchSuggestions', req.user)) {
      return res.status(200).json([]);
    }
    // Answer from stored suggestions while the throttled check runs in the
    // background: it makes many slow history queries. Its findings appear on
    // the next load; an unreachable history fails only the check.
    refreshWatchSuggestions(req.user as User).catch((e) => {
      logger.debug('Could not refresh watch suggestions', {
        label: 'API',
        userId: req.user?.id,
        errorMessage: e instanceof Error ? e.message : String(e),
      });
    });

    const lists = await getRepository(MediaList).find({
      where: { ownerId: req.user?.id as number, watchedSync: true },
    });

    if (!lists.length) {
      return res.status(200).json([]);
    }

    const suggestions = await getRepository(MediaListWatchSuggestion).find({
      where: {
        listId: In(lists.map((list) => list.id)),
        dismissedAt: IsNull(),
      },
    });

    const tmdb = new TheMovieDb();

    const hydrated = await mapWithConcurrency(
      suggestions,
      3,
      async (suggestion) => {
        const base = {
          id: suggestion.id,
          listId: suggestion.listId,
          listName:
            lists.find((list) => list.id === suggestion.listId)?.name ?? '',
          tmdbId: suggestion.item?.tmdbId,
          mediaType: suggestion.item?.mediaType,
        };

        try {
          const { title, posterPath } = await listTitle(
            tmdb,
            base.tmdbId,
            base.mediaType
          );
          return { ...base, title, posterPath };
        } catch (e) {
          logger.debug('Could not hydrate a list preview', {
            label: 'API',
            tmdbId: base.tmdbId,
            errorMessage: e instanceof Error ? e.message : String(e),
          });

          return base;
        }
      }
    );

    return res.status(200).json(hydrated);
  } catch (e) {
    logger.error('Failed to fetch watch suggestions', {
      label: 'API',
      errorMessage: e.message,
    });
    next({ status: 500, message: 'Failed to fetch suggestions.' });
  }
});

listRoutes.post<{ suggestionId: string }>(
  '/suggestions/:suggestionId',
  isAuthenticated(),
  async (req, res, next) => {
    try {
      const suggestionRepository = getRepository(MediaListWatchSuggestion);

      const suggestion = await suggestionRepository.findOne({
        where: { id: Number(req.params.suggestionId) },
        relations: { list: true },
      });

      if (!suggestion || suggestion.list?.ownerId !== req.user?.id) {
        return next({ status: 404, message: 'Suggestion not found.' });
      }

      if (req.body.action === 'remove') {
        // Deleting the item cascades to the suggestion.
        await getRepository(MediaListItem).delete({ id: suggestion.itemId });

        return res.status(200).json({ removed: true });
      }

      // Kept: never suggest this title again for this list.
      suggestion.dismissedAt = new Date();
      await suggestionRepository.save(suggestion);

      return res.status(200).json({ removed: false });
    } catch (e) {
      logger.error('Failed to act on watch suggestion', {
        label: 'API',
        errorMessage: e.message,
      });
      next({ status: 500, message: 'Failed to update suggestion.' });
    }
  }
);

// Anyone who can see a list can curate it; membership is the owner's call.
listRoutes.post<{ listId: string }>(
  '/:listId/item',
  isAuthenticated(),
  async (req, res, next) => {
    try {
      const access = await loadAccessibleList(
        Number(req.params.listId),
        req.user?.id as number
      );

      if (!access) {
        return next({ status: 404, message: 'List not found.' });
      }
      // Playlists hold songs; films and series go on watch lists.
      if (access.list.kind === 'music') {
        return next({
          status: 400,
          message: 'Films and series go on a watch list, not a playlist.',
        });
      }

      const tmdbId = Number(req.body.tmdbId);
      const mediaType = req.body.mediaType === 'tv' ? 'tv' : 'movie';

      if (!Number.isFinite(tmdbId)) {
        return next({ status: 400, message: 'A valid tmdbId is required.' });
      }

      const itemRepository = getRepository(MediaListItem);

      const existing = await itemRepository.findOne({
        where: { listId: access.list.id, tmdbId, mediaType },
      });

      if (!existing) {
        // Store the poster now so the overview and roulette never need a live
        // TMDB lookup for artwork.
        let posterPath: string | null = null;

        try {
          posterPath =
            (await listTitle(new TheMovieDb(), tmdbId, mediaType)).posterPath ??
            null;
        } catch (e) {
          // Backfilled on the next overview load.
          logger.debug('Could not store a poster when adding to a list', {
            label: 'API',
            tmdbId,
            errorMessage: e instanceof Error ? e.message : String(e),
          });
        }

        await itemRepository.save(
          new MediaListItem({
            listId: access.list.id,
            tmdbId,
            mediaType,
            posterPath,
            addedById: req.user?.id,
          })
        );

        // Touch the list for recency ordering. Update by id: saving the loaded
        // entity would re-persist its loaded relations.
        await getRepository(MediaList).update(access.list.id, {
          updatedAt: new Date(),
        });

        await notifyListActivity(
          access.list,
          { tmdbId, mediaType },
          'added',
          req.user as User
        );

        // A request window adding to its "Also add to" lists sends false: it
        // has just requested what the person chose.
        const request =
          req.body.request === false
            ? undefined
            : await requestListAdd(tmdbId, mediaType, req.user as User);

        return res.status(200).json({ added: true, request });
      }

      return res.status(200).json({ added: true });
    } catch (e) {
      logger.error('Failed to add list item', {
        label: 'API',
        errorMessage: e.message,
      });
      next({ status: 500, message: 'Failed to add to list.' });
    }
  }
);

listRoutes.post<{ listId: string }>(
  '/:listId/item/watched',
  isAuthenticated(),
  async (req, res, next) => {
    try {
      const access = await loadAccessibleList(
        Number(req.params.listId),
        req.user?.id as number
      );

      if (!access) {
        return next({ status: 404, message: 'List not found.' });
      }

      const tmdbId = Number(req.body.tmdbId);
      const mediaType = req.body.mediaType === 'tv' ? 'tv' : 'movie';
      const watched = req.body.watched !== false;

      if (!Number.isFinite(tmdbId)) {
        return next({ status: 400, message: 'A valid tmdbId is required.' });
      }

      const itemRepository = getRepository(MediaListItem);
      const item = await itemRepository.findOne({
        where: { listId: access.list.id, tmdbId, mediaType },
      });

      if (!item) {
        return next({ status: 404, message: 'Item not on this list.' });
      }

      const wasWatched = !!item.watchedAt;

      // Update by id: saving the loaded item would write back its loaded
      // watchedBy, crediting whoever marked it before.
      await itemRepository.update(item.id, {
        watchedAt: watched ? new Date() : null,
        watchedById: watched ? (req.user?.id ?? null) : null,
      });

      // Announce only the change into watched.
      if (watched && !wasWatched) {
        await notifyListActivity(
          access.list,
          { tmdbId, mediaType },
          'watched',
          req.user as User
        );
      }

      return res.status(200).json({ watched });
    } catch (e) {
      logger.error('Failed to update watched state', {
        label: 'API',
        errorMessage: e.message,
      });
      next({ status: 500, message: 'Failed to update watched state.' });
    }
  }
);

listRoutes.delete<{ listId: string }>(
  '/:listId/item',
  isAuthenticated(),
  async (req, res, next) => {
    try {
      const access = await loadAccessibleList(
        Number(req.params.listId),
        req.user?.id as number
      );

      if (!access) {
        return next({ status: 404, message: 'List not found.' });
      }

      const tmdbId = Number(req.query.tmdbId);
      const mediaType = req.query.mediaType === 'tv' ? 'tv' : 'movie';

      if (!Number.isFinite(tmdbId)) {
        return next({ status: 400, message: 'A valid tmdbId is required.' });
      }

      const { affected } = await getRepository(MediaListItem).delete({
        listId: access.list.id,
        tmdbId,
        mediaType,
      });

      if (affected) {
        await notifyListActivity(
          access.list,
          { tmdbId, mediaType },
          'removed',
          req.user as User
        );
      }

      return res.status(200).json({ added: false });
    } catch (e) {
      logger.error('Failed to remove list item', {
        label: 'API',
        errorMessage: e.message,
      });
      next({ status: 500, message: 'Failed to remove from list.' });
    }
  }
);

export default listRoutes;
