import ListenBrainzAPI from '@server/api/listenbrainz';
import { isMbid } from '@server/api/musicbrainz';
import type { MusicAlbumResult } from '@server/models/Music';
import { mapFreshRelease } from '@server/models/Music';

/** ListenBrainz's albums of the last two weeks, newest first, each once. */
export const newReleases = async (): Promise<MusicAlbumResult[]> => {
  const found = await new ListenBrainzAPI().getFreshReleases();
  const albums = new Map<string, MusicAlbumResult>();
  for (const release of [...(found.payload?.releases ?? [])].sort((a, b) =>
    (b.release_date ?? '').localeCompare(a.release_date ?? '')
  )) {
    const id = release.release_group_mbid;
    if (isMbid(id) && !albums.has(id)) {
      albums.set(id, mapFreshRelease(release));
    }
  }
  return [...albums.values()];
};
