import { getRepository } from '@server/datasource';
import { MediaList, MediaListSong } from '@server/entity/MediaList';
import type { MediaRequest } from '@server/entity/MediaRequest';
import { User } from '@server/entity/User';
import type { PlaylistRequestGroup } from '@server/interfaces/api/requestInterfaces';
import { accessibleListIds } from '@server/lib/listAccess';
import { songViews } from '@server/lib/playlists/view';
import type { SelectQueryBuilder } from 'typeorm';
import { In, Not } from 'typeorm';

/*
 * A playlist import makes many song requests at once, so request rows
 * (Recent Requests) show one card per playlist instead.
 */

/** Max playlist requests scanned to find playlists to show. */
const LOOK_BACK = 500;

/** Covers per playlist card. */
const COVERS = 4;

/** Subquery of request ids made from playlists. */
const playlistRequestIds = (query: SelectQueryBuilder<MediaRequest>) =>
  query
    .subQuery()
    .select('song.requestId')
    .from(MediaListSong, 'song')
    .where('song.requestId IS NOT NULL')
    .getQuery();

/** Excludes requests made from playlists. */
export const withoutPlaylistRequests = (
  query: SelectQueryBuilder<MediaRequest>
): SelectQueryBuilder<MediaRequest> =>
  query.andWhere(`request.id NOT IN ${playlistRequestIds(query)}`);

/**
 * One group per playlist behind this query's requests, newest first, with
 * song progress counts.
 */
export const playlistRequestGroups = async (
  query: SelectQueryBuilder<MediaRequest>,
  viewer: User,
  take: number
): Promise<PlaylistRequestGroup[]> => {
  const found = await query
    .clone()
    .andWhere(`request.id IN ${playlistRequestIds(query)}`)
    .select(['request.id', 'request.createdAt'])
    .orderBy('request.createdAt', 'DESC')
    .addOrderBy('request.id', 'DESC')
    .take(LOOK_BACK)
    .getMany();
  if (!found.length) return [];

  const madeAt = new Map(found.map((r) => [r.id, new Date(r.createdAt)]));
  const songs = await getRepository(MediaListSong).find({
    select: { listId: true, requestId: true },
    where: { requestId: In([...madeAt.keys()]) },
  });
  const latest = new Map<number, Date>();
  for (const song of songs) {
    const at = madeAt.get(song.requestId ?? 0);
    const seen = latest.get(song.listId);
    if (at && (!seen || at > seen)) latest.set(song.listId, at);
  }
  const listIds = [...latest.entries()]
    .sort((a, b) => b[1].getTime() - a[1].getTime())
    .slice(0, take)
    .map(([id]) => id);
  if (!listIds.length) return [];

  // Every playlist's songs in one go, not list by list.
  const [lists, openable, listSongs] = await Promise.all([
    getRepository(MediaList).find({ where: { id: In(listIds) } }),
    accessibleListIds(viewer.id),
    getRepository(MediaListSong).find({
      where: { listId: In(listIds), state: Not('removed') },
      order: { position: 'ASC' },
    }),
  ]);
  const views = await songViews(listSongs);
  const songsOf = (listId: number) =>
    views.filter((_, i) => listSongs[i].listId === listId);
  const importers = [
    ...new Set(
      lists.flatMap((list) =>
        list.sourceUserId && list.sourceUserId !== list.ownerId
          ? [list.sourceUserId]
          : []
      )
    ),
  ];
  const people = new Map(
    importers.length
      ? (await getRepository(User).find({ where: { id: In(importers) } })).map(
          (person) => [person.id, person]
        )
      : []
  );
  const groups: PlaylistRequestGroup[] = [];
  for (const id of listIds) {
    const list = lists.find((l) => l.id === id);
    if (!list) continue;
    const shown = songsOf(id);
    const count = (...states: string[]) =>
      shown.filter((s) => states.includes(s.state)).length;
    const requester = people.get(list.sourceUserId ?? 0) ?? list.owner;
    const covers = [
      ...new Set(
        shown.map((s) => s.albumMbid).filter((mbid): mbid is string => !!mbid)
      ),
    ].slice(0, COVERS);
    groups.push({
      listId: list.id,
      canOpen: openable.includes(list.id),
      requestedBy: {
        id: requester.id,
        displayName: requester.displayName,
        avatar: requester.avatar,
      },
      songs: shown.length,
      here: count('here'),
      onTheWay: count('requested'),
      approval: count('approval'),
      waiting: count('queued', 'limit', 'matching'),
      failed: count('failed', 'notGot'),
      declined: count('declined'),
      unmatched: count('unmatched'),
      albums: covers,
      latestAt: (latest.get(list.id) ?? new Date()).toISOString(),
    });
  }
  return groups;
};
