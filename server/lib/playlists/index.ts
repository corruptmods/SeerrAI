import { isMbid, musicBrainz } from '@server/api/musicbrainz';
import { MediaRequestStatus, MediaStatus } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import type { PlaylistSongState } from '@server/entity/MediaList';
import { MediaList, MediaListSong } from '@server/entity/MediaList';
import {
  BlocklistedMediaError,
  InvalidMusicRequestError,
  MAX_SONGS_PER_REQUEST,
  MediaRequest,
  NoAlbumsAvailableError,
  QuotaRestrictedError,
  RequestPermissionError,
  songsCoveredBy,
} from '@server/entity/MediaRequest';
import SongRequest from '@server/entity/SongRequest';
import { User } from '@server/entity/User';
import { featureEnabled } from '@server/lib/features';
import type { CatalogSong } from '@server/lib/music/catalogSong';
import { catalogOn, catalogSong } from '@server/lib/music/catalogSong';
import { plainName, songByIsrc, songNamed } from '@server/lib/music/charts';
import directSongs from '@server/lib/music/directSongs';
import type { SongCovered } from '@server/lib/music/requestSongs';
import {
  NotTheArtistsSongError,
  UnrequestableSongError,
} from '@server/lib/music/requestSongs';
import { songFetchProblem } from '@server/lib/music/songFetchReady';
import type { Song, SongVersion } from '@server/lib/music/songs';
import {
  albumFor,
  otherTake,
  singleFor,
  toVersion,
} from '@server/lib/music/songs';
import { releaseDelivery } from '@server/lib/notificationDelivery';
import notificationManager, { Notification } from '@server/lib/notifications';
import { Permission } from '@server/lib/permissions';
import type { PlaylistLink, SourceSong } from '@server/lib/playlists/sources';
import {
  PlaylistSourceError,
  parsePlaylistLink,
  readPlaylist,
} from '@server/lib/playlists/sources';
import { requestServerIssue } from '@server/lib/requestServers';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import requestLock, { requestKey } from '@server/utils/requestLock';
import { In, IsNull, LessThan, Not } from 'typeorm';

/*
 * Playlists linked to Spotify or Apple Music. Each song is matched to a
 * MusicBrainz recording in the background: by Deezer's ISRC when
 * MusicBrainz has it, else by title, artist and length. It's then requested
 * for whoever linked the playlist, within their song limit; overflow waits
 * until the limit frees up. With "admins approve big imports" on (Settings
 * → Music), an oversized import instead waits for an admin, outside the
 * limit. Linked playlists are re-read daily. No AI is involved.
 */

const LABEL = 'Playlists';
/** Songs matched per pass before requests are made. */
export const MATCH_PER_PASS = 40;
/** Re-read interval for linked playlists. */
const READ_EVERY_MS = 23 * 60 * 60_000;
/**
 * Retry delay for songs MusicBrainz lacks: music is added constantly,
 * though streaming-only songs may never be.
 */
export const UNMATCHED_RETRY_MS = 7 * 24 * 60 * 60_000;
/** Max length difference between a version and the playlist song. */
const LENGTH_SLACK_MS = 8000;

export class PlaylistLinkError extends Error {}

/** A song added one at a time, as a media server knows it. */
export interface AddedSong {
  title: string;
  artistName: string;
  albumTitle?: string | null;
  /** Milliseconds. */
  length?: number | null;
  /** MusicBrainz ids of any kind: recording, track, release, release group. */
  mbids?: string[];
}

/** A song added one at a time has this before its source id. */
export const ADDED_PREFIX = 'added:';
/** Ids kept for a song; more says nothing a media server would. */
export const MOST_SONG_IDS = 8;

/**
 * True when a version is on the artist's single or EP, or on their album
 * while taking songs from albums is possible. Compilation-only versions
 * aren't.
 */
const fetchable = (version: SongVersion): boolean =>
  !!version.releaseGroups &&
  (!!singleFor(version) || (!songFetchProblem() && !!albumFor(version)));

/** The album a song is on, as its adder named it: ids, title, or both. */
export interface AlbumHint {
  releaseGroupIds?: string[];
  title?: string | null;
}

/**
 * The version a playlist means: on the album named, when one is and a
 * version is on it; then nearest in length, else best known, preferring
 * requestable ones. Never a take the title doesn't name (live, remix…), even
 * if nearer in length. Undefined if only those exist.
 */
export const versionFor = (
  song: Song,
  length: number | null | undefined,
  title: string,
  album?: AlbumHint
): SongVersion | undefined => {
  let same = song.versions.filter(
    (v) => !otherTake(`${v.title} ${v.version ?? ''}`, title)
  );
  if (!same.length) return undefined;
  const onAlbum = album ? same.filter((v) => isOnAlbum(v, album)) : [];
  if (onAlbum.length) same = onAlbum;
  const requestable = same.filter(fetchable);
  const versions = requestable.length ? requestable : same;
  if (length) {
    const near = versions
      .filter(
        (v) =>
          v.length != null && Math.abs(v.length - length) <= LENGTH_SLACK_MS
      )
      .sort(
        (a, b) =>
          Math.abs((a.length ?? 0) - length) -
          Math.abs((b.length ?? 0) - length)
      );
    if (near.length) return near[0];
  }
  return versions[0];
};

/** Whether a version is on the album named (by id, else by title). */
const isOnAlbum = (version: SongVersion, album: AlbumHint): boolean => {
  if (album.releaseGroupIds?.length) {
    return version.releaseGroups.some((group) =>
      album.releaseGroupIds!.includes(group.mbId)
    );
  }
  const wanted = album.title && plainName(album.title);
  return (
    !!wanted &&
    version.releaseGroups.some((group) => plainName(group.title) === wanted)
  );
};

const describe = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * What a media server's MusicBrainz ids say about a song: the recording
 * itself (by recording or track id) when it's a real one, and the albums it
 * names (by release group or release id). Throws when MusicBrainz can't be
 * reached, so the song waits for the next pass.
 */
const fromMediaServerIds = async (
  ids: string[]
): Promise<{ version?: SongVersion; releaseGroupIds: string[] }> => {
  const mb = musicBrainz();
  const recordings =
    (await mb.searchRecordingsByIds(ids, 'background')).recordings ?? [];
  // A recording id over a track id, should both find one.
  const ordered = [
    ...recordings.filter((r) => ids.includes(r.id)),
    ...recordings.filter((r) => !ids.includes(r.id)),
  ];
  for (const recording of ordered) {
    const version = toVersion(recording);
    if (version) {
      await mb.keepRecordings([recording]);
      return { version, releaseGroupIds: [] };
    }
  }
  const groups =
    (await mb.searchReleaseGroupsByIds(ids, 'background'))['release-groups'] ??
    [];
  return { releaseGroupIds: groups.map((group) => group.id) };
};

/** First wait before matching again after MusicBrainz didn't answer. */
export const STALL_RETRY_MS = 30_000;
/** Longest wait between tries while it keeps not answering. */
export const STALL_RETRY_MAX_MS = 15 * 60_000;

class Playlists {
  private running = false;
  private again = false;
  /** Next try after a stall, so an import carries on by itself. */
  private retryTimer: NodeJS.Timeout | undefined;
  /** First wait after a stall; shorter in tests. */
  public stallRetryMs = STALL_RETRY_MS;
  private retryMs = STALL_RETRY_MS;
  /** A song was matched since the last stall: the next wait starts short. */
  private progressed = false;

  /**
   * Links a Spotify or Apple Music playlist and reads its songs, requested
   * for `user`. Throws PlaylistLinkError, or PlaylistSourceError if
   * unreadable.
   */
  public async link(list: MediaList, text: string, user: User): Promise<void> {
    if (list.kind !== 'music') {
      throw new PlaylistLinkError('Only a playlist can be linked.');
    }
    const link = parsePlaylistLink(text);
    if (!link) {
      throw new PlaylistLinkError(
        'That isn’t a link to a Spotify or Apple Music playlist.'
      );
    }
    const playlist = await readPlaylist(link);
    await getRepository(MediaList).update(list.id, {
      sourceUrl: link.url,
      sourceService: link.service,
      sourceName: playlist.name,
      sourceUserId: user.id,
      sourceReadAt: new Date(),
      sourceProblem: null,
    });
    await this.addSongs(list.id, playlist.songs, user.id);
    this.kick();
  }

  /**
   * Retries a song now: unmatched, unrequestable or orphaned songs are
   * matched again; a failed request is retried. Returns why it can't be,
   * if it can't.
   */
  public async retry(song: MediaListSong): Promise<string | undefined> {
    if (
      (song.state === 'requested' || song.state === 'approval') &&
      song.requestId
    ) {
      // Request deleted, or someone else's that the song followed: rematch
      // and request afresh in the owner's name (the old match may be why it
      // was deleted).
      const request = await getRepository(MediaRequest).findOne({
        where: { id: song.requestId },
        relations: { requestedBy: true },
      });
      if (!request || request.requestedBy?.id !== song.requestForId) {
        await getRepository(MediaListSong).update(song.id, {
          state: 'matching',
          requestId: null,
          problem: null,
        });
        this.kick();
        return;
      }
      const failed = request.status === MediaRequestStatus.FAILED;
      const problem = await this.retryRequest(song.requestId);
      if (failed && !problem) await this.retried(song);
      return problem;
    }
    // Held back by a setting: try again in case it now allows.
    if (song.state === 'waiting') {
      this.kick();
      return;
    }
    if (song.state !== 'unmatched' && song.state !== 'failed') return;
    if (song.directId) await directSongs.searchNow(song.directId);
    await getRepository(MediaListSong).update(song.id, {
      state: 'matching',
      problem: null,
    });
    this.kick();
  }

  /**
   * Has the playlist told of again once a retried song is here, or has failed
   * again: it is otherwise left alone until its songs change.
   */
  private async retried(song: MediaListSong): Promise<void> {
    await getRepository(MediaListSong).update(song.id, {
      updatedAt: new Date(),
    });
    const lists = getRepository(MediaList);
    const list = await lists.findOne({ where: { id: song.listId } });
    if (list?.doneNotice?.failed) {
      await lists.update(list.id, {
        doneNotice: {
          ...list.doneNotice,
          failed: list.doneNotice.failed - 1,
        },
      });
    }
  }

  /**
   * Retries a failed request, as the request's Retry button does, for an
   * owner who may still request music and whose requests need no approval.
   * Returns why not, if not.
   */
  private async retryRequest(requestId: number): Promise<string | undefined> {
    return requestLock.dispatch(requestKey(requestId), async () => {
      const repo = getRepository(MediaRequest);
      const request = await repo.findOne({
        where: { id: requestId },
        relations: { requestedBy: true, modifiedBy: true },
      });
      if (request?.status !== MediaRequestStatus.FAILED) return undefined;
      // Like Retry: never for blocklisted media.
      if (
        request.media?.status === MediaStatus.BLOCKLISTED ||
        request.media?.status4k === MediaStatus.BLOCKLISTED
      ) {
        return undefined;
      }
      const owner = request.requestedBy;
      if (
        !owner?.hasPermission([Permission.REQUEST, Permission.REQUEST_MUSIC], {
          type: 'or',
        }) ||
        !owner.hasPermission(
          [
            Permission.MANAGE_REQUESTS,
            Permission.AUTO_APPROVE,
            Permission.AUTO_APPROVE_MUSIC,
          ],
          { type: 'or' }
        )
      ) {
        return 'Its request failed after it was approved, so an admin retries it.';
      }
      // Its server is gone: retrying would only fail again.
      if (requestServerIssue(request)) {
        return 'Its request has no Lidarr server to go to. An admin can edit it to choose one, then retry it.';
      }
      // Release the failure notice so a second failure notifies again.
      await releaseDelivery(request.id, Notification.MEDIA_FAILED);
      // Re-approving picks up its failed songs.
      request.status = MediaRequestStatus.APPROVED;
      await repo.save(request);
      return undefined;
    });
  }

  /** Unlinks the source; existing songs stay. */
  public async unlink(list: MediaList): Promise<void> {
    await getRepository(MediaList).update(list.id, {
      sourceUrl: null,
      sourceService: null,
      sourceName: null,
      sourceUserId: null,
      sourceReadAt: null,
      sourceProblem: null,
    });
  }

  /**
   * Adds one song, matched and requested for the playlist's owner like a
   * linked one. A song already on it (the same recording, or the same title
   * and artist) isn't added twice; one removed from it is put back.
   */
  public async addSong(
    list: MediaList,
    input: AddedSong
  ): Promise<{ added: boolean; song: MediaListSong }> {
    const repo = getRepository(MediaListSong);
    const title = input.title.trim().slice(0, 250);
    const artistName = input.artistName.trim().slice(0, 250);
    const ids = [
      ...new Set((input.mbids ?? []).map((id) => id.trim().toLowerCase())),
    ].filter(isMbid);
    const key = `${plainName(title)}|${plainName(artistName)}`;

    const onList = await repo.find({ where: { listId: list.id } });
    const already =
      onList.find((s) => s.recordingMbid && ids.includes(s.recordingMbid)) ??
      onList.find(
        (s) => `${plainName(s.title)}|${plainName(s.artistName)}` === key
      );
    if (already) {
      if (already.state === 'removed') {
        // Requested before, or not: matching again sorts out which.
        already.state = already.recordingMbid ? 'matched' : 'matching';
        already.problem = null;
        await repo.update(
          { id: already.id, state: 'removed' },
          { state: already.state, problem: null }
        );
        this.kick();
      }
      return { added: false, song: already };
    }

    const last = onList.reduce((max, s) => Math.max(max, s.position), -1);
    const song = new MediaListSong({
      listId: list.id,
      // Not any service's id, so a linked playlist's next read keeps it.
      sourceId: `${ADDED_PREFIX}${key}`.slice(0, 250),
      position: last + 1,
      title,
      artistName,
      albumTitle: input.albumTitle?.trim().slice(0, 250) || null,
      length: input.length ?? null,
      sourceMbids: ids.length ? ids.slice(0, MOST_SONG_IDS) : null,
      state: 'matching',
      requestForId: list.ownerId,
    });
    try {
      await repo.save(song);
    } catch (e) {
      // Added at the same moment by someone else.
      const twin = await repo.findOne({
        where: { listId: list.id, sourceId: song.sourceId },
      });
      if (twin) return { added: false, song: twin };
      throw e;
    }
    this.kick();
    return { added: true, song };
  }

  /** Appends new songs for matching. Returns how many were added. */
  private async addSongs(
    listId: number,
    songs: SourceSong[],
    requestForId: number
  ): Promise<number> {
    const repo = getRepository(MediaListSong);
    const known = new Set(
      (await repo.find({ select: { sourceId: true }, where: { listId } })).map(
        (s) => s.sourceId
      )
    );
    const last = await repo.findOne({
      select: { position: true },
      where: { listId },
      order: { position: 'DESC' },
    });
    let position = (last?.position ?? -1) + 1;
    const fresh = songs
      .filter(
        (song, i, all) =>
          !known.has(song.sourceId) &&
          all.findIndex((s) => s.sourceId === song.sourceId) === i
      )
      .map(
        (song) =>
          new MediaListSong({
            listId,
            sourceId: song.sourceId,
            position: position++,
            title: song.title.slice(0, 250),
            artistName: song.artistName.slice(0, 250),
            length: song.length,
            state: 'matching',
            requestForId,
          })
      );
    if (fresh.length) await repo.save(fresh, { chunk: 100 });
    return fresh.length;
  }

  public isRunning(): boolean {
    return this.running;
  }

  /**
   * Hourly job: re-reads playlists due a read, requeues stale unmatched
   * songs, then matches and requests within limits.
   */
  public async sync(now = Date.now()): Promise<void> {
    await getRepository(MediaListSong).update(
      {
        state: 'unmatched',
        updatedAt: LessThan(new Date(now - UNMATCHED_RETRY_MS)),
      },
      { state: 'matching' }
    );
    for (const list of await this.dueARead(now)) {
      try {
        await this.read(list);
      } catch (e) {
        const problem = await this.noteProblem(list, e);
        // Notify only when the problem starts; reads continue daily.
        if (!list.sourceProblem) await tellUnreadable(list, problem);
      }
    }
    this.kick();
  }

  /**
   * Linked playlists not read for a day. None while importing is off, and
   * not those linked by someone it's off for: they wait as they are.
   */
  private async dueARead(now: number): Promise<MediaList[]> {
    if (!getSettings().music.playlists.importing) {
      return [];
    }
    const lists = (
      await getRepository(MediaList).find({
        where: { kind: 'music', sourceUrl: Not(IsNull()) },
      })
    ).filter(
      (list) =>
        !list.sourceReadAt ||
        now - new Date(list.sourceReadAt).getTime() >= READ_EVERY_MS
    );
    const linkers = [
      ...new Set(lists.flatMap((list) => list.sourceUserId ?? [])),
    ];
    const stopped = new Set(
      linkers.length
        ? (
            await getRepository(User).find({
              select: { id: true },
              where: { id: In(linkers), playlistLink: false },
            })
          ).map((user) => user.id)
        : []
    );
    return lists.filter(
      (list) => !!list.sourceUserId && !stopped.has(list.sourceUserId)
    );
  }

  /**
   * Re-reads a linked playlist now, for its owner, and returns once its new
   * songs are in. Throws PlaylistLinkError if it isn't linked, or
   * PlaylistSourceError if unreadable.
   */
  public async checkNow(list: MediaList): Promise<void> {
    if (!list.sourceUrl || !list.sourceUserId) {
      throw new PlaylistLinkError(
        'This playlist isn’t linked to a Spotify or Apple Music playlist.'
      );
    }
    try {
      await this.read(list);
    } catch (e) {
      await this.noteProblem(list, e);
      throw e;
    }
    this.kick();
  }

  /** Reads a linked playlist's source and adds the songs new to it. */
  private async read(list: MediaList): Promise<void> {
    const link: PlaylistLink | null = parsePlaylistLink(list.sourceUrl ?? '');
    if (!link || !list.sourceUserId) {
      throw new PlaylistSourceError('It could not be read.');
    }
    const playlist = await readPlaylist(link);
    const added = await this.addSongs(
      list.id,
      playlist.songs,
      list.sourceUserId
    );
    await getRepository(MediaList).update(list.id, {
      sourceName: playlist.name,
      sourceReadAt: new Date(),
      sourceProblem: null,
    });
    if (added) {
      logger.info(`${added} new songs on a linked playlist`, {
        label: LABEL,
        listId: list.id,
      });
    }
  }

  /** Keeps why a read failed on the playlist, and returns it. */
  private async noteProblem(list: MediaList, e: unknown): Promise<string> {
    const problem = (
      e instanceof PlaylistSourceError ? e.message : 'It could not be read.'
    ).slice(0, 250);
    await getRepository(MediaList).update(list.id, {
      sourceProblem: problem,
    });
    return problem;
  }

  /** Matches and requests waiting songs in the background. */
  public kick(): void {
    // Songs wait while Music is off for everyone.
    if (!featureEnabled('music')) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    this.cancelRetry();
    void (async () => {
      let stalled: boolean;
      try {
        do {
          this.again = false;
          const pass = await this.matchSome();
          await this.requestWaiting();
          if (pass === 'more') this.again = true;
          stalled = pass === 'stalled';
        } while (this.again);
      } catch (e) {
        stalled = true;
        logger.warn('Could not get on with playlists', {
          label: LABEL,
          errorMessage: describe(e),
        });
      } finally {
        this.running = false;
      }
      if (stalled) {
        if (this.progressed) this.retryMs = this.stallRetryMs;
        this.progressed = false;
        this.retryLater();
      } else {
        this.retryMs = this.stallRetryMs;
      }
    })();
  }

  /**
   * Tries again soon when a pass stopped on an error (MusicBrainz busy or
   * unreachable), waiting longer each time it fails, instead of leaving
   * the rest of an import for the hourly sync.
   */
  private retryLater(): void {
    if (this.retryTimer) return;
    const wait = this.retryMs;
    this.retryMs = Math.min(this.retryMs * 2, STALL_RETRY_MAX_MS);
    logger.debug(`Matching playlist songs again in ${wait / 1000}s`, {
      label: LABEL,
    });
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.kick();
    }, wait);
    this.retryTimer.unref?.();
  }

  /** Drops a waiting retry; for tests, and when a pass starts anyway. */
  public cancelRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }

  /** For tests: whether a retry is waiting, and how long the next would wait. */
  public retryState(): { waiting: boolean; nextMs: number } {
    return { waiting: !!this.retryTimer, nextMs: this.retryMs };
  }

  /** For tests: resolves once matching and requesting are idle. */
  public async settled(): Promise<void> {
    while (this.running) await new Promise((r) => setTimeout(r, 10));
  }

  /**
   * Matches some songs: 'more' when more are waiting, 'stalled' when
   * MusicBrainz didn't answer and the rest must wait for a retry.
   */
  private async matchSome(): Promise<'more' | 'done' | 'stalled'> {
    const repo = getRepository(MediaListSong);
    const songs = await repo.find({
      where: { state: 'matching' },
      order: { id: 'ASC' },
      take: MATCH_PER_PASS + 1,
    });
    for (const song of songs.slice(0, MATCH_PER_PASS)) {
      // A song added from a media server names its recording or album.
      let album: AlbumHint = { title: song.albumTitle };
      if (song.sourceMbids?.length) {
        let hinted: Awaited<ReturnType<typeof fromMediaServerIds>>;
        try {
          hinted = await fromMediaServerIds(song.sourceMbids);
        } catch (e) {
          logger.debug('Could not look a song’s MusicBrainz ids up', {
            label: LABEL,
            errorMessage: describe(e),
          });
          return 'stalled';
        }
        if (hinted.version) {
          this.progressed = true;
          await repo.update(
            { id: song.id, state: 'matching' },
            {
              state: 'matched',
              recordingMbid: hinted.version.mbId,
              artistMbid: hinted.version.artistMbid,
              albumMbid: hinted.version.from?.mbId ?? null,
              problem: null,
            }
          );
          continue;
        }
        if (hinted.releaseGroupIds.length) {
          album = { ...album, releaseGroupIds: hinted.releaseGroupIds };
        }
      }
      const pick = (s: Song) => versionFor(s, song.length, song.title, album);
      // Deezer listing for the ISRC. If Deezer fails, match by name.
      let catalog: CatalogSong | null | undefined;
      if (catalogOn()) {
        catalog = await catalogSong(
          song.title,
          song.artistName,
          song.length
        ).catch((e) => {
          logger.debug('Could not look a playlist song up on Deezer', {
            label: LABEL,
            errorMessage: describe(e),
          });
          return undefined;
        });
      }
      let found: Song | null = null;
      try {
        // Exact recording by ISRC; ignore a code only on another take (a
        // mislabelled live one).
        if (catalog?.isrc) {
          found = await songByIsrc(catalog.isrc, song.artistName, pick);
          if (found && !pick(found)) found = null;
        }
        // An ISRC only on others' compilations: prefer the artist's own
        // recording by name, if requestable and the same length.
        const byCode = found && pick(found);
        if (
          byCode &&
          !fetchable(byCode) &&
          !byCode.releaseGroups.some((group) => group.byArtist)
        ) {
          const named = await songNamed(
            song.title,
            song.artistName,
            pick,
            song.length
          );
          const own = named && pick(named);
          if (
            own &&
            fetchable(own) &&
            (!song.length ||
              (own.length != null &&
                Math.abs(own.length - song.length) <= LENGTH_SLACK_MS))
          ) {
            found = named;
          }
        }
        found ??= await songNamed(
          song.title,
          song.artistName,
          pick,
          song.length
        );
      } catch (e) {
        // MusicBrainz unreachable: retry next pass.
        logger.debug('Could not match a playlist song', {
          label: LABEL,
          errorMessage: describe(e),
        });
        return 'stalled';
      }
      const version = found ? pick(found) : undefined;
      // Store Deezer's latest answer, when it was asked.
      const listed =
        catalog === undefined
          ? {}
          : { isrc: catalog?.isrc ?? null, catalog: catalog ?? null };
      // Only if still matching, so a song removed meanwhile stays removed.
      this.progressed = true;
      await repo.update(
        { id: song.id, state: 'matching' },
        version
          ? {
              state: 'matched',
              recordingMbid: version.mbId,
              artistMbid: version.artistMbid,
              albumMbid: version.from?.mbId ?? null,
              problem: null,
              ...listed,
            }
          : { state: 'unmatched', problem: null, ...listed }
      );
    }
    return songs.length > MATCH_PER_PASS ? 'more' : 'done';
  }

  /** Requests matched songs per user within their limit and settings. */
  private async requestWaiting(): Promise<void> {
    const repo = getRepository(MediaListSong);
    let waiting = await repo.find({
      where: { state: In(['matched', 'waiting']) },
      order: { listId: 'ASC', position: 'ASC' },
    });
    // With approval for big imports, hold a playlist until it's fully
    // matched, or each pass would be too small to need approval.
    if (getSettings().music.playlists.overLimit === 'approve') {
      const finding = new Set(
        (
          await repo.find({
            select: { listId: true },
            where: { state: 'matching' },
          })
        ).map((song) => song.listId)
      );
      waiting = waiting.filter((song) => !finding.has(song.listId));
    }
    const byUser = new Map<number, MediaListSong[]>();
    for (const song of waiting) {
      if (!song.requestForId) continue;
      byUser.set(song.requestForId, [
        ...(byUser.get(song.requestForId) ?? []),
        song,
      ]);
    }
    for (const [userId, songs] of byUser) {
      const user = await getRepository(User).findOne({ where: { id: userId } });
      if (!user) {
        await this.mark(
          songs,
          'failed',
          'Who linked it no longer has an account.'
        );
        continue;
      }
      await this.requestFor(user, songs);
    }
  }

  /** Never a song taken off the playlist meanwhile: it stays off. */
  private async mark(
    songs: MediaListSong[],
    state: PlaylistSongState,
    problem: string | null = null,
    requestId?: number
  ): Promise<void> {
    if (!songs.length) return;
    await getRepository(MediaListSong).update(
      { id: In(songs.map((s) => s.id)), state: Not('removed') },
      { state, problem, ...(requestId ? { requestId } : {}) }
    );
  }

  private async requestFor(user: User, songs: MediaListSong[]): Promise<void> {
    if (!featureEnabled('music', user)) {
      await this.mark(songs, 'waiting', 'Music is turned off.');
      return;
    }
    const settings = getSettings().music;
    if (!settings.songRequests) {
      await this.mark(
        songs,
        'waiting',
        'Songs can’t be requested one at a time on this server.'
      );
      return;
    }
    const { overLimit, approveOver } = settings.playlists;
    const fresh = songs.filter((s) => s.state === 'matched');
    // A big import goes to an admin as one batch, when so configured.
    if (overLimit === 'approve' && fresh.length > approveOver) {
      await this.send(user, fresh, true);
      songs = songs.filter((s) => s.state === 'waiting');
      if (!songs.length) return;
    }
    const quotas = await user.getQuota();
    const quota = quotas.song ?? quotas.music;
    const room = quota.limit ? Math.max(0, quota.remaining ?? 0) : songs.length;
    const now = songs.slice(0, room);
    const later = songs.slice(room);
    await this.mark(later, 'waiting', 'limit');
    if (now.length) await this.send(user, now, false);
  }

  /** Requests songs, one request per artist, and records each outcome. */
  private async send(
    user: User,
    songs: MediaListSong[],
    needsApproval: boolean
  ): Promise<void> {
    const byArtist = new Map<string, MediaListSong[]>();
    for (const song of songs) {
      if (!song.artistMbid || !song.recordingMbid) continue;
      byArtist.set(song.artistMbid, [
        ...(byArtist.get(song.artistMbid) ?? []),
        song,
      ]);
    }
    for (const [artistMbid, ofArtist] of byArtist) {
      for (let i = 0; i < ofArtist.length; i += MAX_SONGS_PER_REQUEST) {
        await this.sendGroup(
          user,
          artistMbid,
          ofArtist.slice(i, i + MAX_SONGS_PER_REQUEST),
          needsApproval
        );
      }
    }
  }

  /**
   * Marks songs already covered: those in another open request follow it
   * (and are re-requested if it's declined); the rest are here.
   */
  private async markCovered(
    songs: MediaListSong[],
    covered?: Map<string, SongCovered>
  ): Promise<void> {
    if (!songs.length) return;
    const open = await getRepository(SongRequest).find({
      select: { id: true, recordingMbid: true, status: true },
      where: {
        recordingMbid: In(songs.map((s) => s.recordingMbid as string)),
        status: In([MediaRequestStatus.PENDING, MediaRequestStatus.APPROVED]),
        request: { status: Not(MediaRequestStatus.DECLINED) },
      },
      relations: { request: true },
    });
    const here: MediaListSong[] = [];
    for (const song of songs) {
      const by = open.find((o) => o.recordingMbid === song.recordingMbid);
      if (by) {
        await this.mark(
          [song],
          by.request.status === MediaRequestStatus.PENDING
            ? 'approval'
            : 'requested',
          null,
          by.request.id
        );
      } else {
        const by = covered?.get(song.recordingMbid as string);
        if (by?.by === 'album') {
          // Its page follows that album: on its way until it's here.
          await getRepository(MediaListSong).update(
            { id: song.id, state: Not('removed') },
            { state: 'here', problem: null, albumMbid: by.albumMbid }
          );
        } else {
          here.push(song);
        }
      }
    }
    await this.mark(here, 'here');
  }

  private async sendGroup(
    user: User,
    artistMbid: string,
    songs: MediaListSong[],
    needsApproval: boolean
  ): Promise<void> {
    try {
      const request = await MediaRequest.requestMusic(
        {
          artistMbid,
          songs: songs.map((s) => s.recordingMbid as string),
        },
        user,
        { needsApproval, fromPlaylist: true }
      );
      const asked = new Set((request.songs ?? []).map((s) => s.recordingMbid));
      await this.mark(
        songs.filter((s) => asked.has(s.recordingMbid as string)),
        needsApproval || request.overQuota ? 'approval' : 'requested',
        null,
        request.id
      );
      // The rest were already here or requested.
      await this.markCovered(
        songs.filter((s) => !asked.has(s.recordingMbid as string)),
        songsCoveredBy.get(request)
      );
    } catch (e) {
      if (e instanceof NoAlbumsAvailableError) {
        await this.markCovered(songs, e.covered);
      } else if (e instanceof QuotaRestrictedError) {
        await this.mark(songs, 'waiting', 'limit');
      } else if (e instanceof RequestPermissionError) {
        await this.mark(songs, 'failed', e.message);
      } else if (
        e instanceof InvalidMusicRequestError ||
        e instanceof NotTheArtistsSongError ||
        e instanceof UnrequestableSongError ||
        e instanceof BlocklistedMediaError
      ) {
        // One bad song fails the group: bisect to isolate it and request the
        // rest in as few requests as possible.
        if (songs.length > 1) {
          const half = Math.ceil(songs.length / 2);
          for (const part of [songs.slice(0, half), songs.slice(half)]) {
            await this.sendGroup(user, artistMbid, part, needsApproval);
          }
        } else {
          await this.mark(songs, 'failed', e.message.slice(0, 250));
        }
      } else {
        // MusicBrainz or Lidarr unreachable: retry next pass.
        logger.warn('Could not request songs from a playlist', {
          label: LABEL,
          errorMessage: describe(e),
        });
      }
    }
  }
}

const playlists = new Playlists();
/** Notifies the owner that the playlist source can't be read. */
const tellUnreadable = async (list: MediaList, problem: string) => {
  try {
    const owner = await getRepository(User).findOne({
      where: { id: list.ownerId },
    });
    if (!owner) return;
    notificationManager.sendNotification(Notification.PLAYLIST_UPDATE, {
      subject: `${list.name}: its playlist can’t be read`,
      message: `${problem} New songs on it aren’t requested until it can be.`,
      notifyAdmin: false,
      notifySystem: false,
      notifyUser: owner,
      actionUrl: `/lists/${list.id}`,
      actionUrlTitle: 'View Playlist',
    });
  } catch (e) {
    logger.error('Could not tell a playlist can’t be read', {
      label: LABEL,
      listId: list.id,
      errorMessage: describe(e),
    });
  }
};

export default playlists;
