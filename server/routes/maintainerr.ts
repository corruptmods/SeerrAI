import { MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import {
  KeepNotAllowedError,
  NotScheduledError,
  getDeletingSoon,
  isMaintainerrConfigured,
  keepTitle,
} from '@server/lib/deletingSoon';
import { featureEnabled } from '@server/lib/features';
import logger from '@server/logger';
import { titlesWithList } from '@server/routes/titles';
import { Router } from 'express';
import { In } from 'typeorm';
import { z } from 'zod';

/*
 * What Maintainerr is about to delete (badges, home page row) and the Keep
 * button. Open to anyone signed in: seeing what's leaving and asking to keep it
 * aren't admin actions. Keep postpones rather than excludes, so nobody can
 * permanently shield a title from the rules.
 */
const maintainerrRoutes = Router();

/** TMDB ids per lookup; well under SQLite's 999 bound parameters. */
const LOOKUP_CHUNK = 500;

/**
 * How long the home page itself waits for this row's titles (?quick=true).
 * Knowing whether the row shows matters more; the page asks again for the
 * titles that weren't ready.
 */
const QUICK_WAIT_MS = 150;

maintainerrRoutes.get('/deleting', async (req, res, next) => {
  try {
    // Off globally or for this person: nothing shown.
    if (!featureEnabled('deletingSoon', req.user)) {
      return res.status(200).json({ enabled: false, items: [] });
    }
    const items = await getDeletingSoon();

    // Cards need Seerr's own media ids for admin actions; a TMDB id would
    // target the wrong record. Looked up by TMDB id in chunks per media type:
    // one (tmdbId AND mediaType) OR ... term per title exceeded SQLite's
    // parameter limit once a rule matched enough titles.
    const rows: Pick<Media, 'id' | 'tmdbId' | 'mediaType'>[] = [];
    for (const mediaType of [MediaType.MOVIE, MediaType.TV]) {
      const ids = [
        ...new Set(
          items
            .filter((item) => item.mediaType === mediaType)
            .map((item) => item.tmdbId)
        ),
      ];
      for (let i = 0; i < ids.length; i += LOOKUP_CHUNK) {
        rows.push(
          ...(await getRepository(Media).find({
            select: { id: true, tmdbId: true, mediaType: true },
            where: { mediaType, tmdbId: In(ids.slice(i, i + LOOKUP_CHUNK)) },
          }))
        );
      }
    }
    const mediaIds = new Map(
      rows.map((row) => [`${row.mediaType}:${row.tmdbId}`, row.id])
    );

    return res.status(200).json({
      enabled: isMaintainerrConfigured(),
      items: items.map((item) => ({
        mediaId: mediaIds.get(`${item.mediaType}:${item.tmdbId}`) ?? null,
        tmdbId: item.tmdbId,
        mediaType: item.mediaType,
        deleteAt: item.deleteAt.toISOString(),
        showBadge: item.showBadge,
        showInRow: item.showInRow,
        canKeep: item.canKeep,
      })),
      // The home page row's, so its cards come drawn.
      ...(String(req.query.titles) === 'true' && {
        titles: await titlesWithList(
          req,
          items.filter((item) => item.showInRow),
          String(req.query.quick) === 'true' ? QUICK_WAIT_MS : undefined
        ),
      }),
    });
  } catch (e) {
    return next({ status: 500, message: e.message });
  }
});

const keepBody = z.object({
  tmdbId: z.number().int().positive(),
  mediaType: z.enum([MediaType.MOVIE, MediaType.TV]),
});

maintainerrRoutes.post('/keep', async (req, res, next) => {
  if (!isMaintainerrConfigured()) {
    return next({ status: 403, message: 'Maintainerr is not set up.' });
  }
  // Keep is part of Deleting Soon: off globally or for this person means off
  // here too, not just a hidden button.
  if (!featureEnabled('deletingSoon', req.user)) {
    return next({ status: 403, message: 'Deleting Soon is turned off.' });
  }

  try {
    const { tmdbId, mediaType } = keepBody.parse(req.body);
    const still = await keepTitle(
      mediaType,
      tmdbId,
      req.user?.displayName ?? `user ${req.user?.id}`,
      req.user?.id
    );

    return res.status(200).json({
      deleteAt: still ? still.deleteAt.toISOString() : null,
    });
  } catch (e) {
    if (e instanceof z.ZodError) {
      return next({ status: 400, message: e.issues[0]?.message });
    }

    if (e instanceof KeepNotAllowedError) {
      return next({ status: 403, message: e.message });
    }

    if (e instanceof NotScheduledError) {
      return next({ status: 404, message: e.message });
    }

    logger.error('Could not keep a title', {
      label: 'Maintainerr',
      errorMessage: e.message,
    });
    return next({
      status: 502,
      message: 'Maintainerr did not accept the request. Try again shortly.',
    });
  }
});

export default maintainerrRoutes;
