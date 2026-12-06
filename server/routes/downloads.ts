import {
  DownloadNotFoundError,
  cancelDownload,
} from '@server/lib/cancelDownload';
import { Permission } from '@server/lib/permissions';
import { isAuthenticated } from '@server/middleware/auth';
import { Router } from 'express';

const downloadRoutes = Router();

/**
 * Cancels a download: removes it from the download client with its files.
 * Radarr's, Sonarr's and Lidarr's grabs are blocklisted; `search` has them
 * look for another release.
 */
downloadRoutes.post<
  Record<string, never>,
  unknown,
  { downloadId?: unknown; search?: unknown }
>(
  '/cancel',
  isAuthenticated([Permission.MANAGE_REQUESTS, Permission.ADMIN], {
    type: 'or',
  }),
  async (req, res, next) => {
    const downloadId = req.body?.downloadId;
    if (typeof downloadId !== 'string' || !downloadId.trim()) {
      return next({ status: 400, message: 'A download id is required.' });
    }
    try {
      return res.status(200).json(
        await cancelDownload(downloadId, {
          search: req.body?.search === true,
          user: req.user,
        })
      );
    } catch (e) {
      if (e instanceof DownloadNotFoundError) {
        return next({ status: 404, message: e.message });
      }
      return next({
        status: 502,
        message: `The download could not be cancelled: ${e.message}`,
      });
    }
  }
);

export default downloadRoutes;
