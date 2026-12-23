import { MediaStatus } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import MusicAlbum from '@server/entity/MusicAlbum';
import { In } from 'typeorm';

/**
 * Marks albums songs are about to be taken from as no longer deleted. An
 * album that was here and deleted would otherwise count its songs as done
 * (lib/music/completion) before they are fetched.
 */
export const songSourceWanted = async (albumMbids: string[]): Promise<void> => {
  if (!albumMbids.length) return;
  await getRepository(MusicAlbum).update(
    { mbId: In([...new Set(albumMbids)]), status: MediaStatus.DELETED },
    { status: MediaStatus.UNKNOWN }
  );
};
