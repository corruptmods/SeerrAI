import { getRepository } from '@server/datasource';
import { MediaList, MediaListSong } from '@server/entity/MediaList';
import { User } from '@server/entity/User';
import notificationManager, { Notification } from '@server/lib/notifications';
import type { PlaylistSongView } from '@server/lib/playlists/view';
import { playlistView } from '@server/lib/playlists/view';
import logger from '@server/logger';
import { In, IsNull, MoreThan, Not } from 'typeorm';

/*
 * A playlist import requests its songs one artist at a time, and they arrive
 * over hours. Instead of a notification per song, the playlist's owner is
 * told once, when it's done: nothing left being found, requested or on its
 * way. Songs waiting on someone (their limit, an admin) count as done.
 * More songs coming in later are told the same way once they're done, and so
 * are songs that were waiting and then came (an admin approved them, the
 * limit freed up): those change their request, not the playlist's rows, so a
 * playlist told while songs were waiting keeps being looked at until none are.
 */

/** States of a song still being worked on. */
const WORKING = new Set<PlaylistSongView['state']>([
  'matching',
  'queued',
  'requested',
]);

/**
 * Playlists not yet told about are looked at only if their songs changed
 * this recently, so finished playlists aren't announced on upgrade.
 */
export const FIRST_LOOK_MS = 7 * 24 * 60 * 60_000;

/** Counts of a finished playlist's songs, or null while it's still working. */
export const doneCounts = (
  songs: Pick<PlaylistSongView, 'state'>[]
): Record<string, number> | null => {
  if (!songs.length || songs.some((song) => WORKING.has(song.state))) {
    return null;
  }
  const counts: Record<string, number> = {};
  for (const song of songs) {
    counts[song.state] = (counts[song.state] ?? 0) + 1;
  }
  return counts;
};

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** "250 available · 3 couldn't be downloaded · …", nonzero parts only. */
export const doneMessage = (counts: Record<string, number>): string =>
  [
    [counts.here, 'available', 'available'],
    [counts.approval, 'waiting for approval', 'waiting for approval'],
    [
      counts.limit,
      'waiting for your song limit',
      'waiting for your song limit',
    ],
    [
      (counts.failed ?? 0) + (counts.notGot ?? 0),
      'couldn’t be downloaded',
      'couldn’t be downloaded',
    ],
    [counts.declined, 'declined', 'declined'],
    [counts.unmatched, 'not on MusicBrainz', 'not on MusicBrainz'],
  ]
    .filter(([n]) => (n as number) > 0)
    .map(([n, one, many], i) =>
      i === 0
        ? plural(n as number, `song ${one}`, `songs ${many}`)
        : `${n} ${n === 1 ? one : many}`
    )
    .join(' · ');

/**
 * Whether a playlist is still being worked on, for holding its failure
 * notices until it's done.
 */
export const playlistWorking = async (listId: number): Promise<boolean> => {
  const list = await getRepository(MediaList).findOne({
    where: { id: listId },
  });
  if (!list) return false;
  return doneCounts((await playlistView(list)).songs) === null;
};

/** Songs waiting on someone, which can come later without a row changing. */
const waitingCount = (counts: Record<string, number>) =>
  (counts.approval ?? 0) + (counts.limit ?? 0);

/** Songs that couldn't be downloaded. */
const failedCount = (counts: Record<string, number>) =>
  (counts.failed ?? 0) + (counts.notGot ?? 0);

/** Tells each playlist's owner once its songs are done. */
export const notifyDonePlaylists = async (now = Date.now()): Promise<void> => {
  const changed = await getRepository(MediaListSong).find({
    select: { listId: true },
    where: { updatedAt: MoreThan(new Date(now - FIRST_LOOK_MS)) },
  });
  // Told while songs were waiting (or before that was kept): look again,
  // however long ago that was.
  const waiting = (
    await getRepository(MediaList).find({
      select: { id: true, doneNotice: true },
      where: { kind: 'music', doneNotice: Not(IsNull()) },
    })
  ).filter((list) => list.doneNotice?.waiting !== 0);
  const listIds = [
    ...new Set([
      ...changed.map((song) => song.listId),
      ...waiting.map((list) => list.id),
    ]),
  ];
  if (!listIds.length) return;
  const lists = await getRepository(MediaList).find({
    where: { id: In(listIds), kind: 'music' },
  });

  for (const list of lists) {
    try {
      const told = list.doneNotice;
      // Told already, nothing waiting and nothing changed since: skip the work.
      if (told && told.waiting === 0) {
        const since = await getRepository(MediaListSong).count({
          where: {
            listId: list.id,
            updatedAt: MoreThan(new Date(told.at)),
          },
        });
        if (!since) continue;
      }
      const { songs } = await playlistView(list);
      const counts = doneCounts(songs);
      if (!counts) continue;
      const here = counts.here ?? 0;
      const total = songs.length;
      const failed = failedCount(counts);
      // Something came of the songs: more here, more songs, or more that
      // couldn't be downloaded (say, approved later and then not found).
      const news =
        !told ||
        here > told.here ||
        total > told.total ||
        failed > (told.failed ?? failed);
      await getRepository(MediaList).update(list.id, {
        doneNotice: {
          here,
          total,
          failed,
          waiting: waitingCount(counts),
          at: now,
        },
      });
      if (!news) continue;

      const owner = await getRepository(User).findOne({
        where: { id: list.ownerId },
      });
      if (!owner) continue;
      notificationManager.sendNotification(Notification.PLAYLIST_UPDATE, {
        subject: `${list.name} is done`,
        message: doneMessage(counts),
        notifyAdmin: false,
        notifySystem: false,
        notifyUser: owner,
        actionUrl: `/lists/${list.id}`,
        actionUrlTitle: 'View Playlist',
      });
    } catch (e) {
      logger.error('Could not tell a playlist is done', {
        label: 'Notifications',
        listId: list.id,
        errorMessage: e instanceof Error ? e.message : String(e),
      });
    }
  }
};
