import SlskdAPI, { slskdNewEnough } from '@server/api/slskd';
import { defaultLidarr, lidarrApi } from '@server/lib/music/access';
import { folderProblem } from '@server/lib/music/musicFolder';
import { songPace } from '@server/lib/music/songPace';
import type { ServiceAddress } from '@server/lib/savedSecret';
import { keptSecret } from '@server/lib/savedSecret';
import type { MusicSettings, SoulseekSettings } from '@server/lib/settings';
import {
  MUSICBRAINZ_URL,
  getSettings,
  musicInAllSearch,
} from '@server/lib/settings';
import logger from '@server/logger';
import { requireMusicSettings } from '@server/middleware/music';
import { isAxiosError } from 'axios';
import { Router } from 'express';
import { z } from 'zod';

/*
 * Settings → Music: music metadata sources and whether music shows below
 * films and series in All. The TheAudioDB key is never sent back; saving
 * without one keeps it, and only `removeTheAudioDbApiKey` clears it. A save
 * without `search` or the song settings keeps them. Available before a
 * Lidarr is added, not while music is off for everyone.
 */
const musicSettingsRoutes = Router();

musicSettingsRoutes.use(requireMusicSettings);

const musicBody = z.object({
  musicbrainzUrl: z
    .string()
    .trim()
    .default('')
    .refine((url) => !url || /^https?:\/\/[^\s/]+(?:\/\S*)?$/.test(url))
    .transform((url) => url.replace(/\/+$/, '') || MUSICBRAINZ_URL),
  contactEmail: z
    .string()
    .trim()
    .default('')
    .refine((email) => !email || z.email().safeParse(email).success),
  listenBrainz: z.boolean().default(true),
  deezer: z.boolean().optional(),
  theAudioDbApiKey: z.string().trim().default(''),
  removeTheAudioDbApiKey: z.boolean().default(false),
  maxAlbumsPerRequest: z.coerce.number().int().min(1).max(1000).default(100),
  songRequests: z.boolean().optional(),
  songsFromAlbums: z.boolean().optional(),
  directSongs: z.boolean().optional(),
  songQuota: z
    .object({
      quotaLimit: z.coerce.number().int().min(0).max(1000),
      quotaDays: z.coerce.number().int().min(0).max(100),
    })
    .optional(),
  playlists: z
    .object({
      overLimit: z.enum(['wait', 'approve']),
      approveOver: z.coerce.number().int().min(1).max(1000),
      // Missing from older pages: left as saved.
      importing: z.boolean().optional(),
    })
    .optional(),
  // Sent only when the admin changes it; extra fields from older pages are
  // dropped.
  search: z.object({ inAll: z.boolean() }).optional(),
});

/** Settings as shown to the page: no key, only whether one is set. */
const shown = (music: MusicSettings) => ({
  musicbrainzUrl: music.musicbrainzUrl,
  contactEmail: music.contactEmail,
  listenBrainz: music.listenBrainz,
  deezer: music.deezer !== false,
  maxAlbumsPerRequest: music.maxAlbumsPerRequest,
  songRequests: !!music.songRequests,
  songsFromAlbums: !!music.songsFromAlbums,
  directSongs: !!music.directSongs,
  songQuota: music.songQuota,
  playlists: music.playlists,
  hasTheAudioDbApiKey: !!music.theAudioDbApiKey,
  search: {
    inAll: musicInAllSearch(
      music.search,
      getSettings().lidarr.some((lidarr) => lidarr.isDefault)
    ),
  },
});

musicSettingsRoutes.get('/', (_req, res) => {
  res.status(200).json(shown(getSettings().music));
});

musicSettingsRoutes.post('/', async (req, res, next) => {
  const parsed = musicBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    return next({ status: 400, message: 'Check the music settings.' });
  }
  const body = parsed.data;
  const settings = getSettings();
  const saved = settings.music;
  // Turned on only once Seerr has the folders it needs.
  if (body.directSongs && !saved.directSongs) {
    const problem = await folderProblem();
    if (problem) return next({ status: 400, message: problem });
  }
  settings.music = {
    musicbrainzUrl: body.musicbrainzUrl,
    contactEmail: body.contactEmail,
    listenBrainz: body.listenBrainz,
    deezer: body.deezer ?? saved.deezer !== false,
    maxAlbumsPerRequest: body.maxAlbumsPerRequest,
    songRequests: body.songRequests ?? !!saved.songRequests,
    songsFromAlbums: body.songsFromAlbums ?? !!saved.songsFromAlbums,
    directSongs: body.directSongs ?? !!saved.directSongs,
    songQuota: body.songQuota ?? saved.songQuota,
    playlists: body.playlists
      ? {
          ...body.playlists,
          importing: body.playlists.importing ?? saved.playlists.importing,
        }
      : saved.playlists,
    theAudioDbApiKey: body.removeTheAudioDbApiKey
      ? ''
      : body.theAudioDbApiKey || saved.theAudioDbApiKey,
    search: body.search ? { inAll: body.search.inAll } : saved.search,
    // Set separately, in Settings → Services.
    soulseek: saved.soulseek,
  };
  if (body.removeTheAudioDbApiKey) {
    settings.forgetUnreadable('music.theAudioDbApiKey');
  }
  await settings.save();
  return res.status(200).json(shown(settings.music));
});

/*
 * Soulseek via slskd (Settings → Services): address, API key and its
 * downloads folder as Lidarr sees it. Saved only once slskd answers, is new
 * enough, and Lidarr sees that folder. The key is never sent back; saving
 * without one keeps it, and a blank address removes Soulseek.
 */
const soulseekBody = z.object({
  url: z
    .string()
    .trim()
    .default('')
    .refine((url) => !url || /^https?:\/\/[^\s/]+(?:\/\S*)?$/.test(url))
    .transform((url) => url.replace(/\/+$/, '')),
  apiKey: z.string().trim().default(''),
  downloadsPath: z
    .string()
    .trim()
    .default('')
    .refine((path) => !path || /^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(path))
    .transform((path) => path.replace(/(?<=.)[\\/]+$/, '')),
});

const soulseekShown = (soulseek: SoulseekSettings | undefined) => ({
  url: soulseek?.url ?? '',
  downloadsPath: soulseek?.downloadsPath ?? '',
  hasApiKey: !!soulseek?.apiKey,
});

class SoulseekProblem extends Error {}

/**
 * Returns slskd's own info once it accepts this key, supports batch
 * downloads, and Lidarr sees its downloads folder.
 */
const checkSoulseek = async (
  soulseek: SoulseekSettings
): Promise<{ version: string; signedIn: boolean }> => {
  let version: string;
  let signedIn: boolean;
  try {
    const app = await new SlskdAPI(soulseek).getApplication();
    version = app.version?.current ?? '';
    signedIn = !!app.server?.isLoggedIn;
  } catch (e) {
    const status = isAxiosError(e) ? e.response?.status : undefined;
    throw new SoulseekProblem(
      status === 401 || status === 403
        ? 'slskd turned the API key down.'
        : 'slskd didn’t answer at that address.'
    );
  }
  if (!slskdNewEnough(version)) {
    throw new SoulseekProblem(
      `slskd ${version || '(unknown)'} is too old: 0.26 or newer is needed.`
    );
  }
  const lidarr = defaultLidarr();
  if (lidarr && soulseek.downloadsPath) {
    const seen = await lidarrApi(lidarr)
      .folderExists(soulseek.downloadsPath)
      .catch((e) => {
        // Lidarr not answering proves nothing about the folder.
        logger.debug('Could not ask Lidarr about slskd’s downloads folder', {
          label: 'Settings',
          errorMessage: e instanceof Error ? e.message : String(e),
        });
        return true;
      });
    if (!seen) {
      throw new SoulseekProblem(
        `Lidarr doesn’t see ${soulseek.downloadsPath}. Give Lidarr the folder slskd downloads to, and enter it as Lidarr sees it.`
      );
    }
  }
  return { version, signedIn };
};

/** An slskd address as savedSecret compares them; undefined if unreadable. */
const slskdAddress = (url?: string): ServiceAddress | undefined => {
  try {
    const parsed = new URL(url ?? '');
    const useSsl = parsed.protocol === 'https:';
    return {
      hostname: parsed.hostname,
      port: Number(parsed.port) || (useSsl ? 443 : 80),
      useSsl,
      urlBase: `${parsed.pathname}${parsed.search}`,
    };
  } catch {
    return undefined;
  }
};

/** Uses the entered key, or the saved one when blank at the same address. */
const withKey = (body: z.infer<typeof soulseekBody>): SoulseekSettings => {
  const saved = getSettings().music.soulseek;
  const address = slskdAddress(body.url);
  return {
    ...body,
    apiKey: address
      ? keptSecret(
          body.apiKey,
          address,
          slskdAddress(saved?.url),
          saved?.apiKey
        )
      : body.apiKey,
  };
};

/** Song fetch pace: each limit and how much of it is in use. */
musicSettingsRoutes.get('/pace', async (_req, res, next) => {
  try {
    res.status(200).json(await songPace());
  } catch (e) {
    next({ status: 500, message: e.message });
  }
});

musicSettingsRoutes.get('/soulseek', (_req, res) => {
  res.status(200).json(soulseekShown(getSettings().music.soulseek));
});

musicSettingsRoutes.post('/soulseek/test', async (req, res, next) => {
  const parsed = soulseekBody.safeParse(req.body ?? {});
  if (!parsed.success || !parsed.data.url) {
    return next({ status: 400, message: 'Check slskd’s address.' });
  }
  const soulseek = withKey(parsed.data);
  if (!soulseek.apiKey) {
    return next({ status: 400, message: 'Enter slskd’s API key.' });
  }
  try {
    return res.status(200).json(await checkSoulseek(soulseek));
  } catch (e) {
    return next({
      status: 400,
      message: e instanceof SoulseekProblem ? e.message : String(e),
    });
  }
});

musicSettingsRoutes.put('/soulseek', async (req, res, next) => {
  const parsed = soulseekBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    return next({
      status: 400,
      message:
        'Check slskd’s address, and enter the downloads folder as a full path.',
    });
  }
  const settings = getSettings();
  if (!parsed.data.url) {
    settings.music = {
      ...settings.music,
      soulseek: { url: '', apiKey: '', downloadsPath: '' },
    };
    settings.forgetUnreadable('music.soulseek');
    await settings.save();
    return res.status(200).json(soulseekShown(settings.music.soulseek));
  }
  const soulseek = withKey(parsed.data);
  if (!soulseek.apiKey) {
    return next({ status: 400, message: 'Enter slskd’s API key.' });
  }
  if (!soulseek.downloadsPath) {
    return next({
      status: 400,
      message: 'Enter where slskd’s downloads are, as Lidarr sees them.',
    });
  }
  try {
    await checkSoulseek(soulseek);
  } catch (e) {
    return next({
      status: 400,
      message: e instanceof SoulseekProblem ? e.message : String(e),
    });
  }
  settings.music = { ...settings.music, soulseek };
  await settings.save();
  return res.status(200).json(soulseekShown(soulseek));
});

export default musicSettingsRoutes;
