import { IssueStatus, IssueTypeName } from '@server/constants/issue';
import { MediaStatus } from '@server/constants/media';
import type { PushoverPriority } from '@server/constants/pushover';
import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import { getIntl } from '@server/i18n';
import globalMessages from '@server/i18n/globalMessages';
import {
  declineReasonOf,
  escapeHtml,
} from '@server/lib/notifications/declineReason';
import { eventText } from '@server/lib/notifications/eventTitles';
import notificationHttp from '@server/lib/notifications/http';
import { mediaPagePath } from '@server/lib/notifications/mediaPage';
import type { NotificationAgentPushover } from '@server/lib/settings';
import { NotificationAgentKey, getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import type { AvailableLocale } from '@server/types/languages';
import {
  Notification,
  hasNotificationType,
  shouldSendAdminNotification,
} from '..';
import type { NotificationAgent, NotificationPayload } from './agent';
import { BaseAgent } from './agent';

interface PushoverImagePayload {
  attachment_base64: string;
  attachment_type: string;
}

/** Pushover's values: -1 is quiet, 1 bypasses the person's quiet hours. */
const PRIORITY_VALUES: Record<Exclude<PushoverPriority, 'problems'>, number> = {
  low: -1,
  normal: 0,
  high: 1,
};

interface PushoverPayload extends PushoverImagePayload {
  token: string;
  user: string;
  title: string;
  message: string;
  url: string;
  url_title: string;
  priority: number;
  html: number;
}

/** Pushover's message length limit. */
const MESSAGE_LIMIT = 1024;

class PushoverAgent
  extends BaseAgent<NotificationAgentPushover>
  implements NotificationAgent
{
  protected getSettings(): NotificationAgentPushover {
    if (this.settings) {
      return this.settings;
    }

    const settings = getSettings();

    return settings.notifications.agents.pushover;
  }

  public shouldSend(): boolean {
    const settings = this.getSettings();

    if (
      settings.enabled &&
      settings.options.accessToken &&
      settings.options.userToken
    ) {
      return true;
    }

    return false;
  }

  private async getImagePayload(
    imageUrl: string
  ): Promise<Partial<PushoverImagePayload>> {
    try {
      const response = await notificationHttp.get(imageUrl, {
        responseType: 'arraybuffer',
      });
      const base64 = Buffer.from(response.data, 'binary').toString('base64');
      const contentType = (
        response.headers['Content-Type'] || response.headers['content-type']
      )?.toString();

      return {
        attachment_base64: base64,
        attachment_type: contentType,
      };
    } catch (e) {
      logger.error('Error getting image payload', {
        label: 'Notifications',
        errorMessage: e.message,
        response: e.response?.data,
      });
      return {};
    }
  }

  private async getNotificationPayload(
    type: Notification,
    payload: NotificationPayload,
    locale?: AvailableLocale
  ): Promise<Partial<PushoverPayload>> {
    const intl = getIntl(locale);
    const settings = getSettings();
    const { applicationUrl, applicationTitle } = settings.main;
    const { embedPoster } = settings.notifications.agents.pushover;

    const event = eventText(payload, intl);
    const title = event ?? payload.subject;
    let message = event ? `<b>${escapeHtml(payload.subject)}</b>` : '';
    // Raised to high below for problems, when that's the setting.
    let priority = 0;

    const summary = payload.message
      ? `<small>${message ? '\n' : ''}${escapeHtml(payload.message)}</small>`
      : '';
    message += summary;

    if (payload.request) {
      message += `<small>\n\n<b>${intl.formatMessage(globalMessages.requestedBy)}:</b> ${escapeHtml(payload.request.requestedBy.displayName)}</small>`;

      let status = '';
      switch (type) {
        case Notification.MEDIA_AUTO_REQUESTED:
          status =
            payload.media?.status === MediaStatus.PENDING
              ? intl.formatMessage(globalMessages.pendingApproval)
              : intl.formatMessage(globalMessages.processing);
          break;
        case Notification.MEDIA_PENDING:
          status = intl.formatMessage(globalMessages.pendingApproval);
          break;
        case Notification.MEDIA_APPROVED:
        case Notification.MEDIA_AUTO_APPROVED:
          status = intl.formatMessage(globalMessages.processing);
          break;
        case Notification.MEDIA_AVAILABLE:
          status = intl.formatMessage(globalMessages.available);
          break;
        case Notification.MEDIA_DECLINED:
          status = intl.formatMessage(globalMessages.declined);
          priority = 1;
          break;
        case Notification.MEDIA_FAILED:
        case Notification.REQUEST_FAILED:
          status = intl.formatMessage(globalMessages.failed);
          priority = 1;
          break;
      }

      if (status) {
        message += `<small>\n<b>${intl.formatMessage(globalMessages.requestStatus)}:</b> ${status}</small>`;
      }

      const declineReason = declineReasonOf(type, payload);
      if (declineReason) {
        message += `<small>\n<b>${intl.formatMessage(globalMessages.declineReason)}:</b> ${escapeHtml(declineReason)}</small>`;
      }
    } else if (payload.comment) {
      message += `<small>\n\n<b>${intl.formatMessage(globalMessages.commentFrom, { userName: escapeHtml(payload.comment.user.displayName) })}:</b> ${escapeHtml(payload.comment.message)}</small>`;
    } else if (payload.issue) {
      message += `<small>\n\n<b>${intl.formatMessage(globalMessages.reportedBy)}:</b> ${escapeHtml(payload.issue.createdBy.displayName)}</small>`;
      message += `<small>\n<b>${intl.formatMessage(globalMessages.issueType)}:</b> ${IssueTypeName[payload.issue.issueType]}</small>`;
      message += `<small>\n<b>${intl.formatMessage(globalMessages.issueStatus)}:</b> ${
        payload.issue.status === IssueStatus.OPEN
          ? intl.formatMessage(globalMessages.open)
          : intl.formatMessage(globalMessages.resolved)
      }</small>`;

      if (type === Notification.ISSUE_CREATED) {
        priority = 1;
      }
    }

    for (const extra of payload.extra ?? []) {
      message += `<small>\n<b>${extra.name}:</b> ${extra.value}</small>`;
    }

    // Over the limit, drop the summary to keep the decline reason.
    if (
      declineReasonOf(type, payload) &&
      message.length > MESSAGE_LIMIT &&
      summary
    ) {
      message = message.replace(summary, '');
    }

    const url = applicationUrl
      ? payload.actionUrl
        ? `${applicationUrl}${payload.actionUrl}`
        : payload.issue
          ? `${applicationUrl}/issues/${payload.issue.id}`
          : payload.media
            ? `${applicationUrl}${mediaPagePath(payload.media, payload.request)}`
            : undefined
      : undefined;
    const url_title = url
      ? payload.actionUrl && payload.actionUrlTitle
        ? `${payload.actionUrlTitle} in ${applicationTitle}`
        : intl.formatMessage(
            payload.issue ? globalMessages.viewIssue : globalMessages.viewMedia,
            { applicationTitle }
          )
      : undefined;

    let attachment_base64;
    let attachment_type;
    if (embedPoster && payload.image) {
      const imagePayload = await this.getImagePayload(payload.image);
      if (imagePayload.attachment_base64 && imagePayload.attachment_type) {
        attachment_base64 = imagePayload.attachment_base64;
        attachment_type = imagePayload.attachment_type;
      }
    }

    const chosen = this.getSettings().options.priority ?? 'problems';
    return {
      title,
      message,
      url,
      url_title,
      priority: chosen === 'problems' ? priority : PRIORITY_VALUES[chosen],
      html: 1,
      attachment_base64,
      attachment_type,
    };
  }

  public async send(
    type: Notification,
    payload: NotificationPayload
  ): Promise<boolean> {
    // One recipient's failure must not keep the others from hearing.
    let sent = true;
    const settings = this.getSettings();
    const endpoint = 'https://api.pushover.net/1/messages.json';

    // Send system notification
    if (
      payload.notifySystem &&
      hasNotificationType(type, settings.types ?? 0) &&
      settings.enabled &&
      settings.options.accessToken &&
      settings.options.userToken
    ) {
      logger.debug('Sending Pushover notification', {
        label: 'Notifications',
        type: Notification[type],
        subject: payload.subject,
      });

      try {
        const notificationPayload = await this.getNotificationPayload(
          type,
          payload
        );

        await notificationHttp.post(endpoint, {
          ...notificationPayload,
          token: settings.options.accessToken,
          user: settings.options.userToken,
          sound: settings.options.sound,
        } as PushoverPayload);
      } catch (e) {
        logger.error('Error sending Pushover notification', {
          label: 'Notifications',
          type: Notification[type],
          subject: payload.subject,
          errorMessage: e.message,
          response: e.response?.data,
        });

        sent = false;
      }
    }

    // holdUser: the user's copy goes out later in a digest.
    if (payload.notifyUser && !payload.holdUser) {
      if (
        payload.notifyUser.settings?.hasNotificationType(
          NotificationAgentKey.PUSHOVER,
          type
        ) &&
        payload.notifyUser.settings.pushoverApplicationToken &&
        payload.notifyUser.settings.pushoverUserKey &&
        (payload.notifyUser.settings.pushoverApplicationToken !==
          settings.options.accessToken ||
          payload.notifyUser.settings.pushoverUserKey !==
            settings.options.userToken)
      ) {
        logger.debug('Sending Pushover notification', {
          label: 'Notifications',
          recipient: payload.notifyUser.displayName,
          type: Notification[type],
          subject: payload.subject,
        });

        try {
          const notificationPayload = await this.getNotificationPayload(
            type,
            payload,
            payload.notifyUser.settings?.locale as AvailableLocale
          );

          await notificationHttp.post(endpoint, {
            ...notificationPayload,
            token: payload.notifyUser.settings.pushoverApplicationToken,
            user: payload.notifyUser.settings.pushoverUserKey,
            sound: payload.notifyUser.settings.pushoverSound,
          } as PushoverPayload);
        } catch (e) {
          logger.error('Error sending Pushover notification', {
            label: 'Notifications',
            recipient: payload.notifyUser.displayName,
            type: Notification[type],
            subject: payload.subject,
            errorMessage: e.message,
            response: e.response?.data,
          });

          sent = false;
        }
      }
    }

    if (payload.notifyAdmin) {
      const userRepository = getRepository(User);
      const users = await userRepository.find();

      await Promise.all(
        users
          .filter(
            (user) =>
              user.settings?.hasNotificationType(
                NotificationAgentKey.PUSHOVER,
                type
              ) && shouldSendAdminNotification(type, user, payload)
          )
          .map(async (user) => {
            if (
              user.settings?.pushoverApplicationToken &&
              user.settings?.pushoverUserKey &&
              (user.settings.pushoverApplicationToken !==
                settings.options.accessToken ||
                user.settings.pushoverUserKey !== settings.options.userToken)
            ) {
              logger.debug('Sending Pushover notification', {
                label: 'Notifications',
                recipient: user.displayName,
                type: Notification[type],
                subject: payload.subject,
              });

              try {
                const notificationPayload = await this.getNotificationPayload(
                  type,
                  payload,
                  user.settings?.locale as AvailableLocale
                );

                await notificationHttp.post(endpoint, {
                  ...notificationPayload,
                  token: user.settings.pushoverApplicationToken,
                  user: user.settings.pushoverUserKey,
                  sound: user.settings.pushoverSound,
                } as PushoverPayload);
              } catch (e) {
                logger.error('Error sending Pushover notification', {
                  label: 'Notifications',
                  recipient: user.displayName,
                  type: Notification[type],
                  subject: payload.subject,
                  errorMessage: e.message,
                  response: e.response?.data,
                });

                sent = false;
              }
            }
          })
      );
    }

    return sent;
  }
}

export default PushoverAgent;
