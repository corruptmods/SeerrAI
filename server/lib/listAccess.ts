import { getRepository } from '@server/datasource';
import { MediaList } from '@server/entity/MediaList';

/**
 * Lists are private: only the owner and users they added can see one. Every
 * route resolves access here, so visibility is enforced in one place.
 */
export const loadAccessibleList = async (
  listId: number,
  userId: number
): Promise<{ list: MediaList; isOwner: boolean } | null> => {
  const list = await getRepository(MediaList).findOne({
    where: { id: listId },
    relations: { members: true },
  });

  if (!list) {
    return null;
  }

  if (list.ownerId === userId) {
    return { list, isOwner: true };
  }

  const isMember = (list.members ?? []).some(
    (member) => member.userId === userId
  );

  return isMember ? { list, isOwner: false } : null;
};

/** Ids of every list a user can see: their own plus those shared with them. */
export const accessibleListIds = async (userId: number): Promise<number[]> => {
  const [owned, shared] = await Promise.all([
    getRepository(MediaList).find({
      select: { id: true },
      where: { ownerId: userId },
      loadEagerRelations: false,
    }),
    getRepository(MediaList).find({
      select: { id: true },
      where: { members: { userId } },
      loadEagerRelations: false,
    }),
  ]);

  return [...new Set([...owned, ...shared].map((list) => list.id))];
};

export default loadAccessibleList;
