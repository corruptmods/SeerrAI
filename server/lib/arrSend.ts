import { MediaRequestStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import type Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import { claimDelivery } from '@server/lib/notificationDelivery';
import { Notification } from '@server/lib/notifications';
import { markUndispatchable } from '@server/lib/requestDispatch';
import logger from '@server/logger';
import axios from 'axios';
import { In, IsNull, MoreThan, Not } from 'typeorm';

/** How long to wait before each further try when Radarr or Sonarr is busy. */
export const sendWaits = { ms: [15_000, 60_000, 180_000] };

/** Requests being sent, or waiting for another try. */
const sending = new Set<number>();

/** Whether a request is still on its way to Radarr or Sonarr. */
export const isBeingSent = (requestId: number): boolean =>
  sending.has(requestId);

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms).unref();
  });

/** The request error under the ones our API clients wrap it in. */
const requestError = (e: unknown) => {
  let error = e;
  while (error instanceof Error) {
    if (axios.isAxiosError(error)) {
      return error;
    }
    error = error.cause;
  }
  return undefined;
};

/** Not answered, or answered that it can't right now: worth another try. */
export const mayPass = (e: unknown): boolean => {
  const error = requestError(e);
  if (!error) {
    return false;
  }
  const status = error.response?.status;
  return !status || status === 408 || status === 429 || status >= 500;
};

/** Why Radarr or Sonarr didn't take a request, without its address. */
export const refusalReason = (e: unknown, app: string): string => {
  const error = requestError(e);
  if (error && !error.response) {
    return error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT'
      ? `${app} did not answer in time`
      : `${app} could not be reached`;
  }
  const data: unknown = error?.response?.data;
  const said = (Array.isArray(data) ? data : [data])
    .map((item) => item?.errorMessage ?? item?.message)
    .filter((text) => typeof text === 'string' && text)
    .join(' ');
  const message = said || (e instanceof Error ? e.message : String(e));
  return `${app} did not take the request: ${message}`;
};

const stillApproved = (requestId: number): Promise<boolean> =>
  getRepository(MediaRequest).exists({
    where: { id: requestId, status: MediaRequestStatus.APPROVED },
  });

/** Marks a request failed, with the reason on its title, and tells people. */
export const failRequest = async (
  request: MediaRequest,
  media: Media,
  reason: string,
  manager?: Parameters<typeof markUndispatchable>[2]
): Promise<void> => {
  await markUndispatchable(request, reason, manager);
  if (await claimDelivery(request.id, Notification.MEDIA_FAILED)) {
    MediaRequest.sendNotification(request, media, Notification.MEDIA_FAILED);
  }
};

/**
 * Sends an approved request to Radarr or Sonarr, trying again when it doesn't
 * answer. `send` must be safe to repeat: a try that timed out may have been
 * taken all the same, so it looks for the title before adding it.
 */
export const sendApproved = async <T>({
  request,
  media,
  app,
  send,
  sent,
}: {
  request: MediaRequest;
  media: Media;
  app: 'Radarr' | 'Sonarr';
  send: () => Promise<T>;
  /** Runs once it's there; failing here doesn't fail the request. */
  sent: (result: T) => Promise<void>;
}): Promise<void> => {
  sending.add(request.id);
  const about = {
    label: 'Media Request',
    requestId: request.id,
    mediaId: media.id,
  };
  try {
    let result: T;
    for (let tries = 0; ; tries++) {
      try {
        result = await send();
        break;
      } catch (e) {
        const wait = sendWaits.ms[tries];
        if (wait === undefined || !mayPass(e)) {
          // Declined or deleted meanwhile: nothing left to fail.
          if (await stillApproved(request.id)) {
            await failRequest(request, media, refusalReason(e, app));
          }
          return;
        }
        logger.warn(
          `${refusalReason(e, app)}; trying again in ${Math.round(wait / 1000)} seconds`,
          about
        );
        await pause(wait);
        if (!(await stillApproved(request.id))) {
          return;
        }
      }
    }
    try {
      await sent(result);
    } catch (e) {
      logger.error(
        `${app} has the request, but something after that went wrong`,
        { ...about, errorMessage: e instanceof Error ? e.message : String(e) }
      );
    }
  } catch (e) {
    logger.error(`Could not finish sending a request to ${app}`, {
      ...about,
      errorMessage: e instanceof Error ? e.message : String(e),
    });
  } finally {
    sending.delete(request.id);
  }
};

/**
 * Requests approved in the last hour that Radarr or Sonarr never confirmed,
 * such as one waiting for another try when Seerr AI restarted.
 */
export const unsentRequests = (): Promise<MediaRequest[]> => {
  const recent = {
    status: MediaRequestStatus.APPROVED,
    type: In([MediaType.MOVIE, MediaType.TV]),
    updatedAt: MoreThan(new Date(Date.now() - 60 * 60 * 1000)),
  };
  return getRepository(MediaRequest).find({
    where: [
      {
        ...recent,
        is4k: false,
        media: { id: Not(IsNull()), externalServiceId: IsNull() },
      },
      {
        ...recent,
        is4k: true,
        media: { id: Not(IsNull()), externalServiceId4k: IsNull() },
      },
    ],
    relations: { media: true, requestedBy: true },
  });
};
