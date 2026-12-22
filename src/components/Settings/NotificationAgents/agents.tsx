import DiscordLogo from '@app/assets/extlogos/discord.svg';
import GotifyLogo from '@app/assets/extlogos/gotify.svg';
import NtfyLogo from '@app/assets/extlogos/ntfy.svg';
import PushbulletLogo from '@app/assets/extlogos/pushbullet.svg';
import PushoverLogo from '@app/assets/extlogos/pushover.svg';
import SlackLogo from '@app/assets/extlogos/slack.svg';
import TelegramLogo from '@app/assets/extlogos/telegram.svg';
import defineMessages from '@app/utils/defineMessages';
import { BoltIcon, CloudIcon, EnvelopeIcon } from '@heroicons/react/24/solid';
import type { MessageDescriptor } from 'react-intl';

const messages = defineMessages('components.Settings.NotificationAgents', {
  email: 'Email',
  emailPurpose: 'Through your mail server',
  webpush: 'Web Push',
  webpushPurpose: 'To phones and browsers',
  discordPurpose: 'Posts to a channel',
  discordBot: 'Discord Bot',
  discordBotPurpose: 'Approve requests from Discord',
  telegramPurpose: 'Approve requests from Telegram',
  pushoverPurpose: 'Needs an application key',
  ntfyPurpose: 'Your own server or ntfy.sh',
  gotifyPurpose: 'Your own server',
  slackPurpose: 'Posts to a channel',
  pushbulletPurpose: 'Needs an access token',
  webhook: 'Webhook',
  webhookPurpose: 'Sends to any address',
});

interface NotificationAgent {
  /** Its key in the settings. */
  id: string;
  route: string;
  /** A product's own name, else a message. */
  name: string | MessageDescriptor;
  purpose: MessageDescriptor;
  Logo: React.ComponentType<React.SVGProps<SVGSVGElement>>;
}

const page = (name: string) => `/settings/notifications/${name}`;

export const NOTIFICATION_AGENTS: NotificationAgent[] = [
  {
    id: 'email',
    route: page('email'),
    name: messages.email,
    purpose: messages.emailPurpose,
    Logo: EnvelopeIcon,
  },
  {
    id: 'webpush',
    route: page('webpush'),
    name: messages.webpush,
    purpose: messages.webpushPurpose,
    Logo: CloudIcon,
  },
  {
    id: 'discord',
    route: page('discord'),
    name: 'Discord',
    purpose: messages.discordPurpose,
    Logo: DiscordLogo,
  },
  {
    id: 'discordBot',
    route: page('discord-bot'),
    name: messages.discordBot,
    purpose: messages.discordBotPurpose,
    Logo: DiscordLogo,
  },
  {
    id: 'telegram',
    route: page('telegram'),
    name: 'Telegram',
    purpose: messages.telegramPurpose,
    Logo: TelegramLogo,
  },
  {
    id: 'pushover',
    route: page('pushover'),
    name: 'Pushover',
    purpose: messages.pushoverPurpose,
    Logo: PushoverLogo,
  },
  {
    id: 'ntfy',
    route: page('ntfy'),
    name: 'ntfy.sh',
    purpose: messages.ntfyPurpose,
    Logo: NtfyLogo,
  },
  {
    id: 'gotify',
    route: page('gotify'),
    name: 'Gotify',
    purpose: messages.gotifyPurpose,
    Logo: GotifyLogo,
  },
  {
    id: 'slack',
    route: page('slack'),
    name: 'Slack',
    purpose: messages.slackPurpose,
    Logo: SlackLogo,
  },
  {
    id: 'pushbullet',
    route: page('pushbullet'),
    name: 'Pushbullet',
    purpose: messages.pushbulletPurpose,
    Logo: PushbulletLogo,
  },
  {
    id: 'webhook',
    route: page('webhook'),
    name: messages.webhook,
    purpose: messages.webhookPurpose,
    Logo: BoltIcon,
  },
];
