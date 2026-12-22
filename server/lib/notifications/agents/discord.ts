import {
  DISCORD_SNOWFLAKE_REGEX,
  EmbedColors,
} from '@server/constants/discord';
import { IssueStatus, IssueTypeName } from '@server/constants/issue';
import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import { getIntl } from '@server/i18n';
import globalMessages from '@server/i18n/globalMessages';
import {
  declineReasonOf,
  escapeMarkdown,
  fitText,
} from '@server/lib/notifications/declineReason';
import { eventText } from '@server/lib/notifications/eventTitles';
import notificationHttp from '@server/lib/notifications/http';
import { mediaPagePath } from '@server/lib/notifications/mediaPage';
import type { NotificationAgentDiscord } from '@server/lib/settings';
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

/** Discord refuses the whole message when an embed is over any of these. */
const EMBED_LIMITS = {
  title: 256,
  description: 4096,
  fieldName: 256,
  fieldValue: 1024,
  total: 6000,
};

const isValidSnowflake = (id: string): boolean =>
  DISCORD_SNOWFLAKE_REGEX.test(id);

interface DiscordImageEmbed {
  url?: string;
  proxy_url?: string;
  height?: number;
  width?: number;
}

interface Field {
  name: string;
  value: string;
  inline?: boolean;
}
export interface DiscordRichEmbed {
  title?: string;
  type?: 'rich';
  description?: string;
  url?: string;
  timestamp?: string;
  color?: number;
  footer?: {
    text: string;
    icon_url?: string;
    proxy_icon_url?: string;
  };
  image?: DiscordImageEmbed;
  thumbnail?: DiscordImageEmbed;
  provider?: {
    name?: string;
    url?: string;
  };
  author?: {
    name?: string;
    url?: string;
    icon_url?: string;
    proxy_icon_url?: string;
  };
  fields?: Field[];
}

interface DiscordWebhookPayload {
  embeds: DiscordRichEmbed[];
  username?: string;
  avatar_url?: string;
  tts: boolean;
  content?: string;
  allowed_mentions?: {
    parse?: ('users' | 'roles' | 'everyone')[];
    roles?: string[];
    users?: string[];
  };
}

class DiscordAgent
  extends BaseAgent<NotificationAgentDiscord>
  implements NotificationAgent
{
  protected getSettings(): NotificationAgentDiscord {
    if (this.settings) {
      return this.settings;
    }

    const settings = getSettings();

    return settings.notifications.agents.discord;
  }

  /**
   * The message's embed. The Discord bot builds its messages with this too,
   * with its own poster setting.
   */
  public buildEmbed(
    type: Notification,
    payload: NotificationPayload,
    locale?: AvailableLocale,
    embedPoster = getSettings().notifications.agents.discord.embedPoster
  ): DiscordRichEmbed {
    const intl = getIntl(locale);
    const settings = getSettings();
    const { applicationUrl } = settings.main;

    const appUrl =
      applicationUrl || `http://localhost:${process.env.port || 5055}`;
    let color = EmbedColors.DARK_PURPLE;
    const fields: Field[] = [];

    if (payload.request) {
      fields.push({
        name: intl.formatMessage(globalMessages.requestedBy),
        value: escapeMarkdown(payload.request.requestedBy.displayName),
        inline: true,
      });

      let status = '';
      switch (type) {
        case Notification.MEDIA_PENDING:
          color = EmbedColors.ORANGE;
          status = `[${intl.formatMessage(globalMessages.pendingApproval)}](${appUrl}/requests)`;
          break;
        case Notification.MEDIA_APPROVED:
        case Notification.MEDIA_AUTO_APPROVED:
          color = EmbedColors.PURPLE;
          status = intl.formatMessage(globalMessages.processing);
          break;
        case Notification.MEDIA_AVAILABLE:
          color = EmbedColors.GREEN;
          status = intl.formatMessage(globalMessages.available);
          break;
        case Notification.MEDIA_DECLINED:
          color = EmbedColors.RED;
          status = intl.formatMessage(globalMessages.declined);
          break;
        case Notification.MEDIA_FAILED:
        case Notification.REQUEST_FAILED:
          color = EmbedColors.RED;
          status = intl.formatMessage(globalMessages.failed);
          break;
      }

      if (status) {
        fields.push({
          name: intl.formatMessage(globalMessages.requestStatus),
          value: status,
          inline: true,
        });
      }

      const declineReason = declineReasonOf(type, payload);
      if (declineReason) {
        fields.push({
          name: intl.formatMessage(globalMessages.declineReason),
          value: escapeMarkdown(declineReason),
          inline: false,
        });
      }
    } else if (payload.comment) {
      fields.push({
        name: fitText(
          intl.formatMessage(globalMessages.commentFrom, {
            userName: payload.comment.user.displayName,
          }),
          EMBED_LIMITS.fieldName
        ),
        value: fitText(
          payload.comment.message,
          EMBED_LIMITS.fieldValue,
          escapeMarkdown
        ),
        inline: false,
      });
    } else if (payload.issue) {
      fields.push(
        {
          name: intl.formatMessage(globalMessages.reportedBy),
          value: escapeMarkdown(payload.issue.createdBy.displayName),
          inline: true,
        },
        {
          name: intl.formatMessage(globalMessages.issueType),
          value: IssueTypeName[payload.issue.issueType],
          inline: true,
        },
        {
          name: intl.formatMessage(globalMessages.issueStatus),
          value:
            payload.issue.status === IssueStatus.OPEN
              ? intl.formatMessage(globalMessages.open)
              : intl.formatMessage(globalMessages.resolved),
          inline: true,
        }
      );

      switch (type) {
        case Notification.ISSUE_CREATED:
        case Notification.ISSUE_REOPENED:
          color = EmbedColors.RED;
          break;
        case Notification.ISSUE_COMMENT:
          color = EmbedColors.ORANGE;
          break;
        case Notification.ISSUE_RESOLVED:
          color = EmbedColors.GREEN;
          break;
      }
    }

    for (const extra of payload.extra ?? []) {
      fields.push({
        name: extra.name,
        value: fitText(extra.value, EMBED_LIMITS.fieldValue),
        inline: true,
      });
    }

    if (type === Notification.BACKFILL) {
      color = EmbedColors.ORANGE;
    }
    if (type === Notification.HEALTH) {
      color = EmbedColors.RED;
    }
    if (type === Notification.WRONG_MATCH) {
      color = EmbedColors.ORANGE;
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

    const event = eventText(payload, intl);

    const title = fitText(
      event ? `${event}: ${payload.subject}` : payload.subject,
      EMBED_LIMITS.title
    );
    // Discord also refuses a field with nothing in it.
    const filled = fields.filter((field) => field.value.trim());
    const used = filled.reduce(
      (length, field) => length + field.name.length + field.value.length,
      title.length
    );

    return {
      title,
      url,
      description: payload.message
        ? fitText(
            payload.message,
            Math.min(EMBED_LIMITS.description, EMBED_LIMITS.total - used),
            escapeMarkdown
          )
        : undefined,
      color,
      timestamp: new Date().toISOString(),
      fields: filled,
      thumbnail:
        embedPoster && payload.image
          ? {
              url: payload.image,
            }
          : undefined,
    };
  }

  public shouldSend(): boolean {
    const settings = this.getSettings();

    if (settings.enabled && settings.options.webhookUrl) {
      return true;
    }

    return false;
  }

  public async send(
    type: Notification,
    payload: NotificationPayload
  ): Promise<boolean> {
    const settings = this.getSettings();

    if (
      !payload.notifySystem ||
      !hasNotificationType(type, settings.types ?? 0)
    ) {
      return true;
    }

    logger.debug('Sending Discord notification', {
      label: 'Notifications',
      type: Notification[type],
      subject: payload.subject,
    });

    const userMentions: string[] = [];

    try {
      if (settings.options.enableMentions) {
        if (payload.notifyUser) {
          if (
            payload.notifyUser.settings?.hasNotificationType(
              NotificationAgentKey.DISCORD,
              type
            ) &&
            payload.notifyUser.settings.discordIds?.length
          ) {
            const validIds = payload.notifyUser.settings.discordIds.filter(
              (id) => isValidSnowflake(id)
            );
            userMentions.push(...validIds.map((id) => `<@${id}>`));
          }
        }

        if (payload.notifyAdmin) {
          const userRepository = getRepository(User);
          const users = await userRepository.find();

          userMentions.push(
            ...users
              .filter(
                (user) =>
                  user.settings?.hasNotificationType(
                    NotificationAgentKey.DISCORD,
                    type
                  ) &&
                  user.settings.discordIds?.length &&
                  shouldSendAdminNotification(type, user, payload)
              )
              .flatMap((user) =>
                user
                  .settings!.discordIds.filter((id) => isValidSnowflake(id))
                  .map((id) => `<@${id}>`)
              )
          );
        }
      }

      const allowedUserIds = userMentions.map((mention) =>
        mention.replace(/[<@>]/g, '')
      );

      const allowedRoleIds: string[] = [];

      if (
        settings.options.webhookRoleId &&
        isValidSnowflake(settings.options.webhookRoleId)
      ) {
        userMentions.push(`<@&${settings.options.webhookRoleId}>`);
        allowedRoleIds.push(settings.options.webhookRoleId);
      }

      // Webhooks post to a channel, so pick the notified user's locale or the
      // agent default.
      const locale = settings.options.useUserLocale
        ? (payload.notifyUser?.settings?.locale as AvailableLocale)
        : (settings.options.locale as AvailableLocale);

      const webhookUrl = new URL(settings.options.webhookUrl);
      if (settings.options.webhookThreadId) {
        webhookUrl.searchParams.set(
          'thread_id',
          settings.options.webhookThreadId
        );
      }

      await notificationHttp.post(webhookUrl.toString(), {
        username: settings.options.botUsername
          ? settings.options.botUsername
          : getSettings().main.applicationTitle,
        avatar_url: settings.options.botAvatarUrl,
        embeds: [this.buildEmbed(type, payload, locale)],
        content: userMentions.join(' '),
        allowed_mentions: {
          users: allowedUserIds,
          roles: allowedRoleIds,
        },
      } as DiscordWebhookPayload);

      return true;
    } catch (e) {
      logger.error('Error sending Discord notification', {
        label: 'Notifications',
        type: Notification[type],
        subject: payload.subject,
        errorMessage: e.message,
        response: e?.response?.data,
      });

      return false;
    }
  }
}

export default DiscordAgent;
