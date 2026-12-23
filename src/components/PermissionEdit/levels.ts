import { Permission } from '@server/lib/permissions';

/*
 * What the permission page's switches and levels do to a permission value.
 * Pure, and arithmetic rather than bitwise: Auto-Approve Music is 2^31.
 */

export type RequestKind = 'movie' | 'tv' | 'music';

export type RequestColumnId =
  'request' | 'autoapprove' | 'autorequest' | 'request4k' | 'autoapprove4k';

interface RequestColumn {
  /** Covers every kind, music too, whether or not it is set up yet. */
  all: Permission;
  kinds: Partial<Record<RequestKind, Permission>>;
  /** Does nothing without this column for the same kind. */
  needs?: RequestColumnId;
  is4k?: boolean;
  /** Comes with Manage Requests. */
  approval?: boolean;
}

export const REQUEST_COLUMNS: Record<RequestColumnId, RequestColumn> = {
  request: {
    all: Permission.REQUEST,
    kinds: {
      movie: Permission.REQUEST_MOVIE,
      tv: Permission.REQUEST_TV,
      music: Permission.REQUEST_MUSIC,
    },
  },
  autoapprove: {
    all: Permission.AUTO_APPROVE,
    kinds: {
      movie: Permission.AUTO_APPROVE_MOVIE,
      tv: Permission.AUTO_APPROVE_TV,
      music: Permission.AUTO_APPROVE_MUSIC,
    },
    needs: 'request',
    approval: true,
  },
  autorequest: {
    all: Permission.AUTO_REQUEST,
    kinds: {
      movie: Permission.AUTO_REQUEST_MOVIE,
      tv: Permission.AUTO_REQUEST_TV,
    },
    needs: 'request',
  },
  request4k: {
    all: Permission.REQUEST_4K,
    kinds: {
      movie: Permission.REQUEST_4K_MOVIE,
      tv: Permission.REQUEST_4K_TV,
    },
    is4k: true,
  },
  autoapprove4k: {
    all: Permission.AUTO_APPROVE_4K,
    kinds: {
      movie: Permission.AUTO_APPROVE_4K_MOVIE,
      tv: Permission.AUTO_APPROVE_4K_TV,
    },
    needs: 'request4k',
    is4k: true,
    approval: true,
  },
};

/** Permissions that come with another one. */
export const GRANTED_BY: Partial<Record<Permission, Permission>> = {
  [Permission.REQUEST_ADVANCED]: Permission.MANAGE_REQUESTS,
  [Permission.REQUEST_VIEW]: Permission.MANAGE_REQUESTS,
  [Permission.RECENT_VIEW]: Permission.MANAGE_REQUESTS,
  [Permission.WATCHLIST_VIEW]: Permission.MANAGE_REQUESTS,
  [Permission.CREATE_ISSUES]: Permission.MANAGE_ISSUES,
  [Permission.VIEW_ISSUES]: Permission.MANAGE_ISSUES,
  [Permission.VIEW_BLOCKLIST]: Permission.MANAGE_BLOCKLIST,
};

/** Whether the value itself has the permission: Admin is no wildcard here. */
const has = (value: number, permission: Permission): boolean =>
  Math.floor(value / permission) % 2 === 1;

const give = (value: number, ...permissions: Permission[]): number =>
  permissions.reduce<number>((sum, p) => (has(sum, p) ? sum : sum + p), value);

const take = (value: number, ...permissions: Permission[]): number =>
  permissions.reduce<number>((sum, p) => (has(sum, p) ? sum - p : sum), value);

const kindsOf = (column: RequestColumn): Permission[] =>
  Object.values(column.kinds);

const everyBitOf = (column: RequestColumn): Permission[] => [
  column.all,
  ...kindsOf(column),
];

/** A column held kind by kind is held whole; a whole one needs no kinds. */
const fold = (value: number, column: RequestColumn): number =>
  has(value, column.all) || kindsOf(column).every((p) => has(value, p))
    ? give(take(value, ...kindsOf(column)), column.all)
    : value;

const holdsKind = (
  value: number,
  column: RequestColumn,
  kind: RequestKind
): boolean => {
  const permission = column.kinds[kind];
  return !!permission && (has(value, column.all) || has(value, permission));
};

export interface SwitchState {
  checked: boolean;
  disabled: boolean;
}

/** One switch of the Requesting table. */
export const requestSwitch = (
  value: number,
  id: RequestColumnId,
  kind: RequestKind,
  has4k = true
): SwitchState => {
  const column = REQUEST_COLUMNS[id];
  const admin = has(value, Permission.ADMIN);
  if (
    (column.is4k && !has4k) ||
    (!admin &&
      column.needs &&
      !holdsKind(value, REQUEST_COLUMNS[column.needs], kind))
  ) {
    return { checked: false, disabled: true };
  }
  if (admin || (column.approval && has(value, Permission.MANAGE_REQUESTS))) {
    return { checked: true, disabled: true };
  }
  return { checked: holdsKind(value, column, kind), disabled: false };
};

/** The value with one switch of the Requesting table turned over. */
export const toggleRequest = (
  value: number,
  id: RequestColumnId,
  kind: RequestKind
): number => {
  const column = REQUEST_COLUMNS[id];
  const permission = column.kinds[kind];
  if (!permission) {
    return value;
  }
  if (!holdsKind(value, column, kind)) {
    return fold(give(value, permission), column);
  }
  // Held whole, the other kinds keep theirs.
  return has(value, column.all)
    ? take(give(take(value, column.all), ...kindsOf(column)), permission)
    : take(value, permission);
};

/** Any other permission's switch. */
export const permissionSwitch = (
  value: number,
  permission: Permission
): SwitchState => {
  const parent = GRANTED_BY[permission];
  const granted =
    has(value, Permission.ADMIN) || (!!parent && has(value, parent));
  return { checked: granted || has(value, permission), disabled: granted };
};

export const togglePermission = (
  value: number,
  permission: Permission
): number =>
  has(value, permission) ? take(value, permission) : give(value, permission);

export type Level = 'request' | 'trusted' | 'manager' | 'admin';

const MANAGES = [
  Permission.MANAGE_REQUESTS,
  Permission.MANAGE_ISSUES,
  Permission.MANAGE_USERS,
  Permission.MANAGE_BLOCKLIST,
];

/**
 * The level a permission value amounts to; undefined (Custom) when none
 * fits. What someone sees, reports or may choose doesn't change the level;
 * what they can request, approve and manage does.
 */
export const levelOf = (
  value: number,
  musicReady = true
): Level | undefined => {
  if (has(value, Permission.ADMIN)) {
    return 'admin';
  }
  const kinds: RequestKind[] = musicReady
    ? ['movie', 'tv', 'music']
    : ['movie', 'tv'];
  const { request, autoapprove, autoapprove4k } = REQUEST_COLUMNS;
  if (!kinds.every((kind) => holdsKind(value, request, kind))) {
    return undefined;
  }
  if (
    has(value, Permission.MANAGE_REQUESTS) &&
    has(value, Permission.MANAGE_ISSUES)
  ) {
    return 'manager';
  }
  if (MANAGES.some((permission) => has(value, permission))) {
    return undefined;
  }
  if (kinds.every((kind) => holdsKind(value, autoapprove, kind))) {
    return 'trusted';
  }
  return kinds.some(
    (kind) =>
      holdsKind(value, autoapprove, kind) ||
      holdsKind(value, autoapprove4k, kind)
  )
    ? undefined
    : 'request';
};

/**
 * The value moved to a level: what they can request, approve and manage
 * follows the level, and what they see, report or may choose stays.
 */
export const withLevel = (value: number, level: Level): number => {
  if (level === 'admin') {
    return give(value, Permission.ADMIN);
  }
  const { request, autoapprove, autoapprove4k } = REQUEST_COLUMNS;
  const requests = give(
    take(value, Permission.ADMIN, ...kindsOf(request)),
    request.all
  );
  if (level === 'manager') {
    return give(requests, Permission.MANAGE_REQUESTS, Permission.MANAGE_ISSUES);
  }
  const plain = take(requests, ...MANAGES, ...everyBitOf(autoapprove));
  return level === 'trusted'
    ? give(plain, autoapprove.all)
    : take(plain, ...everyBitOf(autoapprove4k));
};

/** The level a value is with nothing added to it; undefined otherwise. */
export const exactLevelOf = (value: number): Level | undefined => {
  const level = levelOf(value);
  if (!level || level === 'admin') {
    return level;
  }
  // Neither does anything, and no page shows them.
  let plain = take(value, Permission.VOTE, Permission.MANAGE_SETTINGS);
  for (const column of Object.values(REQUEST_COLUMNS)) {
    plain =
      column.approval && has(plain, Permission.MANAGE_REQUESTS)
        ? take(plain, ...everyBitOf(column))
        : fold(plain, column);
  }
  for (const [permission, parent] of Object.entries(GRANTED_BY)) {
    if (has(plain, parent)) {
      plain = take(plain, Number(permission));
    }
  }
  return plain === withLevel(0, level) ? level : undefined;
};
