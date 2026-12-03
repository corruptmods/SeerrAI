// organize-imports-ignore
// First, so this file has a settings.json of its own.
import '@server/test/isolatedConfig';
import { MediaServerType } from '@server/constants/server';
import {
  SECRET_PREFIX,
  encryptWith,
  isEncrypted,
  keyIdOf,
  secretsStatus,
  setSecretKeys,
} from '@server/lib/secrets';
import Settings, { SETTINGS_PATH } from '@server/lib/settings';
import { settingsAad } from '@server/lib/settings/secretFields';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import { afterEach, beforeEach, describe, it } from 'node:test';

/*
 * settings.json's secrets: encrypted with a key, kept as they were without
 * one, rotated to a new key and decrypted again.
 */

const keyOf = (key: Buffer) => ({ key, id: keyIdOf(key) });
const OLD = keyOf(randomBytes(32));
const NEW = keyOf(randomBytes(32));

const BACKUP_PATH = SETTINGS_PATH.replace('.json', '.old.json');

/** An up-to-date settings file holding a few secrets. */
const installed = () => ({
  main: {
    apiKey: 'glasswing-api-key',
    applicationTitle: 'Harbour Lights',
    mediaServerType: MediaServerType.PLEX,
    discoverRegion: '',
    streamingRegion: 'US',
  },
  clientId: 'static-garden-client',
  sessionSecret: 'lantern-song-session',
  vapidPublic: 'vapid-public',
  vapidPrivate: 'vapid-private',
  radarr: [
    { id: 1, name: 'Radarr', hostname: 'radarr.example.com', apiKey: 'r-one' },
    {
      id: 2,
      name: 'Radarr 4K',
      hostname: 'radarr.example.com',
      apiKey: 'r-two',
    },
  ],
  ai: { apiKey: 'ai-secret', model: 'glasswing-model' },
  notifications: {
    agents: {
      webhook: {
        enabled: true,
        options: {
          webhookUrl: 'https://hooks.example.com/token-123',
          customHeaders: [{ key: 'X-Api-Key', value: 'header-secret' }],
        },
      },
    },
  },
  network: {},
  appearance: {},
  migrations: [
    '0007_migrate_arr_tags',
    '0008_migrate_blacklist_to_blocklist',
    '0009_maintainerr_servers',
    '0010_media_servers',
    '0011_anime_excluded_countries',
  ],
});

const SECRETS = [
  'glasswing-api-key',
  'lantern-song-session',
  'vapid-private',
  'r-one',
  'r-two',
  'ai-secret',
  'https://hooks.example.com/token-123',
  'header-secret',
];

const readFile = async () => fs.readFile(SETTINGS_PATH, 'utf-8');
const readJson = async () => JSON.parse(await readFile());

const write = (data: unknown) =>
  fs.writeFile(SETTINGS_PATH, JSON.stringify(data, undefined, ' '));

/** The file as a key would have left it. */
const encryptedFile = (key = OLD) => {
  const data = installed();
  const seal = (value: string, path: string) =>
    encryptWith(key.key, value, settingsAad(path));
  data.main.apiKey = seal(data.main.apiKey, 'main.apiKey');
  data.sessionSecret = seal(data.sessionSecret, 'sessionSecret');
  data.vapidPrivate = seal(data.vapidPrivate, 'vapidPrivate');
  data.radarr[0].apiKey = seal('r-one', 'radarr[id=1].apiKey');
  data.radarr[1].apiKey = seal('r-two', 'radarr[id=2].apiKey');
  data.ai.apiKey = seal('ai-secret', 'ai.apiKey');
  const options = data.notifications.agents.webhook.options;
  options.webhookUrl = seal(
    options.webhookUrl,
    'notifications.agents.webhook.options.webhookUrl'
  );
  options.customHeaders[0].value = seal(
    'header-secret',
    'notifications.agents.webhook.options.customHeaders[key=X-Api-Key].value'
  );
  return { ...data, secrets: { keyIds: [key.id] } };
};

const expectPlainInMemory = (settings: Settings) => {
  assert.equal(settings.main.apiKey, 'glasswing-api-key');
  assert.equal(settings.sessionSecret, 'lantern-song-session');
  assert.equal(settings.vapidPrivate, 'vapid-private');
  assert.deepEqual(
    settings.radarr.map((r) => r.apiKey),
    ['r-one', 'r-two']
  );
  assert.equal(settings.ai.apiKey, 'ai-secret');
  assert.equal(
    settings.notifications.agents.webhook.options.customHeaders?.[0].value,
    'header-secret'
  );
};

const noPlainSecrets = (text: string) => {
  for (const secret of SECRETS) {
    assert.ok(!text.includes(secret), `${secret} isn't in the file as is`);
  }
};

let previousApiKey: string | undefined;

beforeEach(() => {
  previousApiKey = process.env.API_KEY;
  delete process.env.API_KEY;
});

afterEach(() => {
  setSecretKeys(undefined);
  if (previousApiKey !== undefined) {
    process.env.API_KEY = previousApiKey;
  }
});

describe('settings.json with a key', () => {
  it('encrypts plain secrets on load, and reads them back plain', async () => {
    assert.ok(
      SETTINGS_PATH.startsWith(os.tmpdir()),
      'a settings.json of its own'
    );
    setSecretKeys({ current: NEW });
    await write(installed());

    const settings = await new Settings().load();
    expectPlainInMemory(settings);

    const text = await readFile();
    noPlainSecrets(text);
    const saved = JSON.parse(text);
    assert.ok(isEncrypted(saved.main.apiKey));
    assert.ok(isEncrypted(saved.radarr[1].apiKey));
    assert.deepEqual(saved.secrets, { keyIds: [NEW.id] });
    // Everything else stays readable.
    assert.equal(saved.main.applicationTitle, 'Harbour Lights');
    assert.equal(saved.radarr[0].hostname, 'radarr.example.com');
    assert.equal(saved.clientId, 'static-garden-client');
    assert.equal(saved.vapidPublic, 'vapid-public');

    expectPlainInMemory(await new Settings().load());
  });

  it('takes a value entered by hand as plain text, and encrypts it on the next save', async () => {
    setSecretKeys({ current: NEW });
    const file = encryptedFile(NEW);
    file.ai.apiKey = 'typed-by-hand';
    await write(file);

    const settings = await new Settings().load();
    assert.equal(settings.ai.apiKey, 'typed-by-hand');
    const saved = await readJson();
    assert.ok(isEncrypted(saved.ai.apiKey), 'saved encrypted at startup');
    assert.ok(!JSON.stringify(saved).includes('typed-by-hand'));
  });

  it('runs settings migrations on plain values, and keeps no plain copy in the backup', async () => {
    setSecretKeys({ current: NEW });
    // From before Wrong Match notifications and Silo.
    await write(encryptedFile(NEW));
    await fs.rm(BACKUP_PATH, { force: true });

    const settings = await new Settings().load();
    expectPlainInMemory(settings);
    const saved = await readJson();
    assert.ok(
      saved.migrations.includes('0014_wrong_match_notifications'),
      'later migrations ran'
    );
    assert.equal(saved.silo.port, 8090, 'and were saved');
    noPlainSecrets(await readFile());
    noPlainSecrets(await fs.readFile(BACKUP_PATH, 'utf-8'));
    await fs.rm(BACKUP_PATH, { force: true });
  });

  it('writes only what changed on save, keeping secrets encrypted', async () => {
    setSecretKeys({ current: NEW });
    await write(encryptedFile(NEW));
    const settings = await new Settings().load();

    settings.radarr = [
      ...settings.radarr,
      {
        ...settings.radarr[0],
        id: 3,
        name: 'Radarr Anime',
        apiKey: 'r-three',
      },
    ];
    await settings.save();

    const text = await readFile();
    assert.ok(!text.includes('r-three'));
    const again = await new Settings().load();
    assert.deepEqual(
      again.radarr.map((r) => r.apiKey),
      ['r-one', 'r-two', 'r-three']
    );
  });
});

describe('settings.json without the key', () => {
  it('starts, treats the secrets as unset, and keeps them on save', async () => {
    const file = encryptedFile(OLD);
    await write(file);

    const settings = await new Settings().load();
    assert.equal(settings.ai.apiKey, '');
    assert.equal(settings.radarr[0].apiKey, '');
    assert.ok(
      settings.unreadableSecrets().includes('radarr[id=1].apiKey'),
      'Health can name it'
    );
    assert.equal(secretsStatus().settingsUnreadable, 8);
    // Made up for this run only, so Seerr AI can still serve pages.
    assert.ok(settings.sessionSecret);
    assert.ok(settings.main.apiKey);
    assert.ok(settings.vapidPrivate);

    // An admin saves another setting.
    settings.main = { ...settings.main, applicationTitle: 'Static Garden' };
    await settings.save();

    const saved = await readJson();
    assert.equal(saved.main.applicationTitle, 'Static Garden');
    assert.equal(saved.main.apiKey, file.main.apiKey);
    assert.equal(saved.sessionSecret, file.sessionSecret);
    assert.equal(saved.vapidPrivate, file.vapidPrivate);
    assert.equal(saved.vapidPublic, 'vapid-public');
    assert.equal(saved.radarr[0].apiKey, file.radarr[0].apiKey);
    assert.equal(saved.ai.apiKey, file.ai.apiKey);
    assert.equal(
      saved.notifications.agents.webhook.options.customHeaders[0].value,
      file.notifications.agents.webhook.options.customHeaders[0].value
    );
    assert.deepEqual(saved.secrets, { keyIds: [OLD.id] });

    // With the key back, nothing was lost.
    setSecretKeys({ current: OLD });
    expectPlainInMemory(await new Settings().load());
  });

  it('keeps a server’s key with it when another server is removed', async () => {
    const file = encryptedFile(OLD);
    await write(file);
    const settings = await new Settings().load();

    settings.radarr = settings.radarr.filter((r) => r.id !== 1);
    await settings.save();

    setSecretKeys({ current: OLD });
    const back = await new Settings().load();
    assert.deepEqual(
      back.radarr.map((r) => [r.id, r.apiKey]),
      [[2, 'r-two']]
    );
  });

  it('replaces a secret only when a new value is entered', async () => {
    await write(encryptedFile(OLD));
    const settings = await new Settings().load();
    settings.ai = { ...settings.ai, apiKey: 'a-new-key' };
    await settings.save();

    assert.equal((await readJson()).ai.apiKey, 'a-new-key');
    assert.ok(!settings.unreadableSecrets().includes('ai.apiKey'));
  });

  it('keeps them with a wrong key too, and new values go in with that key', async () => {
    const file = encryptedFile(OLD);
    await write(file);
    setSecretKeys({ current: NEW });

    const settings = await new Settings().load();
    assert.equal(settings.ai.apiKey, '');
    settings.ai = { ...settings.ai, apiKey: 'entered-meanwhile' };
    await settings.save();

    const saved = await readJson();
    assert.equal(saved.radarr[0].apiKey, file.radarr[0].apiKey);
    assert.ok(isEncrypted(saved.ai.apiKey));
    assert.deepEqual(
      [...saved.secrets.keyIds].sort(),
      [NEW.id, OLD.id].sort(),
      'both keys are named while both are needed'
    );
  });
});

describe('changing the key', () => {
  it('encrypts everything again with the new key when the old one is the previous key', async () => {
    await write(encryptedFile(OLD));
    setSecretKeys({ current: NEW, previous: OLD });

    const settings = await new Settings().load();
    expectPlainInMemory(settings);
    assert.equal(settings.openedSecrets.stale, 8);

    // The old key alone no longer opens them.
    setSecretKeys({ current: NEW });
    const saved = await readJson();
    assert.deepEqual(saved.secrets, { keyIds: [NEW.id] });
    expectPlainInMemory(await new Settings().load());
    setSecretKeys({ current: OLD });
    assert.equal((await new Settings().load()).ai.apiKey, '');
  });

  it('writes everything back as plain text with only the previous key', async () => {
    await write(encryptedFile(OLD));
    setSecretKeys({ previous: OLD });

    expectPlainInMemory(await new Settings().load());
    const text = await readFile();
    assert.ok(!text.includes(SECRET_PREFIX));
    const saved = JSON.parse(text);
    assert.equal(saved.secrets, undefined);
    assert.equal(saved.ai.apiKey, 'ai-secret');

    setSecretKeys({});
    expectPlainInMemory(await new Settings().load());
  });
});

describe('settings.json that never had a key', () => {
  it('is read and written exactly as before', async () => {
    await write(installed());
    const settings = await new Settings().load();
    expectPlainInMemory(settings);
    await settings.save();
    const saved = await readJson();
    assert.equal(saved.secrets, undefined);
    assert.equal(saved.ai.apiKey, 'ai-secret');
    assert.equal(saved.radarr[1].apiKey, 'r-two');
  });
});

/** A Jellyfin install, with services whose keys can't be read. */
const jellyfinFile = () => {
  const seal = (value: string, path: string) =>
    encryptWith(OLD.key, value, settingsAad(path));
  const data = installed();
  return {
    ...data,
    main: { ...data.main, mediaServerType: MediaServerType.JELLYFIN },
    jellyfin: {
      name: 'Lantern Song',
      ip: 'jellyfin.example.com',
      port: 8096,
      apiKey: seal('jf-key', 'jellyfin.apiKey'),
    },
    tautulli: {
      hostname: 'tautulli.example.com',
      port: 8181,
      apiKey: seal('tt-key', 'tautulli.apiKey'),
    },
    ai: {
      ...data.ai,
      provider: 'anthropic',
      apiKey: seal('ai-secret', 'ai.apiKey'),
    },
    aiCredit: { adminKey: seal('admin-key', 'aiCredit.adminKey') },
    downloadClients: [
      {
        id: 1,
        name: 'Static Garden',
        type: 'qbittorrent',
        hostname: 'torrents.example.com',
        port: 8080,
        apiKey: '',
        username: 'glasswing',
        password: seal('dl-password', 'downloadClients[id=1].password'),
      },
    ],
    backfill: {
      prowlarr: {
        hostname: 'prowlarr.example.com',
        port: 9696,
        apiKey: seal('pr-key', 'backfill.prowlarr.apiKey'),
      },
    },
    secrets: { keyIds: [OLD.id] },
  };
};

/** Loads settings, failing if loading would stop Seerr AI. */
const loadWithoutExit = async () => {
  const exit = process.exit;
  let exited = false;
  process.exit = (() => {
    exited = true;
    throw new Error('process.exit');
  }) as typeof process.exit;
  try {
    return await new Settings().load();
  } finally {
    process.exit = exit;
    assert.equal(exited, false, 'loading settings did not stop Seerr AI');
  }
};

describe('settings migrations with secrets that can’t be read', () => {
  it('starts a Jellyfin install, and makes no new Jellyfin key', async () => {
    const file = jellyfinFile();
    await write(file);
    const settings = await loadWithoutExit();
    assert.equal(settings.jellyfin.apiKey, '');
    const saved = await readJson();
    assert.equal(saved.jellyfin.apiKey, file.jellyfin.apiKey, 'kept as it was');

    setSecretKeys({ current: OLD });
    assert.equal((await loadWithoutExit()).jellyfin.apiKey, 'jf-key');
  });

  it('keeps Backfill searching with Prowlarr when its key can’t be read', async () => {
    await write(jellyfinFile());
    const settings = await loadWithoutExit();
    assert.equal(settings.backfill.searchWith, 'prowlarr');
    assert.equal((await readJson()).backfill.searchWith, 'prowlarr');
  });
});

describe('secrets that can’t be read, once settings change', () => {
  it('drops one whose field is removed', async () => {
    await write(jellyfinFile());
    const settings = await loadWithoutExit();
    const client: Partial<(typeof settings.downloadClients)[0]> = {
      ...settings.downloadClients[0],
    };
    delete client.password;
    settings.downloadClients = [client as (typeof settings.downloadClients)[0]];
    await settings.save();
    assert.equal((await readJson()).downloadClients[0].password, undefined);
    assert.ok(!settings.unreadableSecrets().some((p) => p.startsWith('down')));
  });

  it('drops one whose server changes, so it is never sent there', async () => {
    await write(jellyfinFile());
    const settings = await loadWithoutExit();
    settings.downloadClients = [
      { ...settings.downloadClients[0], hostname: 'elsewhere.example.com' },
    ];
    settings.ai = { ...settings.ai, provider: 'openai' };
    await settings.save();

    setSecretKeys({ current: OLD });
    const back = await loadWithoutExit();
    assert.equal(back.downloadClients[0].password, '');
    assert.equal(back.ai.apiKey, '', 'the old provider’s key');
    assert.equal(back.aiCredit.adminKey, '', 'nor its admin key');
    assert.equal(back.tautulli.apiKey, 'tt-key', 'the rest is kept');
  });

  it('drops one a service reset forgets, and keeps it otherwise', async () => {
    await write(jellyfinFile());
    const settings = await loadWithoutExit();
    // Another setting saved: still kept.
    settings.main = { ...settings.main, applicationTitle: 'Harbour Lights' };
    await settings.save();
    // Tautulli removed, and the admin key reset (same provider).
    settings.tautulli = { hostname: '', port: 8181, apiKey: '' };
    settings.aiCredit = { ...settings.aiCredit, adminKey: '' };
    settings.forgetUnreadable('aiCredit.adminKey');
    await settings.save();

    setSecretKeys({ current: OLD });
    const back = await loadWithoutExit();
    assert.equal(back.tautulli.apiKey, '');
    assert.equal(back.aiCredit.adminKey, '');
    assert.equal(back.jellyfin.apiKey, 'jf-key');
  });

  it('keeps one when its server is only written differently', async () => {
    await write(jellyfinFile());
    const settings = await loadWithoutExit();
    // The file has no useSsl or urlBase for Tautulli; a save that fills
    // them in as off and empty, or adds a trailing slash, is the same server.
    settings.tautulli = {
      ...settings.tautulli,
      hostname: `${settings.tautulli.hostname}/ `,
      useSsl: false,
      urlBase: '',
      apiKey: '',
    };
    await settings.save();

    setSecretKeys({ current: OLD });
    assert.equal((await loadWithoutExit()).tautulli.apiKey, 'tt-key');
  });

  it('never brings back the old value once a new one was saved', async () => {
    await write(jellyfinFile());
    const settings = await loadWithoutExit();
    settings.tautulli = { ...settings.tautulli, apiKey: 'typed-meanwhile' };
    await settings.save();
    settings.tautulli = { ...settings.tautulli, apiKey: '' };
    await settings.save();

    setSecretKeys({ current: OLD });
    assert.equal((await loadWithoutExit()).tautulli.apiKey, '');
  });
});

describe('loading settings that need nothing', () => {
  it('leaves settings.json as it is', async () => {
    setSecretKeys({ current: NEW });
    await write(encryptedFile(NEW));
    const settings = await new Settings().load();
    const before = await readFile();
    await new Settings().load();
    assert.equal(await readFile(), before);
    assert.equal(await settings.saveIfKeyIdsChanged(), false);
    assert.equal(await readFile(), before);
  });
});
