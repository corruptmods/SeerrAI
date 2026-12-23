import { hasPermission, Permission } from '@server/lib/permissions';

/** Everyone listed whose permissions the viewer may change. */
export const editableIds = (
  users: { id: number }[],
  viewerId?: number
): number[] =>
  users.map(({ id }) => id).filter((id) => id !== 1 && id !== viewerId);

/** The permissions these people share, or undefined when they differ. */
export const sharedPermissions = (
  users: { permissions: number }[]
): number | undefined => {
  const first = users[0]?.permissions;
  // An admin has every permission, whatever else is set.
  return users.every(
    ({ permissions }) =>
      permissions === first ||
      (hasPermission(Permission.ADMIN, permissions) &&
        hasPermission(Permission.ADMIN, first))
  )
    ? first
    : undefined;
};
