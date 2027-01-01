import { torrentClientFor, usenetClientFor } from '@server/api/downloadclients';
import { musicBrainz } from '@server/api/musicbrainz';
import type { MbRecording } from '@server/api/musicbrainz/interfaces';
import type { FetchedRelease, ProwlarrRelease } from '@server/api/prowlarr';
import ProwlarrAPI, { AUDIO_CATEGORIES } from '@server/api/prowlarr';
import type LidarrAPI from '@server/api/servarr/lidarr';
import type {
  LidarrAlbum,
  LidarrArtist,
  LidarrDelayProfile,
  LidarrQualityModel,
  LidarrTrack,
} from '@server/api/servarr/lidarr';
import type { SlskdResponse, SlskdTransfer } from '@server/api/slskd';
import SlskdAPI, {
  SlskdRefused,
  endedByRestart,
  transferIs,
} from '@server/api/slskd';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import DirectSong from '@server/entity/DirectSong';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import MusicAlbum from '@server/entity/MusicAlbum';
import type { SongFetchFile } from '@server/entity/SongFetch';
import SongFetch from '@server/entity/SongFetch';
import SongRequest from '@server/entity/SongRequest';
import { magnetHash, parseTorrent } from '@server/lib/backfill/bencode';
import backfill from '@server/lib/backfill/engine';
import {
  IndexerLimitReached,
  PROWLARR,
  indexerLimits,
} from '@server/lib/backfill/indexerLimit';
import { arrIndexerOrigins } from '@server/lib/backfill/indexerOrigins';
import { nzbWith } from '@server/lib/backfill/nzb';
import { escapesFolder, mapRemotePath } from '@server/lib/backfill/paths';
import { torrentStage } from '@server/lib/backfill/progress';
import type { TorrentReading } from '@server/lib/backfill/watchdog';
import { TorrentWatch, swarmLacks } from '@server/lib/backfill/watchdog';
import downloadTracker from '@server/lib/downloadtracker';
import { lidarrApi, musicReady } from '@server/lib/music/access';
import {
  fileForTrack,
  fileInCatalog,
  isAudio,
  namesAlbum,
  namesArtist,
  namesCatalog,
  namesOtherVersion,
} from '@server/lib/music/albumRelease';
import { refreshArtists } from '@server/lib/music/availability';
import singleFallback from '@server/lib/music/singleFallback';
import { clientFor, songFetchProblem } from '@server/lib/music/songFetchReady';
import { SEARCHING_SOON } from '@server/lib/music/songFetchWaits';
import { releaseForSongs } from '@server/lib/music/songRelease';
import { songSourceWanted } from '@server/lib/music/songSource';
import type { SongSourceAnswer } from '@server/lib/music/songSources';
import { aiSongSources } from '@server/lib/music/songSources';
import {
  albumsFor,
  normalizeTitle,
  singleFor,
  toVersion,
} from '@server/lib/music/songs';
import {
  SOULSEEK_FOLDER,
  clearDownload,
  clearLeftFolders,
} from '@server/lib/music/soulseekCleanup';
import {
  chooseSharer,
  mergeResponses,
  soulseekQuery,
} from '@server/lib/music/soulseekSongs';
import { owner } from '@server/lib/owner';
import { markUndispatchable } from '@server/lib/requestDispatch';
import type {
  DownloadClientSettings,
  LidarrSettings,
} from '@server/lib/settings';
import { getSettings, soulseekOf } from '@server/lib/settings';
import logger from '@server/logger';
import { isAxiosError } from 'axios';
import { In, IsNull, Not } from 'typeorm';

/*
 * Takes songs that are only on albums from those albums (Settings → Music,
 * "Take songs from albums"). Per album:
 *
 * 1. Lidarr: add the artist if new (nothing monitored) and the album
 *    unmonitored, so Lidarr lists its tracks without fetching the rest.
 * 2. Search Backfill's Prowlarr for a release named as the album with a
 *    file per song. Failing that: Soulseek per song (Settings → Services),
 *    then artist packs, then the AI fallback's picks.
 * 3. Download via Backfill's client (a torrent with only the songs' files
 *    selected), or the files alone from a Soulseek sharer via slskd.
 * 4. Lidarr's manual import puts just those files into their tracks.
 * 5. Remove the download. Music scans then complete the requests
 *    (lib/music/completion).
 *
 * Songs not found or not imported fail with a reason and can be retried
 * like any failed request.
 */

const LABEL = 'Song Fetch';

/**
 * Release order tier: Lidarr's preferred protocol first (torrents can fetch
 * only the songs; Usenet brings the whole album), then the other.
 * Unseeded torrents last: they may never finish and their file list can
 * take minutes to arrive.
 */
const releaseTier = (
  release: ProwlarrRelease,
  prefer: LidarrDelayProfile['preferredProtocol']
): number => {
  if (release.protocol === 'torrent' && (release.seeders ?? 1) <= 0) return 2;
  return release.protocol === prefer ? 0 : 1;
};

/**
 * Lidarr's delay profile for an artist: the first by order sharing a tag,
 * else the untagged default.
 */
export const delayProfileFor = (
  profiles: LidarrDelayProfile[],
  artistTags: number[]
): LidarrDelayProfile | undefined =>
  [...profiles]
    .sort((a, b) => a.order - b.order)
    .find((p) => p.tags.some((tag) => artistTags.includes(tag))) ??
  profiles.find((p) => !p.tags.length);

/** Sorts an album's releases into the order they're opened. */
export const rankReleases = (
  releases: ProwlarrRelease[],
  prefer: LidarrDelayProfile['preferredProtocol'] = 'torrent'
): ProwlarrRelease[] =>
  [...releases].sort(
    (a, b) =>
      releaseTier(a, prefer) - releaseTier(b, prefer) ||
      (b.seeders ?? 0) - (a.seeders ?? 0) ||
      a.size - b.size
  );

/** Stage shown while waiting for a song download slot. */
export const WAITING_FOR_SLOT = 'Waiting for another song download to finish';
/** Max results opened for their file lists, best first. */
export const MAX_OPEN = 5;
/** Max artist packs read per search when nothing names the album. */
export const MAX_CATALOGS = 3;

type FetchRelease = NonNullable<SongFetch['release']>;

/** A chosen release with each song's file in it. */
interface ChosenRelease {
  release: ProwlarrRelease;
  files: SongFetchFile[];
  hash: string | null;
}

/** Each wanted song's file via `find`; no file is used for two tracks. */
const pickSongs = <T extends { index: number; path: string; size: number }>(
  files: T[],
  wanted: { song: SongRequest; track: LidarrTrack }[],
  find: (rest: T[], track: LidarrTrack) => T | undefined
): SongFetchFile[] => {
  const picked: SongFetchFile[] = [];
  for (const { song, track } of wanted) {
    const file = find(
      files.filter((f) => !picked.some((p) => p.index === f.index)),
      track
    );
    if (file) {
      picked.push({
        index: file.index,
        path: file.path,
        size: file.size,
        recordingMbid: song.recordingMbid,
        trackId: track.id,
      });
    }
  }
  return picked;
};
/**
 * A download idle this long frees its slot so the next song can start; it
 * is only abandoned at Backfill's stall time.
 */
const IDLE_SLOT_MS = 15 * 60_000;
/** Releases tried before giving up on the songs. */
const MAX_TRIES = 3;
/** Soulseek sharers tried before skipping Soulseek. */
export const MAX_SOULSEEK_TRIES = 5;
/** Songs per album searched on Soulseek each time, one at a time. */
export const MAX_SOULSEEK_SEARCHES = 3;
/** Max wait in a sharer's queue before trying another. */
const SOULSEEK_QUEUE_GIVE_UP_MS = 2 * 60 * 60_000;
/** Max re-requests after slskd restarts mid-download. */
const MAX_SOULSEEK_RESUMES = 5;
/** Retry delay while slskd isn't answering. */
const SOULSEEK_DOWN_WAIT_MS = 30 * 60_000;
/** slskd batch ids of a Soulseek fetch, oldest first. */
const soulseekBatches = (fetch: SongFetch): string[] =>
  (fetch.downloadId ?? '').split(',').filter(Boolean);
/** `tried` entry for a Soulseek sharer. */
const sharerKey = (username: string) => `soulseek:${username}`;
/** Larger than any album worth downloading for a few songs. */
const MAX_RELEASE_BYTES = 4 * 1024 ** 3;
/** Max wait for a magnet's file list from the swarm. */
const METADATA_GIVE_UP_MS = 30 * 60_000;
/** Max wait for Lidarr to import. */
const IMPORT_GIVE_UP_MS = 3 * 60 * 60_000;
/** Max wait for Lidarr to look up the artist and album. */
const LOOKUP_GIVE_UP_MS = 7 * 24 * 60 * 60_000;
/**
 * Waits after each empty search, in order. Indexers come and go, so songs
 * are only given up after about two days of nothing.
 */
export const SEARCH_AGAIN_MS = [1, 3, 6, 12, 24].map(
  (hours) => hours * 60 * 60_000
);
/** Retry delay when Prowlarr or an indexer couldn't answer. */
const SEARCH_SOON_MS = 10 * 60_000;
/** Stage shown while waiting to search again. */
const SEARCHING_AGAIN = 'Nothing found yet; looking again later';
/** How long a fetch may keep erroring before it gives up. */
const STUMBLE_GIVE_UP_MS = 24 * 60 * 60_000;

/**
 * Stage of a failed fetch kept only for its download, which couldn't be
 * removed: tried again each hour, for a week.
 */
const LEFT_BEHIND = 'Its download is still to be removed';
const LEFT_BEHIND_GIVE_UP_MS = 7 * 24 * 60 * 60_000;
/** How often what downloads left behind is looked for. */
const TIDY_EVERY_MS = 60 * 60_000;

/** Statuses of an in-progress fetch. */
export const ACTIVE: SongFetch['status'][] = [
  'queued',
  'searching',
  'downloading',
  'importing',
];

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A release-specific failure; the next release is tried. */
class ReleaseProblem extends Error {}

/** Torrent stage until the songs' files are selected and it starts. */
const CHOOSING = 'Choosing the songs’ files';

/**
 * Whether a download holds a song slot. Releases it once idle for
 * IDLE_SLOT_MS (`idleMs` from its watch) or once the swarm has taken that
 * long to send the file list, so an unseeded one doesn't block the queue.
 */
export const holdsSlot = (
  fetch: Pick<SongFetch, 'stage' | 'startedAt'>,
  idleMs: number,
  now = Date.now()
): boolean =>
  fetch.stage === CHOOSING
    ? !fetch.startedAt || now - fetch.startedAt.getTime() < IDLE_SLOT_MS
    : idleMs < IDLE_SLOT_MS;

/**
 * Request statuses whose songs still proceed: a failed request's other
 * songs carry on.
 */
const UNDER_WAY = [MediaRequestStatus.APPROVED, MediaRequestStatus.FAILED];

const clientById = (id: number | null): DownloadClientSettings => {
  const client = getSettings().downloadClients.find((c) => c.id === id);
  if (!client) throw new Error('The download client was removed from Seerr.');
  return client;
};

/** A song's Lidarr track, by recording id, else by title. */
export const trackOf = (
  tracks: LidarrTrack[],
  song: Pick<SongRequest, 'recordingMbid' | 'title' | 'version'> &
    Partial<Pick<SongRequest, 'filedAsMbid'>>
): LidarrTrack | undefined => {
  const recording = song.filedAsMbid ?? song.recordingMbid;
  const byRecording = tracks.find((t) => t.foreignRecordingId === recording);
  if (byRecording) return byRecording;
  // Another recording's track is never guessed at by its name.
  if (song.filedAsMbid) return undefined;
  const named = normalizeTitle(
    song.version ? `${song.title} (${song.version})` : song.title
  );
  return (
    tracks.find((t) => normalizeTitle(t.title) === named) ??
    (song.version
      ? undefined
      : tracks.find(
          (t) => normalizeTitle(t.title) === normalizeTitle(song.title)
        ))
  );
};

/**
 * Tick order: quick steps first (Lidarr setup, starting a chosen release,
 * tracking downloads and imports), then searches, which take a minute or
 * more and all come due together after an update. Oldest first within each.
 */
export const quickestFirst = <
  T extends Pick<SongFetch, 'id' | 'status' | 'release' | 'files'>,
>(
  fetches: T[]
): T[] => {
  const searches = (fetch: T) =>
    fetch.status === 'searching' && !(fetch.release && fetch.files.length);
  return [...fetches].sort(
    (a, b) => Number(searches(a)) - Number(searches(b)) || a.id - b.id
  );
};

class SongFetcher {
  private ticking = false;

  /** True during a tick, for the job's status. */
  public isRunning(): boolean {
    return this.ticking;
  }

  /** Runs each minute: plans new fetches and advances each. */
  public async tick(): Promise<void> {
    if (this.ticking || !musicReady() || songFetchProblem()) return;
    this.ticking = true;
    try {
      // Hand off singles Lidarr found nothing for before planning.
      await singleFallback.run().catch((e) =>
        logger.warn('Could not check singles Lidarr is looking for', {
          label: LABEL,
          errorMessage: message(e),
        })
      );
      await this.plan();
      await this.linkFinished();
      await this.correctFinished();
      const fetches = await getRepository(SongFetch).find({
        where: { status: In(ACTIVE) },
        order: { id: 'ASC' },
      });
      for (const fetch of quickestFirst(fetches)) {
        try {
          await this.advance(fetch);
          this.troubleSince.delete(fetch.id);
        } catch (e) {
          await this.stumbled(fetch, e);
        }
      }
      this.showDownloads(fetches);
      await this.tidy();
    } finally {
      this.ticking = false;
    }
  }

  private tidiedAt = 0;

  /**
   * Hourly: removes downloads that couldn't be when their songs were done
   * with, and song folders left in slskd.
   */
  private async tidy(now = Date.now()): Promise<void> {
    if (now - this.tidiedAt < TIDY_EVERY_MS) return;
    this.tidiedAt = now;
    const repo = getRepository(SongFetch);
    for (const left of await repo.find({
      where: { status: 'failed', stage: LEFT_BEHIND },
    })) {
      try {
        await this.removeDownload(left);
      } catch (e) {
        if (now - left.createdAt.getTime() < LEFT_BEHIND_GIVE_UP_MS) continue;
        logger.warn('Gave up removing a song download', {
          label: LABEL,
          release: left.release?.title,
          errorMessage: message(e),
        });
      }
      await repo.delete(left.id);
    }
    const soulseek = soulseekOf(getSettings().music);
    if (!soulseek) return;
    const active = await repo.find({ where: { status: In(ACTIVE) } });
    await clearLeftFolders(
      new SlskdAPI(soulseek),
      new Set([
        ...active.flatMap((fetch) => fetch.release?.folder ?? []),
        ...(
          await getRepository(DirectSong).find({
            where: { status: 'downloading' },
          })
        ).flatMap((song) => song.download?.folder ?? []),
      ]),
      now
    ).catch((e) =>
      logger.debug('Could not look for song folders left in slskd', {
        label: LABEL,
        errorMessage: message(e),
      })
    );
  }

  /** For tests: what was left behind is looked for at the next tick. */
  public tidySoon(): void {
    this.tidiedAt = 0;
  }

  /** Removes a fetch's download, or keeps it to be removed later. */
  private async discard(fetch: SongFetch): Promise<void> {
    try {
      await this.removeDownload(fetch);
    } catch (e) {
      logger.warn('Could not remove a song download yet; trying again later', {
        label: LABEL,
        fetchId: fetch.id,
        errorMessage: message(e),
      });
      await getRepository(SongFetch).save(
        new SongFetch({
          albumMbid: fetch.albumMbid,
          albumTitle: fetch.albumTitle,
          artistMbid: fetch.artistMbid,
          artistName: fetch.artistName,
          recordings: [],
          status: 'failed',
          stage: LEFT_BEHIND,
          lidarrId: fetch.lidarrId,
          release: fetch.release,
          files: [],
          tried: [],
          clientId: fetch.clientId,
          downloadId: fetch.downloadId,
          finishedAt: new Date(),
        })
      );
    }
  }

  /** Approved songs to be taken from albums. */
  private async waiting(): Promise<SongRequest[]> {
    return getRepository(SongRequest).find({
      where: {
        status: MediaRequestStatus.APPROVED,
        singleMbid: IsNull(),
        sourceAlbumMbid: Not(IsNull()),
        request: { status: In(UNDER_WAY) },
      },
      relations: { request: { media: true } },
    });
  }

  /** Creates one fetch per album with waiting songs. */
  private async plan(): Promise<void> {
    const songs = await this.waiting();
    if (!songs.length) return;
    // Songs in an active or done fetch (awaiting the music scans) are taken.
    const active = await getRepository(SongFetch).find({
      where: { status: In([...ACTIVE, 'done']) },
    });
    // When each song was last taken from each album; Infinity while under way.
    const taken = new Map<string, number>();
    for (const fetch of active) {
      const at =
        fetch.status === 'done'
          ? (fetch.finishedAt ?? fetch.updatedAt).getTime()
          : Infinity;
      for (const id of fetch.recordings) {
        const key = `${fetch.albumMbid}:${id}`;
        taken.set(key, Math.max(taken.get(key) ?? 0, at));
      }
    }
    const byAlbum = new Map<string, SongRequest[]>();
    for (const song of songs) {
      const key = song.sourceAlbumMbid as string;
      // Asked for again since: what was taken then is gone, so fetch it anew.
      const takenAt = taken.get(`${key}:${song.recordingMbid}`);
      if (takenAt !== undefined && song.createdAt.getTime() <= takenAt) {
        continue;
      }
      byAlbum.set(key, [...(byAlbum.get(key) ?? []), song]);
    }
    for (const [albumMbid, list] of byAlbum) {
      // One fetch per album: a second would re-download it or grab the
      // first's download for a failed release. Add songs to one that hasn't
      // chosen a release yet; otherwise wait for it to finish.
      const under = active.find(
        (fetch) => fetch.albumMbid === albumMbid && fetch.status !== 'done'
      );
      if (under) {
        if (
          under.status === 'queued' ||
          (under.status === 'searching' && !under.release)
        ) {
          under.recordings = [
            ...new Set([
              ...under.recordings,
              ...list.map((song) => song.recordingMbid),
            ]),
          ];
          await getRepository(SongFetch).update(under.id, {
            recordings: under.recordings,
          });
        }
        continue;
      }
      const { request } = list[0];
      const media = request.media;
      const server = this.lidarrOf(request.serverId);
      if (!server || !media?.foreignId) {
        await this.failSongs(
          list,
          server
            ? 'The song’s artist is unknown.'
            : 'No Lidarr server is set up for music.'
        );
        continue;
      }
      await getRepository(SongFetch).save(
        new SongFetch({
          albumMbid,
          albumTitle: list[0].sourceAlbumTitle ?? albumMbid,
          artistMbid: media.foreignId,
          artistName: media.foreignTitle || media.foreignId,
          recordings: [...new Set(list.map((song) => song.recordingMbid))],
          status: 'queued',
          stage: 'Waiting to start',
          lidarrId: server.id,
          files: [],
          tried: [],
        })
      );
      logger.info('Taking songs from an album', {
        label: LABEL,
        album: albumMbid,
        songs: list.length,
      });
    }
  }

  private lidarrOf(serverId?: number | null): LidarrSettings | undefined {
    const servers = getSettings().lidarr;
    return (
      servers.find((s) => serverId != null && s.id === serverId) ??
      servers.find((s) => s.isDefault)
    );
  }

  private lidarr(fetch: SongFetch): LidarrAPI {
    const server = getSettings().lidarr.find((s) => s.id === fetch.lidarrId);
    if (!server) throw new Error('Its Lidarr server was removed from Seerr.');
    return lidarrApi(server);
  }

  /** Tracks of the release the songs are imported into. */
  private tracksOf(
    lidarr: LidarrAPI,
    fetch: SongFetch
  ): Promise<LidarrTrack[]> {
    return fetch.lidarrReleaseId
      ? lidarr.getReleaseTracks(fetch.lidarrReleaseId)
      : lidarr.getTracks(fetch.lidarrAlbumId!);
  }

  /**
   * The fetch's songs still approved, each by its own status, so one failing
   * doesn't stop the others.
   */
  private async songsOf(fetch: SongFetch): Promise<SongRequest[]> {
    if (!fetch.recordings.length) return [];
    return getRepository(SongRequest).find({
      where: {
        recordingMbid: In(fetch.recordings),
        sourceAlbumMbid: fetch.albumMbid,
        status: MediaRequestStatus.APPROVED,
        request: { status: In(UNDER_WAY) },
      },
      relations: { request: { media: true } },
    });
  }

  private async advance(fetch: SongFetch): Promise<void> {
    const songs = await this.songsOf(fetch);
    if (!songs.length) {
      await this.discard(fetch);
      // Scans can complete its songs before it ends (while Lidarr imports).
      const finished = fetch.recordings.length
        ? await getRepository(SongRequest).count({
            where: {
              recordingMbid: In(fetch.recordings),
              sourceAlbumMbid: fetch.albumMbid,
              status: MediaRequestStatus.COMPLETED,
            },
          })
        : 0;
      await this.end(
        fetch,
        finished ? 'done' : 'failed',
        finished
          ? null
          : 'Its songs are no longer asked for: declined, removed or failed.'
      );
      return;
    }
    if (
      fetch.status === 'queued' &&
      Date.now() - fetch.createdAt.getTime() > LOOKUP_GIVE_UP_MS
    ) {
      await this.failSongs(
        songs,
        `Lidarr couldn’t look up ${fetch.albumTitle} for a week. Retry later.`,
        fetch
      );
      await this.end(fetch, 'failed', 'Lidarr could not look up the album.');
      return;
    }
    switch (fetch.status) {
      case 'queued':
        await this.prepare(fetch, songs);
        return;
      case 'searching':
        // Release chosen; waiting for a download slot or the indexer.
        if (fetch.release && fetch.files.length) {
          await this.start(fetch);
          return;
        }
        // Last search found nothing; wait for searchAgainAt.
        if (fetch.searchAgainAt && fetch.searchAgainAt.getTime() > Date.now()) {
          return;
        }
        await this.search(fetch, songs);
        return;
      case 'downloading':
        await this.follow(fetch, songs);
        return;
      case 'importing':
        await this.followImport(fetch, songs);
        return;
    }
  }

  /**
   * Ensures Lidarr has the artist and the album (unmonitored) and maps each
   * song to a track. Songs already on file are left to the music scans.
   */
  private async prepare(fetch: SongFetch, songs: SongRequest[]): Promise<void> {
    const lidarr = this.lidarr(fetch);
    const server = getSettings().lidarr.find((s) => s.id === fetch.lidarrId)!;
    let artist = await lidarr.getArtistByMbid(fetch.artistMbid);
    if (!artist) {
      const found = await lidarr.lookupArtist(fetch.artistMbid);
      if (!found) {
        fetch.stage = 'Waiting for Lidarr to look up the artist';
        await getRepository(SongFetch).save(fetch);
        return;
      }
      const request = songs[0].request;
      artist = await lidarr.addArtist(found, {
        qualityProfileId: request.profileId || server.activeProfileId,
        metadataProfileId:
          request.metadataProfileId || server.activeMetadataProfileId,
        rootFolderPath: request.rootFolder || server.activeDirectory,
        tags: [...(request.tags ?? server.tags ?? [])],
        monitored: true,
        monitorNewItems: 'none',
        addOptions: { monitor: 'none', searchForMissingAlbums: false },
      });
      logger.info('Added an artist to take songs from their album', {
        label: LABEL,
        artist: fetch.artistMbid,
      });
      // Lidarr lists the artist's albums itself, maybe including this one;
      // look for it next tick instead of adding a duplicate.
      fetch.lidarrArtistId = artist.id;
      fetch.stage = 'Waiting for Lidarr to list the artist’s albums';
      await getRepository(SongFetch).save(fetch);
      return;
    }
    fetch.lidarrArtistId = artist.id;
    await this.linkArtist(songs[0].request, server, artist);

    let album: LidarrAlbum | undefined =
      (await lidarr.getAlbums({ artistId: artist.id })).find(
        (a) => a.foreignAlbumId === fetch.albumMbid
      ) ??
      // Lidarr keeps each album once, under its first credited artist (e.g.
      // a duet), so use it there.
      (await lidarr.findAlbum(fetch.albumMbid));
    if (!album) {
      const found = await lidarr.lookupAlbum(fetch.albumMbid);
      if (!found) {
        fetch.stage = 'Waiting for Lidarr to look up the album';
        await getRepository(SongFetch).save(fetch);
        return;
      }
      album = await lidarr.addAlbum(found, {
        artist,
        searchForNewAlbum: false,
        monitored: false,
      });
    }
    fetch.lidarrAlbumId = album.id;
    await this.keepAlbumRow(fetch, album, songs[0].request);

    const release = await releaseForSongs(
      lidarr,
      album.id,
      songs.map((song) => song.filedAsMbid ?? song.recordingMbid)
    );
    if (!release) {
      fetch.stage = 'Waiting for Lidarr to list the album’s releases';
      await getRepository(SongFetch).save(fetch);
      return;
    }
    fetch.lidarrReleaseId = release.id;

    const tracks = await lidarr.getReleaseTracks(release.id);
    if (!tracks.length) {
      fetch.stage = 'Waiting for Lidarr to list the album’s tracks';
      await getRepository(SongFetch).save(fetch);
      return;
    }
    // Not on Lidarr's edition (can't switch editions while it has files):
    // move to the artist's next album with the song, else its single.
    const unknown = songs.filter((song) => !trackOf(tracks, song));
    if (unknown.length) {
      await this.toNextAlbum(
        fetch,
        unknown,
        `Lidarr’s ${fetch.albumTitle} has no “${unknown[0].title}”.`
      );
    }
    await this.keepTheirs(fetch, songs, tracks);
    // Songs already on file are left to the scans.
    const wanted = songs.filter((song) => {
      const track = trackOf(tracks, song);
      return track && !track.hasFile;
    });
    if (!wanted.length) {
      await this.endWithout(fetch);
      return;
    }
    fetch.status = 'searching';
    fetch.stage = 'Searching for the album';
    await getRepository(SongFetch).save(fetch);
    await this.search(fetch, wanted);
  }

  /**
   * Fails songs to be imported as another recording's track once Lidarr has
   * a file for it: that recording's file is never replaced, nor taken for
   * the song.
   */
  private async keepTheirs(
    fetch: SongFetch,
    songs: SongRequest[],
    tracks: LidarrTrack[]
  ): Promise<void> {
    const held = songs.filter(
      (song) => song.filedAsMbid && trackOf(tracks, song)?.hasFile
    );
    if (!held.length) return;
    await this.failSongs(
      held,
      `Lidarr already has another version of “${held[0].title}” where this one would go.`,
      fetch
    );
  }

  /** Ends a fetch left with nothing to download. */
  private async endWithout(fetch: SongFetch): Promise<void> {
    await (fetch.recordings.length
      ? this.end(fetch, 'done', null)
      : this.end(fetch, 'failed', 'None of its songs could be taken.'));
  }

  /**
   * Links the artist's media row to this Lidarr, as sending an album would,
   * so the music scans follow the album. Keeps an existing link.
   */
  private async linkArtist(
    request: MediaRequest,
    server: Pick<LidarrSettings, 'id'>,
    artist: Pick<LidarrArtist, 'id' | 'foreignArtistId'>
  ): Promise<void> {
    const media = request.media;
    if (!media?.id || media.externalServiceId != null) return;
    await getRepository(Media).update(media.id, {
      serviceId: server.id,
      externalServiceId: artist.id,
      externalServiceSlug: artist.foreignArtistId || media.foreignId,
    });
    media.serviceId = server.id;
    media.externalServiceId = artist.id;
  }

  /**
   * Repairs done fetches whose artist isn't linked to Lidarr: their songs
   * would wait on scans that never check the album. Finished ones are also
   * linked so the artist page reaches Lidarr.
   */
  private async linkFinished(): Promise<void> {
    const finished = await getRepository(SongFetch).find({
      where: { status: 'done', lidarrArtistId: Not(IsNull()) },
      order: { id: 'DESC' },
      take: 50,
    });
    for (const fetch of finished) {
      if (!fetch.recordings.length) continue;
      const song = await getRepository(SongRequest).findOne({
        where: {
          recordingMbid: In(fetch.recordings),
          sourceAlbumMbid: fetch.albumMbid,
          request: { status: Not(MediaRequestStatus.DECLINED) },
        },
        relations: { request: { media: true } },
      });
      if (song?.request) {
        await this.linkArtist(
          song.request,
          { id: fetch.lidarrId },
          { id: fetch.lidarrArtistId!, foreignArtistId: fetch.artistMbid }
        );
      }
    }
  }

  /**
   * Repairs albums songs were taken from that are marked fully available:
   * they're only partly available until Lidarr has every track, whatever
   * the server shows. Lidarr is asked once per album.
   */
  private async correctFinished(): Promise<void> {
    const finished = await getRepository(SongFetch).find({
      where: { status: 'done', lidarrAlbumId: Not(IsNull()) },
      order: { id: 'DESC' },
      take: 50,
    });
    const artists = new Set<number>();
    for (const fetch of finished) {
      const row = await getRepository(MusicAlbum).findOne({
        select: {
          id: true,
          mediaId: true,
          status: true,
          trackCount: true,
          trackFileCount: true,
        },
        where: { mbId: fetch.albumMbid },
      });
      // Once counts are stored, the music scans own the status.
      if (
        row?.status !== MediaStatus.AVAILABLE ||
        (row.trackCount != null && row.trackFileCount != null)
      ) {
        continue;
      }
      try {
        const album = await this.lidarr(fetch).getAlbum(fetch.lidarrAlbumId!);
        const files = album.statistics?.trackFileCount ?? 0;
        const tracks = Math.max(
          album.statistics?.trackCount ?? 0,
          album.statistics?.totalTrackCount ?? 0
        );
        const changes: Partial<MusicAlbum> = {
          trackCount: tracks,
          trackFileCount: files,
        };
        if (files > 0 && files < tracks) {
          changes.status = MediaStatus.PARTIALLY_AVAILABLE;
          artists.add(row.mediaId);
        }
        await getRepository(MusicAlbum).update(row.id, changes);
      } catch (e) {
        // The next run retries.
        logger.debug('Could not check an album songs were taken from', {
          label: LABEL,
          album: fetch.albumTitle,
          errorMessage: e instanceof Error ? e.message : String(e),
        });
      }
    }
    if (artists.size) await refreshArtists(artists);
  }

  /**
   * Stores the album row with Lidarr's id so the scans follow it and can
   * complete the songs. Not requested, so it stays unknown until scanned.
   */
  private async keepAlbumRow(
    fetch: SongFetch,
    album: LidarrAlbum,
    request: MediaRequest
  ): Promise<void> {
    const albums = getRepository(MusicAlbum);
    const row = await albums.findOne({
      where: { mediaId: request.media.id, mbId: fetch.albumMbid },
    });
    if (row) {
      if (row.lidarrAlbumId !== album.id) {
        await albums.update(row.id, { lidarrAlbumId: album.id });
      }
      return;
    }
    await albums.insert(
      new MusicAlbum({
        mediaId: request.media.id,
        mbId: fetch.albumMbid,
        title: fetch.albumTitle,
        primaryType: album.albumType ?? 'Album',
        secondaryTypes: album.secondaryTypes ?? [],
        releaseDate: null,
        status: MediaStatus.UNKNOWN,
        lidarrAlbumId: album.id,
      })
    );
  }

  /**
   * Searches for a release named as the album with a file per song. The
   * best of a few opened is downloaded; with none, the songs fail.
   */
  private async search(fetch: SongFetch, songs: SongRequest[]): Promise<void> {
    const lidarr = this.lidarr(fetch);
    const tracks = await this.tracksOf(lidarr, fetch);
    await this.keepTheirs(fetch, songs, tracks);
    const open = songs
      .map((song) => ({ song, track: trackOf(tracks, song) }))
      .filter(
        (w): w is { song: SongRequest; track: LidarrTrack } =>
          !!w.track && !w.track.hasFile
      );
    if (!open.length) {
      await this.endWithout(fetch);
      return;
    }
    // Songs imported as another recording's track come from Soulseek alone,
    // after the album's own songs: left out here, they are planned again.
    const wanted = open.filter(({ song }) => !song.filedAsMbid);
    if (!wanted.length) {
      await this.searchByLength(fetch, open);
      return;
    }
    if (wanted.length < open.length) {
      const own = new Set(wanted.map(({ song }) => song.recordingMbid));
      fetch.recordings = fetch.recordings.filter((id) => own.has(id));
    }
    const prowlarr = new ProwlarrAPI(getSettings().backfill.prowlarr);
    // Only music indexers that aren't resting, since a search waits on
    // every indexer it asks. All of them if Prowlarr doesn't answer.
    const indexerIds = await prowlarr.musicIndexerIds().catch((e) => {
      logger.debug('Could not read Prowlarr’s indexers', {
        label: LABEL,
        errorMessage: message(e),
      });
      return undefined;
    });
    if (indexerIds && !indexerIds.length) {
      throw new Error('No indexer in Prowlarr with music is answering.');
    }
    const found = new Map<string, ProwlarrRelease>();
    let searchError: unknown;
    for (const term of [
      `${fetch.artistName} ${fetch.albumTitle}`,
      fetch.albumTitle,
    ]) {
      try {
        for (const release of await indexerLimits.guard(
          PROWLARR,
          'search',
          () =>
            prowlarr.search(term, { categories: AUDIO_CATEGORIES, indexerIds })
        )) {
          found.set(release.infoHash?.toLowerCase() || release.guid, release);
        }
      } catch (e) {
        if (e instanceof IndexerLimitReached) {
          fetch.stage = e.message;
          await getRepository(SongFetch).save(fetch);
          return;
        }
        // A timeout isn't a miss; the other term may still find it.
        searchError = e;
        continue;
      }
      if (found.size >= MAX_OPEN) break;
    }

    // Follow Lidarr's delay profile for the artist: preferred protocol,
    // none it disables. Torrents first if unknown.
    const profile = await Promise.all([
      lidarr.getDelayProfiles(),
      fetch.lidarrArtistId
        ? lidarr.getArtistByMbid(fetch.artistMbid)
        : Promise.resolve(undefined),
    ])
      .then(([profiles, artist]) =>
        delayProfileFor(profiles, artist?.tags ?? [])
      )
      .catch((e) => {
        logger.debug('Could not read Lidarr’s delay profiles', {
          label: LABEL,
          errorMessage: message(e),
        });
        return undefined;
      });
    const prefer = profile?.preferredProtocol ?? 'torrent';
    const usable = rankReleases(
      [...found.values()].filter(
        (release) =>
          !!clientFor(release.protocol) &&
          (release.protocol === 'torrent'
            ? profile?.enableTorrent !== false
            : profile?.enableUsenet !== false) &&
          release.size <= MAX_RELEASE_BYTES &&
          !fetch.tried.includes(release.guid) &&
          !fetch.tried.includes(`hash:${release.infoHash?.toLowerCase()}`) &&
          namesAlbum(release.title, fetch.albumTitle, fetch.artistName)
      ),
      prefer
    ).slice(0, MAX_OPEN);

    // A failed search may have missed it: retry soon without counting a
    // search.
    if (!usable.length && searchError) {
      await this.searchSoon(
        fetch,
        `Prowlarr didn’t answer: ${message(searchError)}`
      );
      return;
    }

    let best: ChosenRelease | undefined;
    // A Usenet post with packed or renamed files: songs are matched by name
    // only after download.
    let packedRelease: ProwlarrRelease | undefined;
    // An indexer at its download limit: skip its releases this time.
    let limited: IndexerLimitReached | undefined;
    // Releases whose file lists were read, for logging a miss.
    const opened: string[] = [];
    for (const release of usable) {
      // Unseeded torrents only when nothing better was found.
      if (releaseTier(release, prefer) === 2 && (best || packedRelease)) break;
      try {
        const { files, infoHash, packed } = await backfill.filesOf(release);
        if (packed) {
          if (release.protocol === 'usenet') packedRelease ??= release;
          continue;
        }
        opened.push(release.title);
        const picked = pickSongs(files, wanted, (rest, track) =>
          fileForTrack(rest, track.title, fetch.artistName)
        );
        if (picked.length > (best?.files.length ?? 0)) {
          best = { release, files: picked, hash: infoHash };
        }
        if (picked.length === wanted.length) break;
      } catch (e) {
        if (e instanceof IndexerLimitReached) {
          limited ??= e;
          continue;
        }
        logger.debug('Could not read a release of an album', {
          label: LABEL,
          release: release.title,
          errorMessage: message(e),
        });
      }
    }

    // No album release has the songs: try Soulseek file by file.
    let shared: { release: FetchRelease; files: SongFetchFile[] } | undefined;
    let soulseekDown = false;
    if (!best && !packedRelease && !limited) {
      const sharing = await this.fromSoulseek(fetch, wanted);
      soulseekDown = sharing === 'unreachable';
      shared = sharing === 'unreachable' ? undefined : sharing;
    }

    // No sharer: try an artist pack (discography, collection), how smaller
    // artists are mostly shared. Only the songs' files are taken.
    if (!best && !shared && !packedRelease && !limited) {
      const catalog = await this.fromCatalog(
        fetch,
        wanted,
        prowlarr,
        indexerIds,
        profile,
        prefer,
        opened
      );
      if (catalog === 'limited') {
        await this.searchSoon(fetch, 'An indexer is waiting out its limit');
        return;
      }
      best = catalog;
    }

    if (!best && !shared && packedRelease) {
      best = {
        release: packedRelease,
        files: wanted.map(({ song, track }, index) => ({
          index,
          path: '',
          size: 0,
          recordingMbid: song.recordingMbid,
          trackId: track.id,
        })),
        hash: null,
      };
    }

    const needed = wanted.map((w) => w.song);
    // A resting indexer may have it: retry soon without counting a search.
    if (!best && !shared && limited) {
      await this.searchSoon(fetch, limited.message);
      return;
    }
    // slskd being down isn't a miss either: retry once it's back.
    if (!best && !shared && soulseekDown) {
      await this.searchSoon(
        fetch,
        'slskd isn’t answering',
        SOULSEEK_DOWN_WAIT_MS
      );
      return;
    }
    if (!best && !shared && opened.length) {
      logger.info('No release found has the songs by name', {
        label: LABEL,
        fetchId: fetch.id,
        album: fetch.albumTitle,
        songs: wanted.map((w) => w.track.title),
        releases: opened.slice(0, 5),
      });
    }
    if (!best && !shared) {
      await this.nothingFound(
        fetch,
        needed,
        `No release of ${fetch.albumTitle} with “${needed[0].title}” was found.`
      );
      return;
    }
    if (shared) {
      await this.take(fetch, needed, shared.release, shared.files);
      return;
    }
    const { release, hash, files } = best!;
    await this.take(
      fetch,
      needed,
      {
        guid: release.guid,
        title: release.title,
        indexer: release.indexer,
        indexerId: release.indexerId,
        protocol: release.protocol,
        size: release.size,
        downloadUrl: release.downloadUrl,
        magnetUrl: release.magnetUrl,
        infoHash: hash ?? release.infoHash?.toLowerCase(),
      },
      files
    );
  }

  /**
   * Searches Soulseek for songs to be imported as another recording's track
   * (see standIn), told apart from it by their own length.
   */
  private async searchByLength(
    fetch: SongFetch,
    wanted: { song: SongRequest; track: LidarrTrack }[]
  ): Promise<void> {
    const songs = wanted.map(({ song }) => song);
    const shared = await this.fromSoulseek(
      fetch,
      wanted.map(({ song, track }) => ({
        song,
        track: {
          ...track,
          title: song.version ? `${song.title} (${song.version})` : song.title,
          duration: song.length ?? undefined,
        },
      })),
      { byLength: true }
    );
    if (shared === 'unreachable') {
      await this.searchSoon(
        fetch,
        'slskd isn’t answering',
        SOULSEEK_DOWN_WAIT_MS
      );
      return;
    }
    if (!shared) {
      await this.nothingFound(
        fetch,
        songs,
        `Nobody on Soulseek shares this version of “${songs[0].title}”.`
      );
      return;
    }
    await this.take(fetch, songs, shared.release, shared.files);
  }

  /** Searches again later, or fails the songs once that was done enough. */
  private async nothingFound(
    fetch: SongFetch,
    songs: SongRequest[],
    reason: string
  ): Promise<void> {
    const wait = SEARCH_AGAIN_MS[fetch.searches ?? 0];
    if (wait !== undefined) {
      fetch.searches = (fetch.searches ?? 0) + 1;
      fetch.searchAgainAt = new Date(Date.now() + wait);
      fetch.stage = SEARCHING_AGAIN;
      await getRepository(SongFetch).save(fetch);
      logger.info('No release with the songs yet; looking again later', {
        label: LABEL,
        fetchId: fetch.id,
        album: fetch.albumTitle,
        searches: fetch.searches,
        searchAgainAt: fetch.searchAgainAt.toISOString(),
      });
      return;
    }
    await this.failSongs(songs, reason, fetch);
    await this.end(fetch, 'failed', 'No release with the songs was found.');
  }

  /** Downloads the songs' files from the release chosen. */
  private async take(
    fetch: SongFetch,
    needed: SongRequest[],
    release: FetchRelease,
    files: SongFetchFile[]
  ): Promise<void> {
    // Songs missing from the chosen release are dropped from this fetch
    // and searched again on their own once it's done.
    const missed = new Set(
      needed
        .filter(
          (song) =>
            !files.some((file) => file.recordingMbid === song.recordingMbid)
        )
        .map((song) => song.recordingMbid)
    );
    if (missed.size) {
      fetch.recordings = fetch.recordings.filter((id) => !missed.has(id));
    }
    fetch.searchAgainAt = null;
    fetch.release = release;
    fetch.files = files;
    await this.start(fetch);
  }

  /**
   * Finds the songs from a Soulseek sharer, when configured: searches the
   * first few songs by artist and title and picks the best sharer (see
   * soulseekSongs). Skips tried sharers, and Soulseek after
   * MAX_SOULSEEK_TRIES. Returns 'unreachable' when no search succeeded.
   */
  private async fromSoulseek(
    fetch: SongFetch,
    wanted: { song: SongRequest; track: LidarrTrack }[],
    { byLength = false }: { byLength?: boolean } = {}
  ): Promise<
    | { release: FetchRelease; files: SongFetchFile[] }
    | 'unreachable'
    | undefined
  > {
    const soulseek = soulseekOf(getSettings().music);
    if (!soulseek) return undefined;
    const tried = new Set(
      fetch.tried
        .filter((key) => key.startsWith(sharerKey('')))
        .map((key) => key.slice(sharerKey('').length))
    );
    if (tried.size >= MAX_SOULSEEK_TRIES) return undefined;
    const api = new SlskdAPI(soulseek);
    const answers: SlskdResponse[][] = [];
    for (const { track } of wanted.slice(0, MAX_SOULSEEK_SEARCHES)) {
      try {
        answers.push(
          await api.search(soulseekQuery(fetch.artistName, track.title))
        );
      } catch (e) {
        logger.debug('Could not search Soulseek', {
          label: LABEL,
          fetchId: fetch.id,
          errorMessage: message(e),
        });
        if (!answers.length) return 'unreachable';
        break;
      }
    }
    if (!answers.length) return undefined;
    const choice = chooseSharer(
      mergeResponses(answers),
      wanted,
      fetch.albumTitle,
      fetch.artistName,
      tried,
      { byLength }
    );
    if (!choice) {
      logger.info('No Soulseek sharer has the songs by name', {
        label: LABEL,
        fetchId: fetch.id,
        album: fetch.albumTitle,
        songs: wanted.map((w) => w.track.title),
      });
      return undefined;
    }
    logger.info('Taking songs from a Soulseek sharer', {
      label: LABEL,
      fetchId: fetch.id,
      album: fetch.albumTitle,
      folder: choice.folder,
      songs: choice.files.length,
    });
    const folders = choice.folder.replace(/\\/g, '/').split('/');
    return {
      release: {
        guid: sharerKey(choice.username),
        title: folders.slice(-2).join(' / ') || choice.folder,
        indexer: 'Soulseek',
        indexerId: 0,
        protocol: 'soulseek',
        size: choice.files.reduce((n, f) => n + f.size, 0),
        username: choice.username,
      },
      files: choice.files,
    };
  }

  /**
   * Searches the artist's name for other releases the delay profile allows:
   * first artist packs (discography, collection), then, with the AI fallback
   * on, the releases it picks. Songs are matched by file name, album folder
   * first. Packed Usenet posts are skipped, since the whole release would
   * download.
   */
  private async fromCatalog(
    fetch: SongFetch,
    wanted: { song: SongRequest; track: LidarrTrack }[],
    prowlarr: ProwlarrAPI,
    indexerIds: number[] | undefined,
    profile: LidarrDelayProfile | undefined,
    prefer: LidarrDelayProfile['preferredProtocol'],
    opened: string[]
  ): Promise<ChosenRelease | 'limited' | undefined> {
    let releases: ProwlarrRelease[];
    try {
      releases = await indexerLimits.guard(PROWLARR, 'search', () =>
        prowlarr.search(fetch.artistName, {
          categories: AUDIO_CATEGORIES,
          indexerIds,
        })
      );
    } catch (e) {
      if (e instanceof IndexerLimitReached) return 'limited';
      logger.debug('Could not search for the artist’s releases', {
        label: LABEL,
        fetchId: fetch.id,
        errorMessage: message(e),
      });
      return undefined;
    }
    const allowed = rankReleases(
      releases.filter(
        (release) =>
          !!clientFor(release.protocol) &&
          (release.protocol === 'torrent'
            ? profile?.enableTorrent !== false
            : profile?.enableUsenet !== false) &&
          !fetch.tried.includes(release.guid) &&
          !fetch.tried.includes(`hash:${release.infoHash?.toLowerCase()}`) &&
          namesArtist(release.title, fetch.artistName)
      ),
      prefer
    );
    const packs = allowed.filter((release) =>
      namesCatalog(release.title, fetch.artistName)
    );
    const fromPack = await this.readReleases(
      fetch,
      wanted,
      packs.slice(0, MAX_CATALOGS),
      prefer,
      opened
    );
    if (fromPack.best) {
      logger.info('Taking songs from a pack of the artist’s releases', {
        label: LABEL,
        fetchId: fetch.id,
        album: fetch.albumTitle,
        release: fromPack.best.release.title,
        songs: fromPack.best.files.length,
      });
      return fromPack.best;
    }

    const ask = aiSongSources(await owner());
    const others = allowed.filter(
      (release) =>
        !packs.includes(release) &&
        !opened.includes(release.title) &&
        release.size <= MAX_RELEASE_BYTES &&
        // Other versions' files can be named like the songs (live albums).
        !namesOtherVersion(
          release.title,
          fetch.albumTitle,
          fetch.artistName,
          ...wanted.map((w) => w.track.title)
        )
    );
    if (!ask || !others.length) {
      return fromPack.limited ? 'limited' : undefined;
    }
    let named: SongSourceAnswer;
    try {
      named = await ask({
        artist: fetch.artistName,
        songs: wanted.map((w) => w.track.title),
        album: fetch.albumTitle,
        releases: others,
      });
    } catch (e) {
      logger.debug(
        'Backfill’s second opinion could not say where the songs are',
        {
          label: LABEL,
          fetchId: fetch.id,
          errorMessage: message(e),
        }
      );
      return fromPack.limited ? 'limited' : undefined;
    }
    const fromNamed = await this.readReleases(
      fetch,
      wanted,
      named.releases,
      prefer,
      opened
    );
    if (fromNamed.best) {
      logger.info(
        'Taking songs from a release Backfill’s second opinion named',
        {
          label: LABEL,
          fetchId: fetch.id,
          album: fetch.albumTitle,
          release: fromNamed.best.release.title,
          why: named.why,
          songs: fromNamed.best.files.length,
        }
      );
      return fromNamed.best;
    }
    return fromPack.limited || fromNamed.limited ? 'limited' : undefined;
  }

  /**
   * The release with the most songs, matched by name (album folder first,
   * never another version's), best seeded first; unseeded torrents only
   * when nothing else has them.
   */
  private async readReleases(
    fetch: SongFetch,
    wanted: { song: SongRequest; track: LidarrTrack }[],
    releases: ProwlarrRelease[],
    prefer: LidarrDelayProfile['preferredProtocol'],
    opened: string[]
  ): Promise<{ best?: ChosenRelease; limited: boolean }> {
    let best: ChosenRelease | undefined;
    let limited = false;
    for (const release of releases) {
      if (releaseTier(release, prefer) === 2 && best) break;
      try {
        const { files, infoHash, packed } = await backfill.filesOf(release);
        if (packed) continue;
        opened.push(release.title);
        const picked = pickSongs(files, wanted, (rest, track) =>
          fileInCatalog(rest, track.title, fetch.albumTitle, fetch.artistName)
        );
        if (picked.length > (best?.files.length ?? 0)) {
          best = { release, files: picked, hash: infoHash };
        }
        if (picked.length === wanted.length) break;
      } catch (e) {
        if (e instanceof IndexerLimitReached) {
          limited = true;
          continue;
        }
        logger.debug('Could not read a release of the artist’s', {
          label: LABEL,
          release: release.title,
          errorMessage: message(e),
        });
      }
    }
    return { best, limited };
  }

  /**
   * Moves songs this album can't provide to the artist's next album with the
   * recording, in selection order (never back to a tried one). Fails them
   * when none is left.
   */
  private async toNextAlbum(
    fetch: SongFetch,
    songs: SongRequest[],
    reason: string
  ): Promise<void> {
    const failing: SongRequest[] = [];
    // All looked up first: MusicBrainz not answering says nothing about other
    // albums, so it's left to be tried again (see stumbled), with no song
    // moved yet.
    const recordings = new Map<number, MbRecording | null>();
    for (const song of songs) {
      recordings.set(
        song.id,
        await musicBrainz().getRecording(song.recordingMbid, 'background')
      );
    }
    for (const song of songs) {
      const recording = recordings.get(song.id);
      const version = recording ? toVersion(recording) : null;
      const albums = version ? albumsFor(version) : [];
      const single = version ? singleFor(version) : null;
      const at = albums.findIndex((album) => album.mbId === fetch.albumMbid);
      // After the last album comes its single, then nothing.
      const next =
        single?.mbId === fetch.albumMbid
          ? undefined
          : (albums[at + 1] ?? (at >= 0 ? single : undefined));
      if (!next || next.mbId === fetch.albumMbid) {
        failing.push(song);
        continue;
      }
      await getRepository(SongRequest).update(song.id, {
        sourceAlbumMbid: next.mbId,
        sourceAlbumTitle: next.title,
      });
      await songSourceWanted([next.mbId]);
      fetch.recordings = fetch.recordings.filter(
        (id) => id !== song.recordingMbid
      );
      logger.info('Taking a song from another album with it', {
        label: LABEL,
        song: song.title,
        from: fetch.albumTitle,
        album: next.title,
      });
    }
    if (failing.length) await this.failSongs(failing, reason, fetch);
    await getRepository(SongFetch).update(fetch.id, {
      recordings: fetch.recordings,
    });
  }

  /**
   * Retries in a few minutes without counting a search: an unanswered
   * Prowlarr or indexer says nothing about availability.
   */
  private async searchSoon(
    fetch: SongFetch,
    why: string,
    wait = SEARCH_SOON_MS
  ): Promise<void> {
    fetch.searchAgainAt = new Date(Date.now() + wait);
    fetch.stage = `${SEARCHING_SOON}: ${why}`.slice(0, 250);
    await getRepository(SongFetch).save(fetch);
  }

  /** Starts the download via Backfill's client or slskd once a slot is free. */
  private async start(fetch: SongFetch): Promise<void> {
    const release = fetch.release!;
    const client =
      release.protocol === 'soulseek' ? undefined : clientFor(release.protocol);
    if (release.protocol !== 'soulseek' && !client) {
      throw new Error(
        `No ${release.protocol === 'torrent' ? 'torrent' : 'Usenet'} client is chosen in Settings → Backfill.`
      );
    }
    const downloading = await getRepository(SongFetch).find({
      select: { id: true, stage: true, startedAt: true },
      where: { id: Not(fetch.id), status: 'downloading' },
    });
    const running = downloading.filter((other) =>
      holdsSlot(other, this.watch.idleFor(other.id))
    );
    if (running.length >= getSettings().backfill.maxMusicJobs) {
      fetch.stage = WAITING_FOR_SLOT;
      await getRepository(SongFetch).save(fetch);
      return;
    }
    if (release.protocol === 'soulseek' || !client) {
      await this.startSoulseek(fetch);
      return;
    }
    const protocol = release.protocol;
    const category = getSettings().backfill.category;
    let fetched: FetchedRelease;
    try {
      fetched = await indexerLimits.guard(
        { id: release.indexerId, name: release.indexer },
        'download',
        () =>
          new ProwlarrAPI(getSettings().backfill.prowlarr).fetchRelease(
            {
              ...release,
              protocol,
              infoHash: release.infoHash,
            },
            { indexerOrigins: arrIndexerOrigins }
          )
      );
    } catch (e) {
      if (e instanceof IndexerLimitReached) {
        fetch.stage = e.message;
        await getRepository(SongFetch).save(fetch);
        return;
      }
      throw new ReleaseProblem(`${release.indexer}: ${message(e)}`);
    }
    fetch.clientId = client.id;
    if (release.protocol === 'torrent') {
      const torrents = torrentClientFor(client);
      if (fetched.kind === 'nzb') {
        throw new ReleaseProblem('Expected a torrent, got an NZB.');
      }
      const hash =
        fetched.kind === 'torrent'
          ? parseTorrent(fetched.data).infoHash
          : magnetHash(fetched.uri);
      if (!hash) throw new ReleaseProblem('The torrent has no info hash.');
      if (await torrents.findTorrent(hash)) {
        throw new ReleaseProblem(`The torrent is already in ${client.name}.`);
      }
      await torrents.ensureCategory(category);
      await torrents.addTorrent(
        fetched.kind === 'torrent'
          ? { torrent: fetched.data, hash, category }
          : { magnet: fetched.uri, hash, category, metadataOnly: true }
      );
      fetch.downloadId = hash;
      fetch.stage = CHOOSING;
    } else {
      if (fetched.kind !== 'nzb') throw new ReleaseProblem('Expected an NZB.');
      // Only the songs' files when the post names them, so the rest isn't
      // downloaded or left behind (the client never deletes finished files).
      const chosen = new Set(fetch.files.map((file) => file.index));
      const only = fetch.files.every((file) => file.path)
        ? nzbWith(fetched.data, (file) => chosen.has(file.index))
        : undefined;
      fetch.downloadId = await usenetClientFor(client).addNzb(
        only ? Buffer.from(only, 'utf8') : fetched.data,
        release.title,
        category
      );
      fetch.stage = 'Queued';
    }
    fetch.status = 'downloading';
    fetch.startedAt = new Date();
    await getRepository(SongFetch).save(fetch);
    if (release.protocol === 'torrent') {
      await this.pickFiles(fetch);
    }
  }

  /**
   * Requests the songs' files from the sharer via slskd into their own
   * folder. An offline or refusing sharer is a ReleaseProblem.
   */
  private async startSoulseek(fetch: SongFetch): Promise<void> {
    const release = fetch.release!;
    const soulseek = soulseekOf(getSettings().music);
    if (!soulseek || !release.username) {
      throw new ReleaseProblem(
        'Soulseek is no longer set up in Settings → Services.'
      );
    }
    const folder = `${SOULSEEK_FOLDER}/song-${fetch.id}-${Date.now().toString(36)}`;
    try {
      fetch.downloadId = await new SlskdAPI(soulseek).download(
        release.username,
        fetch.files.map((file) => ({ filename: file.path, size: file.size })),
        folder
      );
    } catch (e) {
      if (e instanceof SlskdRefused) throw new ReleaseProblem(e.message);
      throw e;
    }
    fetch.release = { ...release, folder };
    fetch.clientId = null;
    fetch.status = 'downloading';
    fetch.stage = 'Asked for on Soulseek';
    fetch.startedAt = new Date();
    await getRepository(SongFetch).save(fetch);
  }

  /** Deselects every torrent file but the songs', then starts it. */
  private async pickFiles(fetch: SongFetch): Promise<boolean> {
    const torrents = torrentClientFor(clientById(fetch.clientId));
    const files = await torrents.getFiles(fetch.downloadId!);
    if (!files.length) return false;
    const at = fetch.files.map((file) => {
      const same = files.find((f) => f.index === file.index);
      if (same && same.size === file.size) return same.index;
      const name = file.path.replace(/\\/g, '/').split('/').pop();
      return files.find(
        (f) =>
          f.size === file.size &&
          f.name.replace(/\\/g, '/').split('/').pop() === name
      )?.index;
    });
    if (at.some((index) => index === undefined)) {
      throw new ReleaseProblem('The torrent’s files are not the ones read.');
    }
    fetch.files = fetch.files.map((file, i) => ({ ...file, index: at[i]! }));
    const wanted = new Set(fetch.files.map((file) => file.index));
    await torrents.setFilePriority(
      fetch.downloadId!,
      files.filter((f) => !wanted.has(f.index)).map((f) => f.index),
      0
    );
    await torrents.setFilePriority(fetch.downloadId!, [...wanted], 1);
    await torrents.startTorrent(fetch.downloadId!);
    fetch.stage = 'Downloading';
    await getRepository(SongFetch).save(fetch);
    return true;
  }

  /** Tracks the download and imports the songs' files once complete. */
  private async follow(fetch: SongFetch, songs: SongRequest[]): Promise<void> {
    if (!fetch.downloadId) {
      await this.start(fetch);
      return;
    }
    if (fetch.release?.protocol === 'soulseek') {
      await this.followSoulseek(fetch, songs);
      return;
    }
    const client = clientById(fetch.clientId);
    const lidarr = this.lidarr(fetch);
    const mappings = await lidarr.getRemotePathMappings();
    const lidarrPath = (path: string) =>
      mapRemotePath(path, client.hostname, mappings);

    let paths: Map<number, string> | undefined;
    if (fetch.release?.protocol === 'torrent') {
      const torrents = torrentClientFor(client);
      const torrent = await torrents.findTorrent(fetch.downloadId);
      if (!torrent) {
        throw new ReleaseProblem(`The torrent is no longer in ${client.name}.`);
      }
      if (fetch.stage === CHOOSING) {
        if (!(await this.pickFiles(fetch))) {
          if (
            fetch.startedAt &&
            Date.now() - fetch.startedAt.getTime() > METADATA_GIVE_UP_MS
          ) {
            throw new ReleaseProblem('The swarm never sent the file list.');
          }
          return;
        }
      }
      if (torrent.state === 'error') {
        throw new ReleaseProblem(
          `${torrents.product} reports a problem with the torrent: ${torrent.error ?? 'an error'}.`
        );
      }
      const files = await torrents.getFiles(fetch.downloadId);
      const chosen = files.filter((f) =>
        fetch.files.some((file) => file.index === f.index)
      );
      const done = chosen.length > 0 && chosen.every((f) => f.progress >= 1);
      if (!done || torrent.state === 'moving') {
        const have = chosen.reduce((n, f) => n + f.size * f.progress, 0);
        const all = chosen.reduce((n, f) => n + f.size, 0) || 1;
        fetch.stage = `Downloading, ${Math.floor((have / all) * 100)}%`;
        this.sizes.set(fetch.id, { size: all, left: all - have });
        await this.stalled(fetch, {
          have,
          left: all - have,
          held: torrentStage(torrent, torrents.product).held,
          incomplete: swarmLacks(torrent, chosen),
        });
        return;
      }
      // Lidarr copies whatever path it's given: reject files escaping the
      // torrent's folder.
      if (chosen.some((f) => escapesFolder(f.name))) {
        throw new ReleaseProblem(
          'The torrent names files outside its own folder.'
        );
      }
      await torrents.stopTorrent(fetch.downloadId).catch(() => undefined);
      const save = torrent.savePath.replace(/[\\/]+$/, '');
      const sep = save.includes('\\') ? '\\' : '/';
      paths = new Map(
        chosen.map((f) => [
          f.index,
          lidarrPath(`${save}${sep}${f.name.replace(/[\\/]/g, sep)}`),
        ])
      );
    } else {
      const usenet = usenetClientFor(client);
      const job = await usenet.getJob(fetch.downloadId);
      if (!job) {
        throw new ReleaseProblem(`The job is no longer in ${client.name}.`);
      }
      if (job.place !== 'history') {
        fetch.stage = `Downloading, ${Math.floor(job.percentage)}%`;
        const size = fetch.release?.size || 1;
        const left = size * (1 - Math.min(100, job.percentage) / 100);
        this.sizes.set(fetch.id, { size, left });
        // Queued in the client isn't a stall; paused (duplicate check, no
        // space) is, and frees its slot then its release like a torrent.
        await this.stalled(fetch, {
          have: size - left,
          left,
          held: /^(queued|propagating|grabbing|fetching)$/i.test(job.status),
          incomplete: false,
        });
        return;
      }
      if (/^failed$/i.test(job.status)) {
        throw new ReleaseProblem(
          `${usenet.product} could not finish it: ${job.failMessage ?? 'failed'}`
        );
      }
      if (!/^completed$/i.test(job.status) || !job.storage) {
        fetch.stage = `${usenet.product} is finishing it`;
        await getRepository(SongFetch).save(fetch);
        return;
      }
      paths = await this.filesIn(lidarrPath(job.storage), lidarr, fetch);
    }
    await this.importFiles(fetch, songs, paths);
  }

  /**
   * Tracks a Soulseek download. Queueing at the sharer isn't a stall for up
   * to two hours; after that, or on a failed file, the next sharer is tried.
   * Once complete, Lidarr imports the folder.
   */
  private async followSoulseek(
    fetch: SongFetch,
    songs: SongRequest[]
  ): Promise<void> {
    const release = fetch.release!;
    const soulseek = soulseekOf(getSettings().music);
    if (!soulseek) {
      throw new ReleaseProblem(
        'Soulseek is no longer set up in Settings → Services.'
      );
    }
    const slskd = new SlskdAPI(soulseek);
    const transfers = await this.soulseekTransfers(slskd, fetch);
    if (!transfers.length) {
      throw new ReleaseProblem('slskd no longer has the download.');
    }
    const failed = transfers.find(
      (t) =>
        transferIs(t, 'Completed') &&
        !transferIs(t, 'Succeeded') &&
        !endedByRestart(t)
    );
    if (failed) {
      throw new ReleaseProblem(
        `Soulseek: ${failed.state.replace(/^Completed,\s*/, '')}${
          failed.exception ? ` (${failed.exception})` : ''
        }`
      );
    }
    const cutShort = transfers.filter(endedByRestart);
    if (cutShort.length) {
      await this.resumeSoulseek(slskd, fetch, cutShort);
      return;
    }
    if (!transfers.every((t) => transferIs(t, 'Succeeded'))) {
      const all = transfers.reduce((n, t) => n + t.size, 0) || 1;
      const have = transfers.reduce(
        (n, t) => n + Math.min(t.bytesTransferred ?? 0, t.size),
        0
      );
      const queued =
        have === 0 && transfers.some((t) => transferIs(t, 'Queued'));
      if (
        queued &&
        fetch.startedAt &&
        Date.now() - fetch.startedAt.getTime() > SOULSEEK_QUEUE_GIVE_UP_MS
      ) {
        throw new ReleaseProblem(
          'Waited over two hours in the sharer’s queue on Soulseek.'
        );
      }
      const place = transfers.find((t) => t.placeInQueue)?.placeInQueue;
      fetch.stage = queued
        ? `Waiting in a Soulseek queue${place ? `, place ${place}` : ''}`
        : `Downloading from Soulseek, ${Math.floor((have / all) * 100)}%`;
      this.sizes.set(fetch.id, { size: all, left: all - have });
      await this.stalled(fetch, {
        have,
        left: all - have,
        held: queued,
        incomplete: false,
      });
      return;
    }
    // Complete: Lidarr reads the folder.
    const lidarr = this.lidarr(fetch);
    const root = soulseek.downloadsPath.replace(/[\\/]+$/, '');
    const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/';
    const folder = `${root}${sep}${(release.folder ?? '').replace(/\//g, sep)}`;
    const paths = await this.filesIn(folder, lidarr, fetch);
    await this.importFiles(fetch, songs, paths);
  }

  /**
   * Where Lidarr sees each of the fetch's files in a finished folder, by
   * file index: matched by file name, else by song name (packed, renamed or
   * obfuscated on Usenet; slskd may have sanitised it).
   */
  private async filesIn(
    folder: string,
    lidarr: LidarrAPI,
    fetch: SongFetch
  ): Promise<Map<number, string>> {
    const seen = await lidarr.getManualImport(folder, fetch.lidarrArtistId!);
    const listed = seen.map((item, index) => ({
      index,
      path: item.path,
      // Unknown size mustn't exclude a file.
      size: item.size ?? Number.MAX_SAFE_INTEGER,
    }));
    const baseName = (path: string) =>
      path.replace(/\\/g, '/').split('/').pop();
    let tracks: LidarrTrack[] | undefined;
    const paths = new Map<number, string>();
    for (const file of fetch.files) {
      const taken = new Set(paths.values());
      const rest = listed.filter((l) => !taken.has(l.path));
      const name = baseName(file.path);
      let match = name
        ? rest.find((l) => baseName(l.path) === name)?.path
        : undefined;
      if (!match) {
        tracks ??= await this.tracksOf(lidarr, fetch);
        match = fileForTrack(
          rest,
          tracks.find((t) => t.id === file.trackId)?.title ?? '',
          fetch.artistName
        )?.path;
      }
      if (match) paths.set(file.index, match);
    }
    return paths;
  }

  /**
   * Each file's transfer from the latest batch holding it (each slskd
   * restart adds a batch).
   */
  private async soulseekTransfers(
    slskd: SlskdAPI,
    fetch: SongFetch
  ): Promise<SlskdTransfer[]> {
    const byFile = new Map<string, SlskdTransfer>();
    for (const id of soulseekBatches(fetch)) {
      const batch = await slskd.getBatch(id);
      for (const transfer of batch?.transfers ?? []) {
        byFile.set(transfer.filename, transfer);
      }
    }
    return [...byFile.values()];
  }

  /**
   * After an slskd restart, re-requests unfinished files from the same
   * sharer into the same folder. slskd's own retries go to its default
   * folder, where Lidarr won't look, so those are removed first.
   */
  private async resumeSoulseek(
    slskd: SlskdAPI,
    fetch: SongFetch,
    cutShort: SlskdTransfer[]
  ): Promise<void> {
    const release = fetch.release!;
    const batches = soulseekBatches(fetch);
    if (batches.length > MAX_SOULSEEK_RESUMES) {
      throw new ReleaseProblem(
        'slskd restarted too many times during the download.'
      );
    }
    const files = new Set(cutShort.map((t) => t.filename));
    for (const own of await slskd.getDownloadsFrom(release.username!)) {
      if (
        files.has(own.filename) &&
        !batches.includes(own.batchId ?? '') &&
        !transferIs(own, 'Completed')
      ) {
        await slskd.removeTransfer(own.username, own.id);
      }
    }
    let batch: string;
    try {
      batch = await slskd.download(
        release.username!,
        cutShort.map((t) => ({ filename: t.filename, size: t.size })),
        release.folder!
      );
    } catch (e) {
      if (e instanceof SlskdRefused) throw new ReleaseProblem(e.message);
      throw e;
    }
    fetch.downloadId = [...batches, batch].join(',');
    fetch.stage = 'Asked for on Soulseek again: slskd restarted';
    // Queue time restarts with the new request.
    fetch.startedAt = new Date();
    await getRepository(SongFetch).save(fetch);
    logger.info('slskd restarted; asked the sharer again', {
      label: LABEL,
      fetchId: fetch.id,
      songs: cutShort.length,
    });
  }

  /**
   * Abandons a download that stalls, can't finish or crawls by Backfill's
   * limits, so the next release is tried.
   */
  private async stalled(
    fetch: SongFetch,
    reading: TorrentReading
  ): Promise<void> {
    const { stallHours, slowHours } = getSettings().backfill;
    const giveUp = this.watch.check(fetch.id, reading, {
      stallHours,
      slowHours,
    });
    if (giveUp) throw new ReleaseProblem(giveUp);
    await getRepository(SongFetch).save(fetch);
  }

  private watch = new TorrentWatch();

  /** Last-read size and bytes left per download. */
  private sizes = new Map<number, { size: number; left: number }>();

  /**
   * Publishes active downloads and imports to the download tracker, for the
   * same progress pills Lidarr's downloads get.
   */
  private showDownloads(fetches: SongFetch[]): void {
    const shown = fetches.filter(
      (fetch) =>
        (fetch.status === 'downloading' || fetch.status === 'importing') &&
        fetch.lidarrArtistId != null &&
        fetch.lidarrAlbumId != null
    );
    for (const id of this.sizes.keys()) {
      if (!shown.some((fetch) => fetch.id === id)) this.sizes.delete(id);
    }
    downloadTracker.setSongDownloads(
      shown.map((fetch) => {
        const importing = fetch.status === 'importing';
        const known = this.sizes.get(fetch.id);
        const size = known?.size ?? fetch.release?.size ?? 0;
        return {
          serverId: fetch.lidarrId,
          item: {
            mediaType: MediaType.MUSIC,
            externalId: fetch.lidarrArtistId!,
            size,
            sizeLeft: importing ? 0 : (known?.left ?? size),
            status: fetch.stage ?? '',
            stage: importing ? 'importing' : 'downloading',
            timeLeft: '',
            title: fetch.release?.title ?? fetch.albumTitle,
            downloadId: fetch.downloadId ?? `song-fetch-${fetch.id}`,
            album: {
              id: fetch.lidarrAlbumId!,
              title: fetch.albumTitle,
              foreignAlbumId: fetch.albumMbid,
            },
            songs: fetch.recordings,
          },
        };
      })
    );
  }

  /** Sends the songs' files to Lidarr's manual import, one per track. */
  private async importFiles(
    fetch: SongFetch,
    songs: SongRequest[],
    paths: Map<number, string>
  ): Promise<void> {
    const lidarr = this.lidarr(fetch);
    const album = await lidarr.getAlbum(fetch.lidarrAlbumId!);
    const release =
      album.releases?.find((r) => r.id === fetch.lidarrReleaseId) ??
      album.releases?.find((r) => r.monitored) ??
      album.releases?.[0];
    if (!release) throw new Error('Lidarr lists no release of the album.');
    const ready = fetch.files.filter(
      (file) => paths.has(file.index) && isAudio(paths.get(file.index)!)
    );
    // No songs in the download: blame the release and try the next.
    if (!ready.length) {
      throw new ReleaseProblem(
        'None of the songs were in the finished download.'
      );
    }
    // Songs this download was meant to bring but didn't.
    const lost = songs.filter(
      (song) =>
        fetch.files.some((file) => file.recordingMbid === song.recordingMbid) &&
        !ready.some((file) => file.recordingMbid === song.recordingMbid)
    );
    if (lost.length) {
      await this.failSongs(
        lost,
        `“${lost[0].title}” was not in the finished download.`,
        fetch
      );
    }
    // Each file's quality as Lidarr reads it, per folder.
    const qualities = new Map<string, LidarrQualityModel>();
    for (const folder of new Set(
      ready.map((file) => paths.get(file.index)!.replace(/[\\/][^\\/]*$/, ''))
    )) {
      for (const item of await lidarr
        .getManualImport(folder, fetch.lidarrArtistId!)
        .catch(() => [])) {
        if (item.quality) qualities.set(item.path, item.quality);
      }
    }
    // Copy torrent files so they keep seeding; move Usenet files so nothing
    // is left behind.
    fetch.commandId = await lidarr.manualImport(
      fetch.release?.protocol === 'torrent' ? 'copy' : 'move',
      ready.map((file) => {
        const path = paths.get(file.index)!;
        return {
          path,
          // The album's artist, which may differ from the song's.
          artistId: album.artistId || fetch.lidarrArtistId!,
          albumId: fetch.lidarrAlbumId!,
          albumReleaseId: release.id,
          trackIds: [file.trackId],
          quality: qualities.get(path) ?? {
            quality: { id: 0, name: 'Unknown' },
            revision: { version: 1, real: 0, isRepack: false },
          },
          indexerFlags: 0,
          disableReleaseSwitching: true,
        };
      })
    );
    fetch.files = ready;
    fetch.status = 'importing';
    fetch.stage = 'Lidarr is importing the songs';
    await getRepository(SongFetch).save(fetch);
  }

  /** After Lidarr's import: checks what landed and removes the download. */
  private async followImport(
    fetch: SongFetch,
    songs: SongRequest[]
  ): Promise<void> {
    const lidarr = this.lidarr(fetch);
    if (fetch.commandId) {
      // No answer says nothing about the import: retry like a running one
      // until IMPORT_GIVE_UP_MS. A 404 (Lidarr restarted) means it's over.
      const command = await lidarr
        .getCommand(fetch.commandId)
        .catch((e: Error) =>
          isAxiosError(e.cause) && e.cause.response?.status === 404
            ? null
            : undefined
        );
      const over =
        command === null ||
        (!!command &&
          ['completed', 'failed', 'aborted', 'cancelled', 'orphaned'].includes(
            command.status
          ));
      if (!over && Date.now() - fetch.updatedAt.getTime() < IMPORT_GIVE_UP_MS) {
        return;
      }
    }
    const tracks = await this.tracksOf(lidarr, fetch);
    const landed = fetch.files.filter(
      (file) => tracks.find((t) => t.id === file.trackId)?.hasFile
    );
    const refused = songs.filter(
      (song) =>
        fetch.files.some((file) => file.recordingMbid === song.recordingMbid) &&
        !landed.some((file) => file.recordingMbid === song.recordingMbid)
    );
    if (refused.length) {
      await this.failSongs(
        refused,
        `Lidarr did not import “${refused[0].title}” from ${fetch.albumTitle}.`,
        fetch
      );
    }
    // Only the songs were wanted and Lidarr has its copies, so remove the
    // download whatever landed.
    await this.discard(fetch);
    if (landed.length) {
      logger.info('Took songs from an album', {
        label: LABEL,
        album: fetch.albumMbid,
        songs: landed.length,
      });
    }
    await this.end(
      fetch,
      landed.length ? 'done' : 'failed',
      landed.length ? null : 'Lidarr imported none of the songs.'
    );
  }

  /**
   * Fails the songs and their requests with a reason, and drops them from
   * the fetch (saved on its next save) so a retry fetches them again.
   */
  private async failSongs(
    songs: SongRequest[],
    reason: string,
    fetch?: SongFetch
  ): Promise<void> {
    if (!songs.length) return;
    if (fetch) {
      const failed = new Set(songs.map((song) => song.recordingMbid));
      fetch.recordings = fetch.recordings.filter((id) => !failed.has(id));
    }
    await getRepository(SongRequest).update(
      { id: In(songs.map((song) => song.id)) },
      { status: MediaRequestStatus.FAILED }
    );
    const requests = new Map(songs.map((song) => [song.request.id, song]));
    for (const song of requests.values()) {
      const request = await getRepository(MediaRequest).findOne({
        where: { id: song.request.id },
        relations: { media: true },
      });
      if (request && request.status === MediaRequestStatus.APPROVED) {
        await markUndispatchable(request, reason);
      }
    }
  }

  /** Handles errors: ReleaseProblem tries the next release; others retry. */
  private async stumbled(fetch: SongFetch, e: unknown): Promise<void> {
    if (e instanceof ReleaseProblem) {
      // Reset progress tracking for the next release.
      this.watch.forget(fetch.id);
      this.troubleSince.delete(fetch.id);
      await this.discard(fetch);
      if (fetch.release) {
        fetch.tried = [
          ...fetch.tried,
          fetch.release.guid,
          ...(fetch.release.infoHash ? [`hash:${fetch.release.infoHash}`] : []),
        ];
      }
      logger.info('A release for songs failed; trying another', {
        label: LABEL,
        fetchId: fetch.id,
        errorMessage: message(e),
      });
      // Soulseek sharers are counted separately (fromSoulseek).
      if (
        fetch.tried.filter(
          (key) => !key.startsWith('hash:') && !key.startsWith(sharerKey(''))
        ).length >= MAX_TRIES
      ) {
        const songs = await this.songsOf(fetch);
        await this.failSongs(
          songs,
          `No release of ${fetch.albumTitle} could be downloaded: ${message(e)}`,
          fetch
        );
        await this.end(fetch, 'failed', message(e));
        return;
      }
      Object.assign(fetch, {
        status: 'searching',
        stage: `Looking for another release: ${message(e)}`,
        release: null,
        files: [],
        downloadId: null,
        clientId: null,
        commandId: null,
        startedAt: null,
      });
      await getRepository(SongFetch).save(fetch);
      return;
    }
    logger.warn('Could not take songs from an album yet', {
      label: LABEL,
      fetchId: fetch.id,
      errorMessage: message(e),
    });
    // Give up after STUMBLE_GIVE_UP_MS of errors since the first.
    const since = this.troubleSince.get(fetch.id) ?? Date.now();
    this.troubleSince.set(fetch.id, since);
    if (Date.now() - since > STUMBLE_GIVE_UP_MS) {
      const songs = await this.songsOf(fetch);
      await this.failSongs(songs, message(e), fetch);
      await this.discard(fetch);
      await this.end(fetch, 'failed', message(e));
      return;
    }
    // Keep CHOOSING so the next try still selects the torrent's files.
    if (fetch.stage !== CHOOSING) {
      fetch.stage = `Trying again: ${message(e)}`.slice(0, 250);
    }
    await getRepository(SongFetch).save(fetch);
  }

  /** When each fetch started hitting non-release errors. */
  private troubleSince = new Map<number, number>();

  private async removeDownload(fetch: SongFetch): Promise<void> {
    if (fetch.release?.protocol === 'soulseek') {
      const soulseek = soulseekOf(getSettings().music);
      if (!fetch.downloadId || !soulseek) return;
      // Removing the folder deletes whatever Lidarr didn't move.
      const slskd = new SlskdAPI(soulseek);
      const transfers: SlskdTransfer[] = [];
      for (const id of soulseekBatches(fetch)) {
        transfers.push(...((await slskd.getBatch(id))?.transfers ?? []));
      }
      await clearDownload(slskd, transfers, fetch.release.folder);
      return;
    }
    if (!fetch.downloadId || fetch.clientId == null) return;
    const client = clientById(fetch.clientId);
    if (fetch.release?.protocol === 'torrent') {
      await torrentClientFor(client).deleteTorrent(fetch.downloadId);
    } else {
      await usenetClientFor(client).deleteJob(fetch.downloadId);
    }
  }

  private async end(
    fetch: SongFetch,
    status: 'done' | 'failed',
    error: string | null
  ): Promise<void> {
    this.watch.forget(fetch.id);
    this.troubleSince.delete(fetch.id);
    fetch.status = status;
    fetch.error = error?.slice(0, 250) ?? null;
    fetch.stage = null;
    fetch.finishedAt = new Date();
    await getRepository(SongFetch).save(fetch);
  }
}

const songFetcher = new SongFetcher();
export default songFetcher;

/** Fetch stage per album:recording, for request cards. */
export const songFetchStages = async (
  songs: Pick<SongRequest, 'recordingMbid' | 'sourceAlbumMbid'>[]
): Promise<Map<string, string>> => {
  const albums = [
    ...new Set(
      songs.flatMap((song) =>
        song.sourceAlbumMbid ? [song.sourceAlbumMbid] : []
      )
    ),
  ];
  const stages = new Map<string, string>();
  if (!albums.length) return stages;
  const fetches = await getRepository(SongFetch).find({
    where: { albumMbid: In(albums), status: In(ACTIVE) },
  });
  for (const fetch of fetches) {
    for (const recording of fetch.recordings) {
      if (fetch.stage) {
        stages.set(`${fetch.albumMbid}:${recording}`, fetch.stage);
      }
    }
  }
  return stages;
};
