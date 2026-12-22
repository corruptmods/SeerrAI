import { MediaStatus } from '@server/constants/media';
import type { getIntl } from '@server/i18n';
import globalMessages from '@server/i18n/globalMessages';
import { Notification } from '.';
import type { NotificationPayload } from './agents/agent';

/** The status a request notification shows; undefined for types with none. */
export const requestStatusText = (
  type: Notification,
  payload: NotificationPayload,
  intl: ReturnType<typeof getIntl>
): string | undefined => {
  switch (type) {
    case Notification.MEDIA_AUTO_REQUESTED:
      return intl.formatMessage(
        payload.media?.status === MediaStatus.PENDING
          ? globalMessages.pendingApproval
          : globalMessages.processing
      );
    case Notification.MEDIA_PENDING:
      return intl.formatMessage(globalMessages.pendingApproval);
    case Notification.MEDIA_APPROVED:
    case Notification.MEDIA_AUTO_APPROVED:
      return intl.formatMessage(globalMessages.processing);
    case Notification.MEDIA_AVAILABLE:
      return intl.formatMessage(globalMessages.available);
    case Notification.MEDIA_DECLINED:
      return intl.formatMessage(globalMessages.declined);
    case Notification.MEDIA_FAILED:
    case Notification.REQUEST_FAILED:
      return intl.formatMessage(globalMessages.failed);
  }
};
