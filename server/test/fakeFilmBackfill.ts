import QBittorrentAPI from '@server/api/downloadclients/qbittorrent';
import ProwlarrAPI from '@server/api/prowlarr';
import type {
  RadarrMovieDetail,
  RadarrParseResult,
} from '@server/lib/backfill/radarr';
import BackfillRadarr from '@server/lib/backfill/radarr';
import type {
  SonarrQuality,
  SonarrQualityProfile,
} from '@server/lib/backfill/sonarr';
import notificationManager from '@server/lib/notifications';
import type { BackfillSettings, RadarrSettings } from '@server/lib/settings';
import { BACKFILL_DEFAULTS, getSettings } from '@server/lib/settings';
import { FILM_HASH, FILM_INFO } from '@server/test/fakeArchiveOrg';
import { mock } from 'node:test';

// Backfill for one missing invented film ("Glasswing", 1931) with
// archive.org on: Radarr, Prowlarr (finding nothing) and qBittorrent stubbed
// at their API clients, recording what was added, chosen and imported.

const MB = 1024 ** 2;
const GB = 1024 ** 3;

export const WEBRIP_480: SonarrQuality = {
  quality: { id: 12, name: 'WEBRip-480p' },
  revision: { version: 1, real: 0 },
};

const PROFILE: SonarrQualityProfile = {
  id: 6,
  name: 'Any',
  upgradeAllowed: true,
  cutoff: 12,
  items: [{ quality: WEBRIP_480.quality, allowed: true }],
  minFormatScore: 0,
  cutoffFormatScore: 0,
};

export const FILM: RadarrMovieDetail = {
  id: 55,
  title: 'Glasswing',
  year: 1931,
  tmdbId: 9001,
  imdbId: 'tt7700001',
  runtime: 72,
  path: '/movies/Glasswing (1931)',
  qualityProfileId: 6,
  monitored: true,
  isAvailable: true,
  hasFile: false,
  movieFileId: 0,
  lastSearchTime: '2026-01-01T00:00:00Z',
};

const parse = (title: string): RadarrParseResult =>
  title.startsWith('Glasswing (1931)')
    ? {
        title,
        movie: { id: 55, title: 'Glasswing', year: 1931 },
        parsedMovieInfo: { quality: WEBRIP_480 },
      }
    : { title };

export interface FilmBackfill {
  movie: RadarrMovieDetail;
  added: { torrent?: Buffer; hash: string }[];
  priorities: { indexes: number[]; priority: number }[];
  imports: { path: string; movieId: number }[][];
  /** The download has finished. */
  done: boolean;
}

/** Sets Backfill up for the film and stubs its services. */
export const stubFilmBackfill = (
  backfill: Partial<BackfillSettings> = {}
): FilmBackfill => {
  const film: FilmBackfill = {
    movie: { ...FILM },
    added: [],
    priorities: [],
    imports: [],
    done: false,
  };
  const settings = getSettings();
  settings.backfill = {
    ...BACKFILL_DEFAULTS,
    enabled: true,
    searchWith: 'prowlarr',
    prowlarr: {
      ...BACKFILL_DEFAULTS.prowlarr,
      hostname: 'prowlarr',
      apiKey: 'k',
    },
    torrentClientId: 1,
    includeMovies: true,
    archiveOrg: { enabled: true, movies: true, series: true, music: true },
    ...backfill,
  };
  settings.sonarr = [];
  settings.radarr = [
    {
      id: 0,
      name: 'Radarr',
      hostname: 'radarr',
      port: 7878,
      apiKey: 'x',
      useSsl: false,
      is4k: false,
    } as unknown as RadarrSettings,
  ];
  settings.downloadClients = [
    {
      id: 1,
      name: 'qBittorrent',
      type: 'qbittorrent',
      hostname: 'qbittorrent',
      port: 8080,
      useSsl: false,
      urlBase: '',
      apiKey: '',
      username: '',
      password: '',
    },
  ];

  mock.method(notificationManager, 'sendNotification', () => undefined);
  const radarr = BackfillRadarr.prototype;
  mock.method(radarr, 'getWanted', async (kind: string) => ({
    records: kind === 'missing' && !film.movie.hasFile ? [film.movie] : [],
    complete: true,
  }));
  mock.method(radarr, 'getMovieQueueCount', async () => 0);
  mock.method(radarr, 'getMovieDetail', async () => film.movie);
  mock.method(radarr, 'getMovieFile', async () => null);
  mock.method(radarr, 'getQualityProfile', async () => PROFILE);
  mock.method(radarr, 'getQualityDefinitions', async () => []);
  mock.method(radarr, 'parse', async (title: string) => parse(title));
  mock.method(radarr, 'getRootFoldersNow', async () => [
    { path: '/movies', freeSpace: 50 * 1024 * GB },
  ]);
  mock.method(radarr, 'getRemotePathMappings', async () => [
    { host: 'qbittorrent', remotePath: '/downloads/', localPath: '/data/' },
  ]);
  mock.method(
    radarr,
    'manualImport',
    async (list: { path: string; movieId: number }[]) => {
      film.imports.push(
        list.map((f) => ({ path: f.path, movieId: f.movieId }))
      );
      return 31;
    }
  );
  mock.method(radarr, 'getCommand', async () => ({
    id: 31,
    name: 'ManualImport',
    status: 'completed',
  }));
  // Prowlarr has nothing.
  mock.method(ProwlarrAPI.prototype, 'search', async () => []);
  mock.method(ProwlarrAPI.prototype, 'fetchRelease', async () => {
    throw new Error('Prowlarr is not asked for archive.org finds');
  });

  const qbit = QBittorrentAPI.prototype;
  let inClient = false;
  mock.method(qbit, 'ensureCategory', async () => undefined);
  mock.method(
    qbit,
    'addTorrent',
    async (t: { torrent?: Buffer; hash: string }) => {
      film.added.push({ torrent: t.torrent, hash: t.hash });
      inClient = true;
    }
  );
  mock.method(qbit, 'getTorrent', async () =>
    inClient
      ? {
          hash: FILM_HASH,
          name: FILM_INFO.name,
          state: film.done ? 'stoppedUP' : 'downloading',
          progress: film.done ? 1 : 0.5,
          size: 600 * MB,
          amount_left: film.done ? 0 : 300 * MB,
          eta: 60,
          dlspeed: 1000,
          save_path: '/downloads/backfill',
          content_path: '/downloads/backfill/glasswing_1931',
        }
      : undefined
  );
  mock.method(qbit, 'getFiles', async () =>
    FILM_INFO.files.map((f, index) => ({
      index,
      name: [FILM_INFO.name, ...f.path].join('/'),
      size: f.length,
      progress: film.done && index === 0 ? 1 : 0,
      priority: index === 0 ? 1 : 0,
    }))
  );
  mock.method(
    qbit,
    'setFilePriority',
    async (_hash: string, indexes: number[], priority: number) => {
      film.priorities.push({ indexes: [...indexes].sort(), priority });
    }
  );
  mock.method(qbit, 'startTorrent', async () => undefined);
  mock.method(qbit, 'getCategoryTorrents', async () => []);
  mock.method(qbit, 'stopTorrent', async () => undefined);
  mock.method(qbit, 'deleteTorrent', async () => {
    inClient = false;
  });
  return film;
};
