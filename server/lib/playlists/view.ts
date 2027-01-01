import { MediaRequestStatus, MediaStatus } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import DirectSong from '@server/entity/DirectSong';
import type { MediaList, PlaylistSongState } from '@server/entity/MediaList';
import { MediaListSong } from '@server/entity/MediaList';
import { MediaRequest } from '@server/entity/MediaRequest';
import MusicAlbum from '@server/entity/MusicAlbum';
import type { User } from '@server/entity/User';
import { featureEnabled } from '@server/lib/features';
import { musicReady } from '@server/lib/music/access';
import { addToMusicBrainzUrl } from '@server/lib/music/catalogSong';
import { directSongsOn } from '@server/lib/music/directSongs';
import { albumsWaitingToSearch } from '@server/lib/music/songFetchWaits';
import type { SongProgress } from '@server/lib/music/songProgress';
import { songProgress } from '@server/lib/music/songProgress';
import { getSettings } from '@server/lib/settings';
import { In, Not } from 'typeorm';

/** True when music is set up and enabled for this user. */
export const musicAllowed = (user: User | undefined): boolean =>
  !!user && musicReady() && featureEnabled('music', user);

/**
 * Why this user can't import a Spotify or Apple Music playlist, or re-read a
 * linked one: an admin turned importing off, for everyone or for them.
 */
export const importRefusal = (user: User | undefined): string | undefined => {
  if (!getSettings().music.playlists.importing) {
    return 'Importing playlists is turned off.';
  }
  if (user?.playlistLink === false) {
    return 'Importing playlists is turned off for your account.';
  }
  return undefined;
};

/**
 * A playlist song's displayed state. Requested songs follow their request:
 * approval, declined, or here once completed.
 */
export type PlaylistSongShown =
  | Exclude<PlaylistSongState, 'matched' | 'waiting' | 'removed'>
  | 'queued'
  | 'limit'
  | 'declined'
  /** Requested, but couldn't be fetched. */
  | 'notGot';

export interface PlaylistSongView {
  id: number;
  title: string;
  artistName: string;
  length: number | null;
  artistMbid: string | null;
  recordingMbid: string | null;
  albumMbid: string | null;
  state: PlaylistSongShown;
  problem: string | null;
  /** Progress of a requested song, when known. */
  progress: SongProgress | null;
  /** Its download by Seerr itself, when Lidarr can't take it. */
  direct: {
    step: 'searching' | 'waiting' | 'downloading' | 'here';
    percent: number | null;
    searchAgainAt: Date | null;
  } | null;
  /**
   * Harmony link prefilling MusicBrainz's add form from Deezer, for songs
   * MusicBrainz lacks but Deezer has.
   */
  addToMusicBrainz: string | null;
}

export interface PlaylistView {
  sourceUrl: string | null;
  sourceService: string | null;
  sourceName: string | null;
  sourceReadAt: Date | null;
  sourceProblem: string | null;
  /** Albums of its songs waiting to search again; retryable now. */
  waitingToSearch: number;
  songs: PlaylistSongView[];
}

const shownState = (
  song: MediaListSong,
  requestStatus: MediaRequestStatus | undefined
): PlaylistSongShown => {
  if (song.state === 'matched') return 'queued';
  if (song.state === 'waiting') {
    // A problem other than a limit (e.g. song requests off) shows as failed.
    return song.problem === 'limit'
      ? 'limit'
      : song.problem
        ? 'failed'
        : 'queued';
  }
  if (song.state === 'requested' || song.state === 'approval') {
    switch (requestStatus) {
      // Request deleted: Try again requests it afresh.
      case undefined:
        return song.requestId ? 'notGot' : 'requested';
      case MediaRequestStatus.PENDING:
        return 'approval';
      case MediaRequestStatus.DECLINED:
        return 'declined';
      case MediaRequestStatus.COMPLETED:
        return 'here';
      case MediaRequestStatus.FAILED:
        return 'notGot';
      default:
        return 'requested';
    }
  }
  return song.state as PlaylistSongShown;
};

/** States of a song Seerr itself may be getting. */
const DIRECT_STATES: PlaylistSongState[] = ['unmatched', 'failed', 'matching'];

/** A playlist's source and songs in order, for its page. */
export const playlistView = async (list: MediaList): Promise<PlaylistView> => {
  const songs = await getRepository(MediaListSong).find({
    where: { listId: list.id, state: Not('removed') },
    order: { position: 'ASC' },
  });
  const waitingToSearch = await albumsWaitingToSearch(
    songs
      .filter(
        (song) =>
          (song.state === 'requested' || song.state === 'approval') &&
          song.recordingMbid
      )
      .map((song) => song.recordingMbid!)
  );
  return {
    waitingToSearch,
    sourceUrl: list.sourceUrl ?? null,
    sourceService: list.sourceService ?? null,
    sourceName: list.sourceName ?? null,
    sourceReadAt: list.sourceReadAt ?? null,
    sourceProblem: list.sourceProblem ?? null,
    songs: await songViews(songs),
  };
};

/**
 * Albums among these that are requested or downloading and not yet in the
 * library in any edition.
 */
const albumsComing = async (mbIds: string[]): Promise<Set<string>> => {
  const unique = [...new Set(mbIds)];
  if (!unique.length) return new Set();
  const rows = await getRepository(MusicAlbum).find({
    select: { id: true, mbId: true, status: true },
    where: { mbId: In(unique) },
  });
  const here = new Set(
    rows
      .filter(
        (row) =>
          row.status === MediaStatus.AVAILABLE ||
          row.status === MediaStatus.PARTIALLY_AVAILABLE
      )
      .map((row) => row.mbId as string)
  );
  return new Set(
    rows
      .filter(
        (row) =>
          (row.status === MediaStatus.PENDING ||
            row.status === MediaStatus.PROCESSING) &&
          !here.has(row.mbId as string)
      )
      .map((row) => row.mbId as string)
  );
};

/** Playlist songs as shown, each following its request. */
export const songViews = async (
  songs: MediaListSong[]
): Promise<PlaylistSongView[]> => {
  const requestIds = [
    ...new Set(
      songs.map((s) => s.requestId).filter((id): id is number => !!id)
    ),
  ];
  const requests = requestIds.length
    ? await getRepository(MediaRequest).find({
        select: {
          id: true,
          status: true,
          requestedBy: { id: true },
          songs: {
            id: true,
            recordingMbid: true,
            status: true,
            singleMbid: true,
            singleTitle: true,
            sourceAlbumMbid: true,
            sourceAlbumTitle: true,
          },
        },
        relations: { songs: true, requestedBy: true },
        where: { id: In(requestIds) },
      })
    : [];
  // Use each song's own status: one failed song fails the request but not
  // its other songs.
  const statusOf = (song: MediaListSong) => {
    const request = requests.find((r) => r.id === song.requestId);
    const status =
      request?.songs?.find((s) => s.recordingMbid === song.recordingMbid)
        ?.status ?? request?.status;
    // A declined request by someone else counts as not got, so Try again
    // requests it in the owner's name.
    return status === MediaRequestStatus.DECLINED &&
      request?.requestedBy?.id !== song.requestForId
      ? MediaRequestStatus.FAILED
      : status;
  };
  const progress = await songProgress(
    requests.flatMap((request) => request.songs ?? [])
  );
  // A song left out of a request because its album covers it is here only
  // once that album is: until then it's on its way with the album.
  const coming = await albumsComing(
    songs.flatMap((song) =>
      song.state === 'here' && song.albumMbid ? [song.albumMbid] : []
    )
  );
  const directIds = songs.flatMap((song) => song.directId ?? []);
  const directs = new Map(
    (directIds.length
      ? await getRepository(DirectSong).find({
          where: { id: In([...new Set(directIds)]) },
        })
      : []
    ).map((direct) => [direct.id, direct])
  );
  const directOf = (song: MediaListSong): PlaylistSongView['direct'] => {
    const direct = song.directId ? directs.get(song.directId) : undefined;
    if (!direct) return null;
    if (direct.status === 'done') {
      return song.state === 'here'
        ? { step: 'here', percent: null, searchAgainAt: null }
        : null;
    }
    // Stopped with the setting; kept for when it is on again.
    if (!directSongsOn() || !DIRECT_STATES.includes(song.state)) return null;
    return {
      step:
        direct.status === 'downloading'
          ? 'downloading'
          : direct.searches > 0
            ? 'waiting'
            : 'searching',
      percent: direct.percent,
      searchAgainAt: direct.searchAgainAt,
    };
  };
  /** Being looked for or downloaded: on its way, as a requested song is. */
  const onItsWay = (song: MediaListSong) => {
    const step = directOf(song)?.step;
    return step === 'searching' || step === 'downloading';
  };
  return songs.map((song) => ({
    id: song.id,
    title: song.title,
    artistName: song.artistName,
    length: song.length ?? null,
    artistMbid: song.artistMbid ?? null,
    recordingMbid: song.recordingMbid ?? null,
    albumMbid: song.albumMbid ?? null,
    state:
      song.state === 'here' && song.albumMbid && coming.has(song.albumMbid)
        ? 'requested'
        : onItsWay(song)
          ? 'requested'
          : shownState(song, song.requestId ? statusOf(song) : undefined),
    direct: directOf(song),
    problem:
      song.state === 'failed' ||
      (song.state === 'waiting' && song.problem && song.problem !== 'limit')
        ? (song.problem ?? null)
        : null,
    progress:
      song.requestId && song.recordingMbid
        ? (progress.get(song.recordingMbid) ?? null)
        : null,
    addToMusicBrainz:
      song.state === 'unmatched' && song.catalog?.albumId
        ? addToMusicBrainzUrl(song.catalog.albumId)
        : null,
  }));
};
