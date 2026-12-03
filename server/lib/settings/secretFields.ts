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

const SERVER = ['hostname', 'port', 'useSsl', 'urlBase', 'baseUrl'];
const MEDIA_SERVER = ['ip', 'port', 'useSsl', 'urlBase'];

/**
 * Where each secret is sent: settings beside it (or, starting with `/`,
 * anywhere in settings) that say which server or account it is for. A secret
 * that couldn't be read is kept only while these stay the same, so it never
 * goes to a server other than the one it was entered for. A secret not
 * listed here (one Seerr AI keeps for itself) has none.
 */
export const SECRET_TARGETS: Readonly<Record<string, readonly string[]>> = {
  'jellyfin.apiKey': MEDIA_SERVER,
  'emby.apiKey': MEDIA_SERVER,
  'silo.apiKey': MEDIA_SERVER,
  'tautulli.apiKey': SERVER,
  'maintainerr[].apiKey': SERVER,
  'downloadClients[].apiKey': [...SERVER, 'type'],
  'downloadClients[].password': [...SERVER, 'type', 'username'],
  'bazarr.apiKey': SERVER,
  'backfill.prowlarr.apiKey': SERVER,
  'oidc.providers[].clientSecret': ['issuerUrl', 'clientId'],
  'radarr[].apiKey': SERVER,
  'sonarr[].apiKey': SERVER,
  'lidarr[].apiKey': SERVER,
  'music.soulseek.apiKey': ['url'],
  'ai.apiKey': ['provider', 'baseUrl'],
  'aiCredit.adminKey': ['/ai.provider', '/ai.baseUrl'],
  'network.proxy.password': ['hostname', 'port', 'useSsl', 'user'],
  'notifications.agents.email.options.authPass': [
    'smtpHost',
    'smtpPort',
    'authUser',
  ],
  'notifications.agents.webhook.options.authHeader': ['webhookUrl'],
  'notifications.agents.webhook.options.customHeaders[].value': [
    '/notifications.agents.webhook.options.webhookUrl',
  ],
  'notifications.agents.gotify.options.token': ['url'],
  'notifications.agents.ntfy.options.password': ['url', 'username'],
  'notifications.agents.ntfy.options.token': ['url'],
};

/** One secret found in a settings object. */
export interface SecretSlot {
  /** Its name, such as `radarr[id=2].apiKey`: also what it is encrypted for. */
  path: string;
  get: () => unknown;
  set: (value: string) => void;
  /**
   * Where it is sent, as text: the same text means the same server or
   * account (see SECRET_TARGETS); empty for a secret with none.
   */
  target: () => string;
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

const valueAt = (data: unknown, path: string): unknown =>
  path
    .split('.')
    .reduce<unknown>(
      (node, part) => (isBag(node) ? node[part] : undefined),
      data
    );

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
        const targets = SECRET_TARGETS[pattern] ?? [];
        slots.push({
          path: here,
          get: () => node[name],
          set: (value) => {
            node[name] = value;
          },
          target: () =>
            targets.length
              ? JSON.stringify(
                  targets.map((target) => {
                    const value = target.startsWith('/')
                      ? valueAt(data, target.slice(1))
                      : node[target];
                    // Unset, empty, false and a missing default are one;
                    // so are a URL with and without spaces around it or a
                    // trailing slash.
                    return value === false || value === null
                      ? ''
                      : String(value ?? '')
                          .trim()
                          .replace(/\/+$/, '');
                  })
                )
              : '',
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
