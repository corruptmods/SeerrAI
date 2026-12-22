import { IssueStatus, IssueTypeName } from '@server/constants/issue';
import { MediaStatus } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import { getIntl } from '@server/i18n';
import globalMessages from '@server/i18n/globalMessages';
import {
  declineReasonOf,
  fitText,
} from '@server/lib/notifications/declineReason';
import { eventText } from '@server/lib/notifications/eventTitles';
import notificationHttp from '@server/lib/notifications/http';
import { mediaPagePath } from '@server/lib/notifications/mediaPage';
import requestActionMessages from '@server/lib/notifications/requestActionMessages';
import { callbackDataFor } from '@server/lib/notifications/telegramButtons';
import { REQUEST_ACTIONS } from '@server/lib/requestStatusChange';
import type { NotificationAgentTelegram } from '@server/lib/settings';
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

interface InlineKeyboard {
  inline_keyboard: { text: string; callback_data: string }[][];
}

interface TelegramMessagePayload {
  text: string;
  parse_mode: string;
  chat_id: string;
  message_thread_id: string;
  disable_notification: boolean;
  reply_markup?: InlineKeyboard;
}

interface TelegramPhotoPayload {
  photo: string;
  caption: string;
  parse_mode: string;
  chat_id: string;
  message_thread_id: string;
  disable_notification: boolean;
  reply_markup?: InlineKeyboard;
}

/** Telegram's photo caption length limit. */
const CAPTION_LIMIT = 1024;
/** Telegram's message length limit, counted without the escapes. */
const TEXT_LIMIT = 4096;
/** What each longer text is cut to when a message is over the limit. */
const CUT_TEXT_LIMIT = 1000;

class TelegramAgent
  extends BaseAgent<NotificationAgentTelegram>
  implements NotificationAgent
{
  private baseUrl = 'https://api.telegram.org/';

  protected getSettings(): NotificationAgentTelegram {
    if (this.settings) {
      return this.settings;
    }

    const settings = getSettings();

    return settings.notifications.agents.telegram;
  }

  public shouldSend(): boolean {
    const settings = this.getSettings();

    if (settings.enabled && settings.options.botAPI) {
      return true;
    }

    return false;
  }

  /**
   * Escapes for MarkdownV2, which rejects the whole message over any bare
   * special character. Backslash is in the same pass, so nothing is
   * double-escaped.
   */
  private escapeText(text: string | undefined): string {
    return text
      ? text.replace(/[_*[\]()~`>#+=|{}.!\\-]/g, (x) => '\\' + x)
      : '';
  }

  /** Link URLs only need `)` and backslash escaped. */
  private escapeUrl(url: string): string {
    return url.replace(/[)\\]/g, (x) => '\\' + x);
  }

  /**
   * Approve and Decline under a request waiting for approval, for the admin
   * and channel copies. Presses are read by lib/notifications/telegramButtons,
   * which checks who pressed.
   */
  private approvalKeyboard(
    type: Notification,
    payload: NotificationPayload,
    locale?: AvailableLocale
  ): InlineKeyboard | undefined {
    const requestId = payload.request?.id;
    if (
      type !== Notification.MEDIA_PENDING ||
      !this.getSettings().options.approvalButtons ||
      !requestId ||
      payload.digest
    ) {
      return undefined;
    }

    const intl = getIntl(locale);
    return {
      inline_keyboard: [
        REQUEST_ACTIONS.map((action) => ({
          text: intl.formatMessage(requestActionMessages[action]),
          callback_data: callbackDataFor(action, requestId),
        })),
      ],
    };
  }

  private getNotificationPayload(
    type: Notification,
    payload: NotificationPayload,
    locale?: AvailableLocale,
    longest = Infinity
  ): Partial<TelegramMessagePayload | TelegramPhotoPayload> {
    const intl = getIntl(locale);
    const settings = getSettings();
    const { applicationUrl, applicationTitle } = settings.main;
    const { embedPoster } = settings.notifications.agents.telegram;

    const event = eventText(payload, intl);

    /* eslint-disable no-useless-escape */
    let message = `\*${this.escapeText(
      event ? `${event} - ${payload.subject}` : payload.subject
    )}\*`;
    if (payload.message) {
      message += `\n${this.escapeText(fitText(payload.message, longest))}`;
    }

    if (payload.request) {
      message += `\n\n\*${this.escapeText(
        intl.formatMessage(globalMessages.requestedBy)
      )}:\* ${this.escapeText(payload.request?.requestedBy.displayName)}`;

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
          break;
        case Notification.MEDIA_FAILED:
        case Notification.REQUEST_FAILED:
          status = intl.formatMessage(globalMessages.failed);
          break;
      }

      if (status) {
        message += `\n\*${this.escapeText(
          intl.formatMessage(globalMessages.requestStatus)
        )}:\* ${this.escapeText(status)}`;
      }

      const declineReason = declineReasonOf(type, payload);
      if (declineReason) {
        message += `\n\*${this.escapeText(
          intl.formatMessage(globalMessages.declineReason)
        )}:\* ${this.escapeText(declineReason)}`;
      }
    } else if (payload.comment) {
      message += `\n\n\*${this.escapeText(
        intl.formatMessage(globalMessages.commentFrom, {
          userName: payload.comment.user.displayName,
        })
      )}:\* ${this.escapeText(fitText(payload.comment.message, longest))}`;
    } else if (payload.issue) {
      message += `\n\n\*${this.escapeText(
        intl.formatMessage(globalMessages.reportedBy)
      )}:\* ${this.escapeText(payload.issue.createdBy.displayName)}`;
      message += `\n\*${this.escapeText(
        intl.formatMessage(globalMessages.issueType)
      )}:\* ${this.escapeText(IssueTypeName[payload.issue.issueType])}`;
      message += `\n\*${this.escapeText(
        intl.formatMessage(globalMessages.issueStatus)
      )}:\* ${this.escapeText(
        payload.issue.status === IssueStatus.OPEN
          ? intl.formatMessage(globalMessages.open)
          : intl.formatMessage(globalMessages.resolved)
      )}`;
    }

    for (const extra of payload.extra ?? []) {
      message += `\n\*${this.escapeText(extra.name)}:\* ${this.escapeText(
        fitText(extra.value, longest)
      )}`;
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

    if (url) {
      message += `\n\n\[${this.escapeText(
        payload.actionUrl && payload.actionUrlTitle
          ? `${payload.actionUrlTitle} in ${applicationTitle}`
          : intl.formatMessage(
              payload.issue
                ? globalMessages.viewIssue
                : globalMessages.viewMedia,
              { applicationTitle }
            )
      )}\]\(${this.escapeUrl(url)}\)`;
    }
    /* eslint-enable */

    if (
      longest === Infinity &&
      message.replace(/\\(.)/g, '$1').length > TEXT_LIMIT
    ) {
      return this.getNotificationPayload(type, payload, locale, CUT_TEXT_LIMIT);
    }

    // Captions allow 1,024 characters, text 4,096. The escaped length is never
    // below Telegram's count, so a possibly too-long caption goes as text.
    return embedPoster && payload.image && message.length <= CAPTION_LIMIT
      ? {
          photo: payload.image,
          caption: message,
          parse_mode: 'MarkdownV2',
        }
      : {
          text: message,
          parse_mode: 'MarkdownV2',
        };
  }

  /** Sends to one chat. */
  private async post(
    type: Notification,
    payload: NotificationPayload,
    locale: AvailableLocale | undefined,
    chat: Partial<TelegramMessagePayload>
  ): Promise<void> {
    const post = (
      built: Partial<TelegramMessagePayload | TelegramPhotoPayload>
    ) =>
      notificationHttp.post(
        `${this.baseUrl}bot${this.getSettings().options.botAPI}/${
          'photo' in built ? 'sendPhoto' : 'sendMessage'
        }`,
        { ...built, ...chat }
      );

    const built = this.getNotificationPayload(type, payload, locale);
    try {
      await post(built);
    } catch (e) {
      // Telegram refuses the message when it can't fetch the poster.
      if (!('photo' in built) || e?.response?.status !== 400) {
        throw e;
      }
      await post(
        this.getNotificationPayload(
          type,
          { ...payload, image: undefined },
          locale
        )
      );
    }
  }

  public async send(
    type: Notification,
    payload: NotificationPayload
  ): Promise<boolean> {
    // One recipient's failure must not keep the others from hearing.
    let sent = true;
    const settings = this.getSettings();

    // Send system notification
    if (
      payload.notifySystem &&
      hasNotificationType(type, settings.types ?? 0) &&
      settings.options.chatId
    ) {
      logger.debug('Sending Telegram notification', {
        label: 'Notifications',
        type: Notification[type],
        subject: payload.subject,
      });

      try {
        await this.post(type, payload, undefined, {
          chat_id: settings.options.chatId,
          message_thread_id: settings.options.messageThreadId,
          disable_notification: !!settings.options.sendSilently,
          reply_markup: this.approvalKeyboard(type, payload),
        });
      } catch (e) {
        logger.error('Error sending Telegram notification', {
          label: 'Notifications',
          type: Notification[type],
          subject: payload.subject,
          errorMessage: e.message,
          response: e?.response?.data,
        });

        sent = false;
      }
    }

    // holdUser: the user's copy goes out later in a digest.
    if (payload.notifyUser && !payload.holdUser) {
      if (
        payload.notifyUser.settings?.hasNotificationType(
          NotificationAgentKey.TELEGRAM,
          type
        ) &&
        payload.notifyUser.settings?.telegramChatId &&
        payload.notifyUser.settings.telegramChatId !== settings.options.chatId
      ) {
        logger.debug('Sending Telegram notification', {
          label: 'Notifications',
          recipient: payload.notifyUser.displayName,
          type: Notification[type],
          subject: payload.subject,
        });

        try {
          await this.post(
            type,
            payload,
            payload.notifyUser.settings?.locale as AvailableLocale,
            {
              chat_id: payload.notifyUser.settings.telegramChatId,
              message_thread_id:
                payload.notifyUser.settings.telegramMessageThreadId,
              disable_notification:
                !!payload.notifyUser.settings.telegramSendSilently,
            }
          );
        } catch (e) {
          logger.error('Error sending Telegram notification', {
            label: 'Notifications',
            recipient: payload.notifyUser.displayName,
            type: Notification[type],
            subject: payload.subject,
            errorMessage: e.message,
            response: e?.response?.data,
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
                NotificationAgentKey.TELEGRAM,
                type
              ) && shouldSendAdminNotification(type, user, payload)
          )
          .map(async (user) => {
            if (
              user.settings?.telegramChatId &&
              user.settings.telegramChatId !== settings.options.chatId
            ) {
              logger.debug('Sending Telegram notification', {
                label: 'Notifications',
                recipient: user.displayName,
                type: Notification[type],
                subject: payload.subject,
              });

              try {
                await this.post(
                  type,
                  payload,
                  user.settings?.locale as AvailableLocale,
                  {
                    chat_id: user.settings.telegramChatId,
                    message_thread_id: user.settings.telegramMessageThreadId,
                    disable_notification: !!user.settings?.telegramSendSilently,
                    reply_markup: this.approvalKeyboard(
                      type,
                      payload,
                      user.settings?.locale as AvailableLocale
                    ),
                  }
                );
              } catch (e) {
                logger.error('Error sending Telegram notification', {
                  label: 'Notifications',
                  recipient: user.displayName,
                  type: Notification[type],
                  subject: payload.subject,
                  errorMessage: e.message,
                  response: e?.response?.data,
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

export default TelegramAgent;
