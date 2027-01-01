import type { SongTags } from '@server/lib/music/audioTags';
import { TAGGABLE } from '@server/lib/music/audioTags';
import { plainName } from '@server/lib/music/charts';
import { getSettings, soulseekOf } from '@server/lib/settings';
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

/*
 * Seerr's own access to the music library, for songs Lidarr can't take. Its
 * container is given the same two folders Lidarr has, at the same paths: the
 * music folder and slskd's downloads. Songs are only ever added: nothing there
 * is changed, replaced or removed.
 */

/** The music folder and slskd's downloads, as Lidarr has them. */
export const musicFolders = ():
  { music: string; downloads: string } | undefined => {
  const settings = getSettings();
  const music = settings.lidarr.find((s) => s.isDefault)?.activeDirectory;
  const downloads = soulseekOf(settings.music)?.downloadsPath;
  return music && downloads ? { music, downloads } : undefined;
};

/** Why songs can't be saved from here, or undefined when they can. */
export const folderProblem = async (): Promise<string | undefined> => {
  const settings = getSettings();
  if (!soulseekOf(settings.music)) {
    return 'Soulseek is not set up in Settings → Services.';
  }
  const folders = musicFolders();
  if (!folders) return 'No Lidarr server is set up for music.';
  for (const [folder, what] of [
    [folders.music, 'the music folder'],
    [folders.downloads, 'slskd’s downloads folder'],
  ]) {
    try {
      await fs.readdir(folder);
    } catch {
      return `Seerr AI can’t open ${folder}. Give its container ${what} Lidarr has, at the same path.`;
    }
  }
  const probe = path.join(
    folders.music,
    `.seerr-ai-${randomBytes(6).toString('hex')}`
  );
  try {
    await fs.writeFile(probe, '', { flag: 'wx' });
    await fs.unlink(probe);
  } catch {
    return `Seerr AI can’t write to ${folders.music}. Let the user its container runs as (1000 unless changed) write there.`;
  }
  return undefined;
};

/** Longest file or folder name, well under what any file system takes. */
const MAX_NAME = 120;

/** A name as a file or folder on any system; never one that leads elsewhere. */
export const safeName = (name: string): string =>
  name
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, MAX_NAME)
    .replace(/^[. ]+|[. ]+$/g, '') || 'Unknown';

/** The folder here of this name, however it is spelled; else undefined. */
const folderNamed = async (
  parent: string,
  name: string
): Promise<string | undefined> => {
  const wanted = plainName(name);
  const entries = await fs
    .readdir(parent, { withFileTypes: true })
    .catch(() => []);
  return entries.find(
    (entry) => entry.isDirectory() && plainName(entry.name) === wanted
  )?.name;
};

/**
 * Gives something new the music folder's group, which may change it, so Lidarr
 * and the rest can manage it as their own. As far as the file system allows.
 */
const shareWithGroup = async (
  made: string,
  root: string,
  mode: number
): Promise<void> => {
  try {
    const [own, library] = await Promise.all([fs.stat(made), fs.stat(root)]);
    if (own.gid !== library.gid) await fs.chown(made, own.uid, library.gid);
    await fs.chmod(made, mode);
  } catch {
    // Left as it was made: still readable.
  }
};

/** Which of these artists has a folder in the library, the first that does. */
export const artistInLibrary = async (
  names: string[]
): Promise<string | undefined> => {
  const root = musicFolders()?.music;
  if (!root) return undefined;
  for (const name of names) {
    if (await folderNamed(root, name)) return name;
  }
  return undefined;
};

/** The one song slskd put in a download's folder. */
export const downloadedFile = async (
  folder: string
): Promise<string | undefined> => {
  const root = musicFolders()?.downloads;
  if (!root) return undefined;
  const from = path.join(root, ...folder.split('/'));
  const entries = await fs.readdir(from, {
    withFileTypes: true,
    recursive: true,
  });
  const file = entries.find(
    (entry) => entry.isFile() && TAGGABLE.test(entry.name)
  );
  return file && path.join(file.parentPath, file.name);
};

/**
 * Adds a song to the library as Artist/Album/Title, in the artist's and the
 * album's folder when they have one. A song of that name already there is left
 * as it is. Returns its path.
 */
export const addToLibrary = async (
  file: Buffer,
  extension: string,
  tags: SongTags
): Promise<{ path: string; added: boolean }> => {
  const root = musicFolders()?.music;
  if (!root) throw new Error('No Lidarr server is set up for music.');
  const artist =
    (await folderNamed(root, tags.albumArtist)) ?? safeName(tags.albumArtist);
  const album =
    (await folderNamed(path.join(root, artist), tags.album)) ??
    safeName(tags.album);
  const folder = path.join(root, artist, album);
  for (const made of [path.join(root, artist), folder]) {
    const created = await fs.mkdir(made).then(
      () => true,
      (e: NodeJS.ErrnoException) => {
        if (e.code === 'EEXIST') return false;
        throw e;
      }
    );
    if (created) await shareWithGroup(made, root, 0o775);
  }

  const title = plainName(tags.title);
  const there = (await fs.readdir(folder)).find(
    (name) =>
      TAGGABLE.test(name) && plainName(name.replace(TAGGABLE, '')) === title
  );
  if (there) return { path: path.join(folder, there), added: false };

  const target = path.join(folder, `${safeName(tags.title)}${extension}`);
  // Under another name until it is whole, so no scan meets half a song.
  const partial = path.join(
    folder,
    `.seerr-ai-${randomBytes(6).toString('hex')}.part`
  );
  try {
    await fs.writeFile(partial, file, { flag: 'wx', mode: 0o664 });
    await shareWithGroup(partial, root, 0o664);
    await fs.rename(partial, target);
  } catch (e) {
    await fs.unlink(partial).catch(() => undefined);
    throw e;
  }
  return { path: target, added: true };
};
