import PlexAPI from '@server/api/plexapi';
import type { LidarrTrack } from '@server/api/servarr/lidarr';
import type { SlskdResponse, SlskdTransfer } from '@server/api/slskd';
import SlskdAPI, {
  SlskdRefused,
  endedByRestart,
  transferIs,
} from '@server/api/slskd';
import { getRepository } from '@server/datasource';
import DirectSong from '@server/entity/DirectSong';
import type { PlaylistSongState } from '@server/entity/MediaList';
import { MediaListSong } from '@server/entity/MediaList';
import type SongRequest from '@server/entity/SongRequest';
import { User } from '@server/entity/User';
import { featureEnabled } from '@server/lib/features';
import { isConnected } from '@server/lib/mediaServers';
import { musicReady } from '@server/lib/music/access';
import {
  NotAudio,
  TAGGABLE,
  flacLength,
  withTags,
} from '@server/lib/music/audioTags';
import {
  chartSongTitle,
  creditedNames,
  plainName,
} from '@server/lib/music/charts';
import {
  addToLibrary,
  artistInLibrary,
  downloadedFile,
  folderProblem,
} from '@server/lib/music/musicFolder';
import {
  SOULSEEK_FOLDER,
  clearDownload,
} from '@server/lib/music/soulseekCleanup';
import { chooseSharer, soulseekQuery } from '@server/lib/music/soulseekSongs';
import { Permission } from '@server/lib/permissions';
import { getSettings, soulseekOf } from '@server/lib/settings';
import logger from '@server/logger';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { In, IsNull } from 'typeorm';

/*
 * Playlist songs Lidarr has nowhere to put: MusicBrainz doesn't have them, or
 * only on others' compilations with no release of the artist's own to import
 * them as (lib/music/standIn goes first). With Settings → Music's "Save Other
 * Songs Directly" on, each is downloaded from a Soulseek sharer, told from
 * other versions by its length, named inside the file, and saved into the music
 * library by Seerr itself (lib/music/musicFolder).
 *
 * Only for people whose music requests need no approval, and within their song
 * limit: there is no request an admin could approve.
 */

const LABEL = 'Direct Songs';

/** States of a playlist song Lidarr can't take (yet). */
const UNPLACED: PlaylistSongState[] = ['unmatched', 'failed'];
/** With being matched again, as happens weekly or when asked. */
const WANTED: PlaylistSongState[] = [...UNPLACED, 'matching'];
/** Why a song failed when Lidarr has nowhere for it. */
const NOWHERE = /only on compilations/;

/** Songs downloaded at once. */
export const MOST_AT_ONCE = 3;
/** Waits after searches that found nothing; the last one repeats. */
export const LOOK_AGAIN_MS = [1, 2, 4, 7].map(
  (days) => days * 24 * 60 * 60_000
);
/** While slskd or the folders can't be reached. */
const SOON_MS = 30 * 60_000;
/** A sharer is given this long in all, and this long to start. */
const DOWNLOAD_GIVE_UP_MS = 6 * 60 * 60_000;
const QUEUE_GIVE_UP_MS = 2 * 60 * 60_000;
/** Larger than any one song. */
const MAX_SONG_BYTES = 400 * 1024 ** 2;
/** A file may be this far off the song's length. */
const SAME_LENGTH_MS = 3000;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** This sharer's file won't do; another is tried. */
class SharerProblem extends Error {}

export const directSongsOn = (): boolean =>
  !!getSettings().music.directSongs && musicReady();

/** The last thing that kept songs from being saved, for the Health page. */
let problem: string | undefined;
export const directSongsProblem = (): string | undefined =>
  directSongsOn() ? problem : undefined;

/** A song's title, artist and length in whole seconds. */
export const directKey = (
  song: Pick<MediaListSong, 'title' | 'artistName'> & { length: number }
): string =>
  `${plainName(song.title)}|${plainName(song.artistName)}|${Math.round(
    song.length / 1000
  )}`.slice(0, 500);

/** Whether the user's music requests go through without an admin. */
const mayDownload = (user: User): boolean =>
  featureEnabled('music', user) &&
  user.hasPermission([Permission.REQUEST, Permission.REQUEST_MUSIC], {
    type: 'or',
  }) &&
  user.hasPermission(
    [
      Permission.MANAGE_REQUESTS,
      Permission.AUTO_APPROVE,
      Permission.AUTO_APPROVE_MUSIC,
    ],
    { type: 'or' }
  );

class DirectSongs {
  private ticking = false;

  public isRunning(): boolean {
    return this.ticking;
  }

  /** Runs each minute: takes on new songs and moves each along. */
  public async tick(now = Date.now()): Promise<void> {
    if (this.ticking || !directSongsOn()) return;
    this.ticking = true;
    try {
      await this.dropUnwanted();
      await this.plan();
      const songs = await getRepository(DirectSong).find({
        where: { status: In(['searching', 'downloading']) },
        order: { id: 'ASC' },
      });
      if (!songs.length) return;
      problem = await folderProblem();
      if (problem) {
        logger.warn('Songs can’t be saved into the music library', {
          label: LABEL,
          reason: problem,
        });
        return;
      }
      let downloading = 0;
      for (const song of songs.filter((s) => s.status === 'downloading')) {
        await this.step(song, () => this.follow(song, now));
        if (song.status === 'downloading') downloading += 1;
      }
      // One search a tick: each takes a while, and slskd does one at a time.
      const next = songs.find(
        (s) =>
          s.status === 'searching' &&
          (!s.searchAgainAt || s.searchAgainAt.getTime() <= now)
      );
      if (next && downloading < MOST_AT_ONCE) {
        await this.step(next, () => this.search(next, now));
      }
    } finally {
      this.ticking = false;
    }
  }

  private slskd(): SlskdAPI {
    const soulseek = soulseekOf(getSettings().music);
    if (!soulseek) {
      throw new Error('Soulseek is not set up in Settings → Services.');
    }
    return new SlskdAPI(soulseek);
  }

  /** Stops songs no playlist needs here any more: taken off, or requested. */
  private async dropUnwanted(): Promise<void> {
    const repo = getRepository(DirectSong);
    const active = await repo.find({
      where: { status: In(['searching', 'downloading']) },
    });
    if (!active.length) return;
    const wanted = new Set(
      (
        await getRepository(MediaListSong).find({
          select: { id: true, directId: true },
          where: {
            directId: In(active.map((song) => song.id)),
            state: In(WANTED),
          },
        })
      ).map((song) => song.directId)
    );
    for (const song of active) {
      if (wanted.has(song.id)) continue;
      try {
        await this.clear(song);
      } catch {
        // slskd isn't answering: its folder is swept later.
      }
      await getRepository(MediaListSong).update(
        { directId: song.id },
        { directId: null }
      );
      await repo.delete(song.id);
    }
  }

  /** Takes on playlist songs Lidarr has nowhere to put. */
  private async plan(): Promise<void> {
    const songs = (
      await getRepository(MediaListSong).find({
        where: { state: In(UNPLACED), directId: IsNull() },
        order: { id: 'ASC' },
      })
    ).filter(
      (song) =>
        !!song.length &&
        !!song.requestForId &&
        (song.state === 'unmatched' || NOWHERE.test(song.problem ?? ''))
    );
    const room = new Map<number, number>();
    for (const song of songs) {
      const key = directKey({ ...song, length: song.length! });
      const known = await getRepository(DirectSong).findOne({ where: { key } });
      if (known) {
        await this.link(song, known);
        continue;
      }
      const userId = song.requestForId!;
      if (!room.has(userId)) {
        const user = await getRepository(User).findOne({
          where: { id: userId },
        });
        const quotas = user && mayDownload(user) ? await user.getQuota() : null;
        const quota = quotas && (quotas.song ?? quotas.music);
        room.set(
          userId,
          !quota ? 0 : quota.limit ? (quota.remaining ?? 0) : Infinity
        );
      }
      const left = room.get(userId)!;
      if (left <= 0) continue;
      room.set(userId, left - 1);
      await this.link(
        song,
        await getRepository(DirectSong).save(
          new DirectSong({
            key,
            title: song.title,
            artistName: song.artistName,
            length: song.length!,
            albumTitle: song.catalog?.album ?? null,
            trackNumber: song.catalog?.trackNumber ?? null,
            mainArtist: song.catalog?.artistName ?? null,
            userId,
            status: 'searching',
            tried: [],
          })
        )
      );
    }
  }

  private async link(song: MediaListSong, direct: DirectSong): Promise<void> {
    await getRepository(MediaListSong).update(
      { id: song.id, state: In(UNPLACED) },
      direct.status === 'done'
        ? { directId: direct.id, state: 'here', problem: null }
        : { directId: direct.id }
    );
  }

  /** Looks for a song again at the next tick, from every sharer. */
  public async searchNow(id: number): Promise<void> {
    await getRepository(DirectSong).update(
      { id, status: 'searching' },
      { searchAgainAt: null, searches: 0, tried: [] }
    );
  }

  /** One step for a song; its trouble never holds up the others. */
  private async step(
    song: DirectSong,
    work: () => Promise<void>
  ): Promise<void> {
    try {
      await work();
    } catch (e) {
      if (e instanceof SharerProblem) {
        logger.info('A sharer’s song didn’t work out; trying another', {
          label: LABEL,
          song: song.title,
          reason: e.message,
        });
        if (song.download) song.tried.push(song.download.username);
        await this.clear(song).catch(() => undefined);
        await this.searchAgain(song, null);
        return;
      }
      logger.warn('Could not get on with a song yet', {
        label: LABEL,
        song: song.title,
        errorMessage: message(e),
      });
      if (song.status === 'searching') {
        await this.searchAgain(song, new Date(Date.now() + SOON_MS));
      }
    }
  }

  private async searchAgain(song: DirectSong, at: Date | null): Promise<void> {
    Object.assign(song, {
      status: 'searching',
      download: null,
      percent: null,
      startedAt: null,
      searchAgainAt: at,
    });
    await getRepository(DirectSong).save(song);
  }

  private async search(song: DirectSong, now: number): Promise<void> {
    const slskd = this.slskd();
    const title = chartSongTitle(song.title);
    const artist = song.mainArtist ?? creditedNames(song.artistName).at(-1)!;
    const answers = await slskd.search(soulseekQuery(artist, title));
    const choice = chooseSharer(
      answers.map((answer): SlskdResponse => ({
        ...answer,
        files: (answer.files ?? []).filter(
          (file) => TAGGABLE.test(file.filename) && file.size <= MAX_SONG_BYTES
        ),
      })),
      [
        {
          song: { recordingMbid: '' } as SongRequest,
          track: {
            id: 0,
            albumId: 0,
            title,
            duration: song.length,
            hasFile: false,
          } satisfies LidarrTrack,
        },
      ],
      song.albumTitle ?? title,
      artist,
      new Set(song.tried),
      { byLength: true }
    );
    if (!choice) {
      const wait =
        LOOK_AGAIN_MS[Math.min(song.searches, LOOK_AGAIN_MS.length - 1)];
      song.searches += 1;
      // Sharers come and go, and a file that failed may be fine next time.
      song.tried = [];
      await this.searchAgain(song, new Date(now + wait));
      return;
    }
    const [file] = choice.files;
    const folder = `${SOULSEEK_FOLDER}/one-${song.id}-${now.toString(36)}`;
    let batch: string;
    try {
      batch = await slskd.download(
        choice.username,
        [{ filename: file.path, size: file.size }],
        folder
      );
    } catch (e) {
      if (!(e instanceof SlskdRefused)) throw e;
      song.tried.push(choice.username);
      await this.searchAgain(song, null);
      return;
    }
    Object.assign(song, {
      status: 'downloading',
      percent: 0,
      searchAgainAt: null,
      startedAt: new Date(now),
      download: {
        username: choice.username,
        path: file.path,
        size: file.size,
        folder,
        batch,
      },
    });
    await getRepository(DirectSong).save(song);
    logger.info('Taking a song from a Soulseek sharer', {
      label: LABEL,
      song: song.title,
    });
  }

  private async transfersOf(
    slskd: SlskdAPI,
    song: DirectSong
  ): Promise<SlskdTransfer[]> {
    return song.download
      ? ((await slskd.getBatch(song.download.batch))?.transfers ?? [])
      : [];
  }

  private async follow(song: DirectSong, now: number): Promise<void> {
    const slskd = this.slskd();
    const [transfer] = await this.transfersOf(slskd, song);
    if (!transfer) {
      throw new SharerProblem('slskd no longer has the download.');
    }
    if (endedByRestart(transfer)) {
      // Not the sharer's doing: asked for again, of anyone.
      await this.clear(song);
      await this.searchAgain(song, null);
      return;
    }
    if (
      transferIs(transfer, 'Completed') &&
      !transferIs(transfer, 'Succeeded')
    ) {
      throw new SharerProblem(
        transfer.exception || transfer.state.replace(/^Completed,\s*/, '')
      );
    }
    const since = now - (song.startedAt?.getTime() ?? now);
    if (since > DOWNLOAD_GIVE_UP_MS) {
      throw new SharerProblem('It took too long.');
    }
    if (!transferIs(transfer, 'Succeeded')) {
      const have = transfer.bytesTransferred ?? 0;
      if (!have && since > QUEUE_GIVE_UP_MS) {
        throw new SharerProblem('Waited too long in the sharer’s queue.');
      }
      song.percent = Math.min(
        99,
        Math.floor((have / (transfer.size || 1)) * 100)
      );
      await getRepository(DirectSong).save(song);
      return;
    }
    await this.save(song, slskd, transfer);
  }

  /** Names the finished file, saves it into the library and clears up. */
  private async save(
    song: DirectSong,
    slskd: SlskdAPI,
    transfer: SlskdTransfer
  ): Promise<void> {
    const from = await downloadedFile(song.download!.folder);
    if (!from) throw new Error('The finished song isn’t in slskd’s folder.');
    if ((await fs.stat(from)).size > MAX_SONG_BYTES) {
      throw new SharerProblem('The file is too large for a song.');
    }
    const names = creditedNames(song.artistName);
    const albumArtist =
      (await artistInLibrary([
        ...names,
        ...(song.mainArtist ? [song.mainArtist] : []),
      ])) ??
      song.mainArtist ??
      names[0];
    const title = chartSongTitle(song.title);
    const tags = {
      title: song.title,
      artist: song.artistName,
      albumArtist,
      album: song.albumTitle ?? title,
      trackNumber: song.albumTitle ? song.trackNumber : 1,
    };
    const extension = path.extname(from).toLowerCase();
    const file = await fs.readFile(from);
    let named: Buffer;
    try {
      const length = extension === '.flac' ? flacLength(file) : null;
      if (length && Math.abs(length - song.length) > SAME_LENGTH_MS) {
        throw new NotAudio('The file is another version of the song.');
      }
      named = withTags(file, from, tags);
    } catch (e) {
      if (e instanceof NotAudio) throw new SharerProblem(e.message);
      throw e;
    }
    const saved = await addToLibrary(named, extension, tags);
    Object.assign(song, {
      status: 'done',
      percent: null,
      savedPath: saved.path,
      searchAgainAt: null,
    });
    await getRepository(DirectSong).save(song);
    await getRepository(MediaListSong).update(
      { directId: song.id, state: In(WANTED) },
      { state: 'here', problem: null }
    );
    logger.info(
      saved.added
        ? 'Saved a song into the music library'
        : 'A song was in the music library already',
      { label: LABEL, song: song.title }
    );
    await clearDownload(slskd, [transfer], song.download!.folder).catch((e) =>
      // Its folder is swept later.
      logger.debug('Could not clear a finished song download', {
        label: LABEL,
        errorMessage: message(e),
      })
    );
    if (saved.added) await this.tellPlex();
  }

  /** Has Plex look for new music, as it may not watch the folder itself. */
  private async tellPlex(): Promise<void> {
    const { plex } = getSettings();
    const libraries = (plex.musicLibraries ?? []).filter((l) => l.enabled);
    if (!isConnected('plex') || !plex.ip || !libraries.length) return;
    try {
      const admin = await getRepository(User).findOne({
        select: { id: true, plexToken: true },
        where: { id: 1 },
      });
      const api = new PlexAPI({ plexToken: admin?.plexToken });
      for (const library of libraries) await api.scanLibrary(library.id);
    } catch (e) {
      logger.debug('Could not have Plex look for new music', {
        label: LABEL,
        errorMessage: message(e),
      });
    }
  }

  private async clear(song: DirectSong): Promise<void> {
    if (!song.download) return;
    const slskd = this.slskd();
    await clearDownload(
      slskd,
      await this.transfersOf(slskd, song),
      song.download.folder
    );
  }
}

const directSongs = new DirectSongs();
export default directSongs;
