/**
 * Every secret in settings.json: encrypted on save when a key is given
 * (lib/secrets). A new setting holding a password, API key, token or a URL
 * with a token in it goes here too.
 *
 * `[]` is each entry of a list. An entry is named by its `id`, else by its
 * `key` (a webhook header's name), else by its position, so a value stays
 * with its server when another is removed.
 */
export const SECRET_SETTINGS: readonly string[] = [
  'sessionSecret',
  'vapidPrivate',
  'main.apiKey',
  'jellyfin.apiKey',
  'emby.apiKey',
  'silo.apiKey',
  'tautulli.apiKey',
  'trakt.clientId',
  'maintainerr[].apiKey',
  'downloadClients[].apiKey',
  'downloadClients[].password',
  'bazarr.apiKey',
  'backfill.prowlarr.apiKey',
  'oidc.providers[].clientSecret',
  'radarr[].apiKey',
  'sonarr[].apiKey',
  'lidarr[].apiKey',
  'music.theAudioDbApiKey',
  'music.soulseek.apiKey',
  'ai.apiKey',
  'aiCredit.adminKey',
  'network.proxy.password',
  'notifications.agents.discord.options.webhookUrl',
  'notifications.agents.discordBot.options.botToken',
  'notifications.agents.slack.options.webhookUrl',
  'notifications.agents.email.options.authPass',
  'notifications.agents.email.options.pgpPrivateKey',
  'notifications.agents.email.options.pgpPassword',
  'notifications.agents.telegram.options.botAPI',
  'notifications.agents.pushbullet.options.accessToken',
  'notifications.agents.pushover.options.accessToken',
  'notifications.agents.pushover.options.userToken',
  'notifications.agents.webhook.options.webhookUrl',
  'notifications.agents.webhook.options.authHeader',
  'notifications.agents.webhook.options.customHeaders[].value',
  'notifications.agents.gotify.options.token',
  'notifications.agents.ntfy.options.topic',
  'notifications.agents.ntfy.options.password',
  'notifications.agents.ntfy.options.token',
];

/** One secret found in a settings object. */
export interface SecretSlot {
  /** Its name, such as `radarr[id=2].apiKey`: also what it is encrypted for. */
  path: string;
  get: () => unknown;
  set: (value: string) => void;
}

type Bag = Record<string, unknown>;

const isBag = (value: unknown): value is Bag =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const entryName = (entry: unknown, index: number): string => {
  if (isBag(entry)) {
    if (typeof entry.id === 'string' || typeof entry.id === 'number') {
      return `[id=${entry.id}]`;
    }
    if (typeof entry.key === 'string') {
      return `[key=${entry.key}]`;
    }
  }
  return `[${index}]`;
};

/**
 * Every secret field present in `data` (a settings object as read from
 * settings.json), with a way to read and replace it. A missing field is
 * listed (reading undefined); a missing parent is skipped.
 */
export const secretSlots = (data: unknown): SecretSlot[] => {
  const slots: SecretSlot[] = [];
  for (const pattern of SECRET_SETTINGS) {
    const parts = pattern.split('.');
    const walk = (node: unknown, index: number, prefix: string) => {
      if (!isBag(node)) {
        return;
      }
      const part = parts[index];
      const isList = part.endsWith('[]');
      const name = isList ? part.slice(0, -2) : part;
      const here = prefix ? `${prefix}.${name}` : name;
      if (isList) {
        const list = node[name];
        if (!Array.isArray(list)) {
          return;
        }
        const seen = new Set<string>();
        list.forEach((entry, i) => {
          let label = entryName(entry, i);
          // Two entries with one name fall back to their position.
          if (seen.has(label)) {
            label = `[${i}]`;
          }
          seen.add(label);
          walk(entry, index + 1, `${here}${label}`);
        });
        return;
      }
      if (index === parts.length - 1) {
        slots.push({
          path: here,
          get: () => node[name],
          set: (value) => {
            node[name] = value;
          },
        });
        return;
      }
      walk(node[name], index + 1, here);
    };
    walk(data, 0, '');
  }
  return slots;
};

/** The name a settings value is encrypted for. */
export const settingsAad = (path: string): string => `settings:${path}`;
