import { musicBrainz } from '@server/api/musicbrainz';
import { MediaRequestStatus, MediaStatus } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import MusicAlbum from '@server/entity/MusicAlbum';
import SongRequest from '@server/entity/SongRequest';
import { songFetchProblem } from '@server/lib/music/songFetchReady';
import type { SongRelease, SongVersion } from '@server/lib/music/songs';
import {
  albumFor,
  normalizeTitle,
  otherTake,
  singleFor,
  toVersion,
} from '@server/lib/music/songs';
import { getSettings, soulseekOf } from '@server/lib/settings';
import { In } from 'typeorm';

/*
 * A song only on other artists' compilations has nowhere to go in Lidarr,
 * which can't add Various Artists. When the artist has the same song on a
 * release of their own in another recording, Lidarr imports the song as that
 * release's track, so it lands in the music library like any other. The file
 * comes from Soulseek alone, where a file's length tells the recordings
 * apart: a release named as the stand-in would hold the other recording.
 */

/** The release and track a song is imported as. */
export interface StandIn {
  release: SongRelease;
  /** The track's own recording. */
  recordingMbid: string;
}

/** Whether songs can be imported as another recording's track. */
export const standInsOn = (): boolean =>
  !songFetchProblem() && !!soulseekOf(getSettings().music);

/** Album statuses that leave its tracks free: nothing here or coming. */
const FREE = [MediaStatus.UNKNOWN, MediaStatus.DELETED];

/** Releases among these with something here, coming, or a song filed there. */
const taken = async (releases: string[]): Promise<Set<string>> => {
  const albums = await getRepository(MusicAlbum).find({
    select: { id: true, mbId: true, status: true },
    where: { mbId: In(releases) },
  });
  const songs = await getRepository(SongRequest).find({
    select: { id: true, sourceAlbumMbid: true },
    where: {
      sourceAlbumMbid: In(releases),
      status: In([
        MediaRequestStatus.PENDING,
        MediaRequestStatus.APPROVED,
        MediaRequestStatus.COMPLETED,
      ]),
    },
  });
  return new Set([
    ...albums
      .filter((album) => !FREE.includes(album.status))
      .map((album) => album.mbId as string),
    ...songs.map((song) => song.sourceAlbumMbid as string),
  ]);
};

/**
 * Where to import this song: the artist's own release with the same song, of
 * the same take (never a live one for a studio one), nearest in length. Only
 * for a song of known length. Throws when MusicBrainz can't be reached.
 */
export const standInFor = async (
  version: SongVersion,
  /** Releases asked for along with it. */
  alsoWanted: string[] = []
): Promise<StandIn | undefined> => {
  const { length } = version;
  if (!length || !standInsOn()) return undefined;
  const named = (v: SongVersion) => `${v.title} ${v.version ?? ''}`;
  const found = await musicBrainz().searchRecordings(
    version.songTitle,
    [version.artistMbid],
    { limit: 50 },
    'background'
  );
  const choices = (found.recordings ?? [])
    .map(toVersion)
    .filter((own): own is SongVersion => !!own)
    .filter(
      (own) =>
        own.mbId !== version.mbId &&
        own.artistMbid === version.artistMbid &&
        normalizeTitle(own.songTitle) === normalizeTitle(version.songTitle) &&
        !otherTake(named(own), named(version)) &&
        !otherTake(named(version), named(own))
    )
    .flatMap((own) => {
      const release = singleFor(own) ?? albumFor(own);
      return release ? [{ release, recordingMbid: own.mbId, own }] : [];
    })
    .sort(
      (a, b) =>
        Math.abs((a.own.length ?? 0) - length) -
        Math.abs((b.own.length ?? 0) - length)
    );
  if (!choices.length) return undefined;
  const busy = await taken(choices.map((choice) => choice.release.mbId));
  const choice = choices.find(
    ({ release }) =>
      !busy.has(release.mbId) && !alsoWanted.includes(release.mbId)
  );
  return (
    choice && { release: choice.release, recordingMbid: choice.recordingMbid }
  );
};
