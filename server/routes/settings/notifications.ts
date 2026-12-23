import type { User } from '@server/entity/User';
import { defineMessages, getIntl } from '@server/i18n';
import { hasNotificationType, Notification } from '@server/lib/notifications';
import type { NotificationAgent } from '@server/lib/notifications/agents/agent';
import DiscordAgent from '@server/lib/notifications/agents/discord';
import EmailAgent from '@server/lib/notifications/agents/email';
import GotifyAgent from '@server/lib/notifications/agents/gotify';
import NtfyAgent from '@server/lib/notifications/agents/ntfy';
import PushbulletAgent from '@server/lib/notifications/agents/pushbullet';
import PushoverAgent from '@server/lib/notifications/agents/pushover';
import SlackAgent from '@server/lib/notifications/agents/slack';
import TelegramAgent from '@server/lib/notifications/agents/telegram';
import WebhookAgent from '@server/lib/notifications/agents/webhook';
import WebPushAgent from '@server/lib/notifications/agents/webpush';
import telegramButtons from '@server/lib/notifications/telegramButtons';
import { getSettings } from '@server/lib/settings';
import discordBotRoutes from '@server/routes/settings/discordBot';
import type { AvailableLocale } from '@server/types/languages';
import { Router } from 'express';

const notificationRoutes = Router();

const messages = defineMessages('notifications.test', {
  subject: 'Test Notification',
  message: 'Check check, 1, 2, 3. Are we coming in clear?',
});

const sendTestNotification = async (agent: NotificationAgent, user: User) => {
  const intl = getIntl(user.settings?.locale as AvailableLocale);

  return await agent.send(Notification.TEST_NOTIFICATION, {
    notifySystem: true,
    notifyAdmin: false,
    notifyUser: user,
    subject: intl.formatMessage(messages.subject),
    message: intl.formatMessage(messages.message),
  });
};

// Seerr AI's own Discord bot, with its setup steps.
notificationRoutes.use('/discord-bot', discordBotRoutes);

const countTypes = (types: number) =>
  Object.values(Notification).filter(
    (type) =>
      typeof type === 'number' &&
      type !== Notification.NONE &&
      type !== Notification.TEST_NOTIFICATION &&
      hasNotificationType(type, types)
  ).length;

/** Agents whose settings are saved as sent, with the name used in errors. */
const AGENTS = {
  discord: { Agent: DiscordAgent, name: 'Discord' },
  slack: { Agent: SlackAgent, name: 'Slack' },
  telegram: { Agent: TelegramAgent, name: 'Telegram' },
  pushbullet: { Agent: PushbulletAgent, name: 'Pushbullet' },
  pushover: { Agent: PushoverAgent, name: 'Pushover' },
  email: { Agent: EmailAgent, name: 'email' },
  webpush: { Agent: WebPushAgent, name: 'web push' },
  gotify: { Agent: GotifyAgent, name: 'Gotify' },
  ntfy: { Agent: NtfyAgent, name: 'ntfy' },
};

/** What the Notifications page lists: which are on, and for how much. */
notificationRoutes.get('/', (_req, res) => {
  const { agents } = getSettings().notifications;
  res.status(200).json(
    Object.entries(agents).map(([id, agent]) => ({
      id,
      enabled: agent.enabled,
      // How many kinds of notification it is set to send.
      types: countTypes(agent.types ?? 0),
      ...(id === 'email' ? { host: agents.email.options.smtpHost } : {}),
    }))
  );
});

for (const key of Object.keys(AGENTS) as (keyof typeof AGENTS)[]) {
  const { Agent, name } = AGENTS[key];

  notificationRoutes.get(`/${key}`, (_req, res) => {
    res.status(200).json(getSettings().notifications.agents[key]);
  });

  notificationRoutes.post(`/${key}`, async (req, res) => {
    const settings = getSettings();

    settings.notifications.agents[key] = req.body;
    await settings.save();
    if (key === 'telegram') {
      // Approve and Decline presses are polled for only while wanted.
      telegramButtons.refresh();
    }

    res.status(200).json(settings.notifications.agents[key]);
  });

  notificationRoutes.post(`/${key}/test`, async (req, res, next) => {
    if (!req.user) {
      return next({
        status: 500,
        message: 'User information is missing from the request.',
      });
    }

    if (await sendTestNotification(new Agent(req.body), req.user)) {
      return res.status(204).send();
    }
    return next({
      status: 500,
      message: `Failed to send ${name} notification.`,
    });
  });
}

notificationRoutes.get('/webhook', (_req, res) => {
  const settings = getSettings();

  const webhookSettings = settings.notifications.agents.webhook;

  const response: typeof webhookSettings = {
    enabled: webhookSettings.enabled,
    embedPoster: webhookSettings.embedPoster,
    types: webhookSettings.types,
    options: {
      ...webhookSettings.options,
      jsonPayload: JSON.parse(
        Buffer.from(webhookSettings.options.jsonPayload, 'base64').toString(
          'utf8'
        )
      ),
      customHeaders: webhookSettings.options.customHeaders ?? [],
      supportVariables: webhookSettings.options.supportVariables ?? false,
    },
  };

  res.status(200).json(response);
});

notificationRoutes.post('/webhook', async (req, res, next) => {
  const settings = getSettings();
  try {
    JSON.parse(req.body.options.jsonPayload);

    settings.notifications.agents.webhook = {
      enabled: req.body.enabled,
      embedPoster: req.body.embedPoster,
      types: req.body.types,
      options: {
        jsonPayload: Buffer.from(
          JSON.stringify(req.body.options.jsonPayload)
        ).toString('base64'),
        webhookUrl: req.body.options.webhookUrl,
        authHeader: req.body.options.authHeader,
        customHeaders: req.body.options.customHeaders ?? [],
        supportVariables: req.body.options.supportVariables ?? false,
      },
    };
    await settings.save();

    res.status(200).json(settings.notifications.agents.webhook);
  } catch (e) {
    next({ status: 500, message: e.message });
  }
});

notificationRoutes.post('/webhook/test', async (req, res, next) => {
  if (!req.user) {
    return next({
      status: 500,
      message: 'User information is missing from the request.',
    });
  }

  try {
    JSON.parse(req.body.options.jsonPayload);

    const testBody = {
      enabled: req.body.enabled,
      embedPoster: req.body.embedPoster,
      types: req.body.types,
      options: {
        jsonPayload: Buffer.from(
          JSON.stringify(req.body.options.jsonPayload)
        ).toString('base64'),
        webhookUrl: req.body.options.webhookUrl,
        authHeader: req.body.options.authHeader,
        customHeaders: req.body.options.customHeaders ?? [],
        supportVariables: req.body.options.supportVariables ?? false,
      },
    };

    const webhookAgent = new WebhookAgent(testBody);
    if (await sendTestNotification(webhookAgent, req.user)) {
      return res.status(204).send();
    } else {
      return next({
        status: 500,
        message: 'Failed to send webhook notification.',
      });
    }
  } catch (e) {
    next({ status: 500, message: e.message });
  }
});

export default notificationRoutes;
