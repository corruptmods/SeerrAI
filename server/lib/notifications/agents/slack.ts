import { IssueStatus, IssueTypeName } from '@server/constants/issue';
import { getIntl } from '@server/i18n';
import globalMessages from '@server/i18n/globalMessages';
import {
  declineReasonOf,
  escapeSlack,
  fitText,
} from '@server/lib/notifications/declineReason';
import { eventText } from '@server/lib/notifications/eventTitles';
import notificationHttp from '@server/lib/notifications/http';
import { mediaPagePath } from '@server/lib/notifications/mediaPage';
import type { NotificationAgentSlack } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { Notification, hasNotificationType } from '..';
import type { NotificationAgent, NotificationPayload } from './agent';
import { BaseAgent } from './agent';

/** Slack refuses the whole message when a block's text is over its limit. */
const HEADER_LIMIT = 150;
const SECTION_LIMIT = 3000;
const FIELD_LIMIT = 2000;
const BUTTON_LIMIT = 75;

interface EmbedField {
  type: 'plain_text' | 'mrkdwn';
  text: string;
  /** No auto links or mentions. */
  verbatim?: boolean;
}

interface TextItem {
  type: 'plain_text' | 'mrkdwn';
  text: string;
  emoji?: boolean;
  verbatim?: boolean;
}

interface Element {
  type: 'button';
  text?: TextItem;
  action_id: string;
  url?: string;
  value?: string;
  style?: 'primary' | 'danger';
}

interface EmbedBlock {
  type: 'header' | 'actions' | 'section' | 'context';
  block_id?: 'section789';
  text?: TextItem;
  fields?: EmbedField[];
  accessory?: {
    type: 'image';
    image_url: string;
    alt_text: string;
  };
  elements?: (Element | TextItem)[];
}

interface SlackBlockEmbed {
  text: string;
  blocks: EmbedBlock[];
}

class SlackAgent
  extends BaseAgent<NotificationAgentSlack>
  implements NotificationAgent
{
  protected getSettings(): NotificationAgentSlack {
    if (this.settings) {
      return this.settings;
    }

    const settings = getSettings();

    return settings.notifications.agents.slack;
  }

  public buildEmbed(
    type: Notification,
    payload: NotificationPayload
  ): SlackBlockEmbed {
    const settings = this.getSettings();
    const intl = getIntl(settings.options.locale);
    const { applicationUrl, applicationTitle } = getSettings().main;
    const embedPoster = settings.embedPoster;
    const event = eventText(payload, intl);

    const fields: EmbedField[] = [];

    if (payload.request) {
      fields.push({
        type: 'mrkdwn',
        text: `*${intl.formatMessage(globalMessages.requestedBy)}*\n${escapeSlack(payload.request.requestedBy.displayName)}`,
        verbatim: true,
      });

      let status = '';
      switch (type) {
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
        fields.push({
          type: 'mrkdwn',
          text: `*${intl.formatMessage(globalMessages.requestStatus)}*\n${status}`,
        });
      }
    } else if (payload.comment) {
      const heading = `*${intl.formatMessage(globalMessages.commentFrom, { userName: escapeSlack(payload.comment.user.displayName) })}*\n`;
      fields.push({
        type: 'mrkdwn',
        text: `${heading}${fitText(payload.comment.message, FIELD_LIMIT - heading.length, escapeSlack)}`,
        verbatim: true,
      });
    } else if (payload.issue) {
      fields.push(
        {
          type: 'mrkdwn',
          text: `*${intl.formatMessage(globalMessages.reportedBy)}*\n${escapeSlack(payload.issue.createdBy.displayName)}`,
          verbatim: true,
        },
        {
          type: 'mrkdwn',
          text: `*${intl.formatMessage(globalMessages.issueType)}*\n${IssueTypeName[payload.issue.issueType]}`,
        },
        {
          type: 'mrkdwn',
          text: `*${intl.formatMessage(globalMessages.issueStatus)}*\n${
            payload.issue.status === IssueStatus.OPEN
              ? intl.formatMessage(globalMessages.open)
              : intl.formatMessage(globalMessages.resolved)
          }`,
        }
      );
    }

    for (const extra of payload.extra ?? []) {
      fields.push({
        type: 'mrkdwn',
        text: fitText(`*${extra.name}*\n${extra.value}`, FIELD_LIMIT),
      });
    }

    const blocks: EmbedBlock[] = [];

    if (event) {
      blocks.push({
        type: 'context',
        elements: [
          {
            type: 'mrkdwn',
            text: `*${event}*`,
          },
        ],
      });
    }

    blocks.push({
      type: 'header',
      text: {
        type: 'plain_text',
        text: fitText(payload.subject, HEADER_LIMIT),
      },
    });

    if (payload.message) {
      blocks.push({
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: fitText(payload.message, SECTION_LIMIT, escapeSlack),
          verbatim: true,
        },
        accessory:
          embedPoster && payload.image
            ? {
                type: 'image',
                image_url: payload.image,
                alt_text: payload.subject,
              }
            : undefined,
      });
    }

    if (fields.length > 0) {
      blocks.push({
        type: 'section',
        fields,
      });
    }

    // Plain text, so the reason can't format or link.
    const declineReason = declineReasonOf(type, payload);
    if (declineReason) {
      blocks.push({
        type: 'section',
        text: {
          type: 'plain_text',
          text: `${intl.formatMessage(globalMessages.declineReason)}\n${declineReason}`,
          emoji: false,
        },
      });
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
      blocks.push({
        type: 'actions',
        elements: [
          {
            action_id: 'open-in-seerr',
            type: 'button',
            url,
            text: {
              type: 'plain_text',
              text: fitText(
                payload.actionUrl && payload.actionUrlTitle
                  ? `${payload.actionUrlTitle} in ${applicationTitle}`
                  : intl.formatMessage(
                      payload.issue
                        ? globalMessages.viewIssue
                        : globalMessages.viewMedia,
                      { applicationTitle }
                    ),
                BUTTON_LIMIT
              ),
            },
          },
        ],
      });
    }

    return {
      text: event ?? payload.subject,
      blocks,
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

    logger.debug('Sending Slack notification', {
      label: 'Notifications',
      type: Notification[type],
      subject: payload.subject,
    });
    try {
      const embed = this.buildEmbed(type, payload);
      try {
        await notificationHttp.post(settings.options.webhookUrl, embed);
      } catch (e) {
        // Slack refuses the message when it can't fetch the poster.
        if (
          e?.response?.status !== 400 ||
          !embed.blocks.some((block) => block.accessory)
        ) {
          throw e;
        }
        await notificationHttp.post(
          settings.options.webhookUrl,
          this.buildEmbed(type, { ...payload, image: undefined })
        );
      }

      return true;
    } catch (e) {
      logger.error('Error sending Slack notification', {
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

export default SlackAgent;
