import type SlskdAPI from '@server/api/slskd';
import type { SlskdTransfer } from '@server/api/slskd';
import { transferIs } from '@server/api/slskd';
import logger from '@server/logger';

/*
 * Clears what Soulseek downloads leave in slskd: each song's folder, and the
 * part of a file that had come when a download was given up. Both need slskd's
 * remote file management. Only ever Seerr's own: folders under its own folder
 * and named by it, and files it asked for.
 */

const LABEL = 'Song Fetch';

/** slskd subfolder for song files, under its downloads folder. */
export const SOULSEEK_FOLDER = 'seerr-ai';
/** A song's folder there: its fetch's (or DirectSong's) id, then when it was asked for. */
const SONG_FOLDER = /^(?:song|one)-\d+-[0-9a-z]+$/;
/**
 * Folders no fetch here uses are removed this long after they last changed,
 * in case another Seerr AI shares this slskd.
 */
const LEFT_FOR_MS = 24 * 60 * 60_000;

let refused = false;

/** Whether slskd last turned down removing a folder: it isn't set to allow it. */
export const cleanupRefused = (): boolean => refused;

const note = (allowed: boolean) => {
  if (!allowed && !refused) {
    logger.warn(
      'slskd doesn’t let Seerr AI remove finished downloads, so their folders stay. Turn on remote_file_management in slskd.',
      { label: LABEL }
    );
  }
  refused = !allowed;
};

/**
 * A given-up file's place under slskd's incomplete folder: the sharer's name,
 * then the file's path as they have it. Undefined for a path that isn't plain.
 */
export const partialPath = (
  transfer: Pick<SlskdTransfer, 'username' | 'filename'>
): string | undefined => {
  const parts = [
    transfer.username,
    ...transfer.filename.split(/[\\/]+/).filter(Boolean),
  ];
  return transfer.username.includes('/') ||
    parts.some((part) => /^\.{1,2}$/.test(part.trim()))
    ? undefined
    : parts.join('/');
};

/** Removes a download from slskd: its transfers, partial files and folder. */
export const clearDownload = async (
  slskd: SlskdAPI,
  transfers: SlskdTransfer[],
  folder: string | undefined
): Promise<void> => {
  for (const transfer of transfers) {
    await slskd.removeTransfer(transfer.username, transfer.id);
    const partial = transferIs(transfer, 'Succeeded')
      ? undefined
      : partialPath(transfer);
    if (partial) await slskd.removeIncompleteFile(partial);
  }
  if (folder) note(await slskd.removeDownloadFolder(folder));
};

/** Removes song folders left behind, other than the ones in use. */
export const clearLeftFolders = async (
  slskd: SlskdAPI,
  inUse: Set<string>,
  now = Date.now()
): Promise<number> => {
  let removed = 0;
  for (const { name, modifiedAt } of await slskd.downloadFolders(
    SOULSEEK_FOLDER
  )) {
    const folder = `${SOULSEEK_FOLDER}/${name}`;
    const changed = Date.parse(modifiedAt ?? '');
    if (
      !SONG_FOLDER.test(name) ||
      inUse.has(folder) ||
      !(now - changed > LEFT_FOR_MS)
    ) {
      continue;
    }
    const allowed = await slskd.removeDownloadFolder(folder);
    note(allowed);
    if (!allowed) break;
    removed += 1;
  }
  if (removed) {
    logger.info('Removed song folders left in slskd', {
      label: LABEL,
      folders: removed,
    });
  }
  return removed;
};
