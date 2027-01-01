import type { SlskdResponse, SlskdTransfer } from '@server/api/slskd';
import SlskdAPI from '@server/api/slskd';
import { MediaServerType } from '@server/constants/server';
import { getRepository } from '@server/datasource';
import DirectSong from '@server/entity/DirectSong';
import { MediaList, MediaListSong } from '@server/entity/MediaList';
import { User } from '@server/entity/User';
import { NotAudio, flacLength, withTags } from '@server/lib/music/audioTags';
import directSongs, {
  LOOK_AGAIN_MS,
  directSongsProblem,
} from '@server/lib/music/directSongs';
import { folderProblem, safeName } from '@server/lib/music/musicFolder';
import { Permission } from '@server/lib/permissions';
import playlists from '@server/lib/playlists';
import { playlistView } from '@server/lib/playlists/view';
import { getSettings, musicDefaults } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import { createFakeLidarr } from '@server/test/fakeLidarr';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

/*
 * Songs Lidarr has nowhere to put, saved into the music library by Seerr.
 * Files and folders are real; slskd is mocked.
 */

setupTestDb();

const LENGTH = 212_000;

/** A FLAC of this length, saying other things of itself. */
const flac = (ms: number, comments: string[] = []): Buffer => {
  const info = Buffer.alloc(34);
  const rate = 44_100;
  info.writeUIntBE(rate << 4, 10, 3);
  info.writeUInt32BE(Math.round((ms / 1000) * rate), 14);
  const le = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n);
    return b;
  };
  const text = Buffer.concat([
    le(4),
    Buffer.from('test'),
    le(comments.length),
    ...comments.flatMap((c) => [le(Buffer.byteLength(c)), Buffer.from(c)]),
  ]);
  const block = (type: number, data: Buffer, last = false) => {
    const head = Buffer.alloc(4);
    head[0] = type | (last ? 0x80 : 0);
    head.writeUIntBE(data.length, 1, 3);
    return Buffer.concat([head, data]);
  };
  return Buffer.concat([
    Buffer.from('fLaC'),
    block(0, info),
    block(4, text),
    block(6, Buffer.from('cover')),
    block(1, Buffer.alloc(64), true),
    Buffer.from([0xff, 0xf8, 1, 2, 3, 4]),
  ]);
};

/** A frame of MP3 audio, after whatever tag. */
const MP3_AUDIO = Buffer.concat([
  Buffer.from([0xff, 0xfb, 0x90, 0x00]),
  Buffer.alloc(400, 7),
]);

describe('naming a song inside its file', () => {
  const tags = {
    title: 'Worst of the Weather',
    artist: 'Static Garden, Glasswing',
    albumArtist: 'Static Garden',
    album: 'Harbour Lights',
    trackNumber: 3,
  };

  it('replaces what a FLAC says of itself, and keeps its cover, year and sound', () => {
    const file = flac(LENGTH, [
      'title=wrong',
      'ARTIST=Someone Else',
      'MUSICBRAINZ_TRACKID=abc',
      'DATE=2019',
    ]);
    const named = withTags(file, 'x.flac', tags);
    const text = named.toString('utf8');
    for (const line of [
      'TITLE=Worst of the Weather',
      'ARTIST=Static Garden, Glasswing',
      'ALBUMARTIST=Static Garden',
      'ALBUM=Harbour Lights',
      'TRACKNUMBER=3',
      'DATE=2019',
      'cover',
    ]) {
      assert.ok(text.includes(line), line);
    }
    assert.ok(!/wrong|Someone Else|MUSICBRAINZ/.test(text));
    assert.equal(flacLength(named), flacLength(file));
    assert.deepEqual(named.subarray(-6), file.subarray(-6));
    // Named again, it only changes what was asked.
    assert.deepEqual(withTags(named, 'x.flac', tags), named);
  });

  it('does the same for an MP3, old tag at the end included', () => {
    const year = Buffer.concat([
      Buffer.from('TYER'),
      Buffer.from([0, 0, 0, 5, 0, 0, 0]),
      Buffer.from('2019'),
    ]);
    const wrong = Buffer.concat([
      Buffer.from('TIT2'),
      Buffer.from([0, 0, 0, 6, 0, 0, 0]),
      Buffer.from('wrong'),
    ]);
    const body = Buffer.concat([wrong, year]);
    const file = Buffer.concat([
      Buffer.from('ID3'),
      Buffer.from([3, 0, 0, 0, 0, 0, body.length]),
      body,
      MP3_AUDIO,
      Buffer.from('TAG'.padEnd(128, 'x')),
    ]);
    const named = withTags(file, 'x.mp3', tags);
    assert.equal(named.toString('latin1', 0, 3), 'ID3');
    assert.ok(named.includes(Buffer.from('Worst of the Weather', 'utf16le')));
    assert.ok(named.includes(year));
    assert.ok(!named.includes(Buffer.from('wrong')));
    assert.deepEqual(named.subarray(-MP3_AUDIO.length), MP3_AUDIO);

    const bare = withTags(MP3_AUDIO, 'x.mp3', tags);
    assert.ok(bare.includes(Buffer.from('Worst of the Weather', 'utf8')));
  });

  it('refuses a file that isn’t what its name says', () => {
    const script = Buffer.from('#!/bin/sh\necho hello\n'.repeat(50));
    for (const name of ['x.flac', 'x.mp3']) {
      assert.throws(() => withTags(script, name, tags), NotAudio);
    }
    assert.throws(
      () => withTags(flac(LENGTH).subarray(0, 60), 'x.flac', tags),
      NotAudio
    );
  });
});

describe('songs Lidarr has nowhere to put', () => {
  const lidarr = createFakeLidarr();
  let root: string;
  let music: string;
  let downloads: string;
  let user: User;
  let list: MediaList;
  let answers: SlskdResponse[];
  let searched: string[];
  let asked: { username: string; file: string; folder: string }[];
  let state: string;
  let cleared: string[];
  let slskdDown: boolean;

  const shared = (
    username: string,
    filename: string,
    length = LENGTH / 1000
  ): SlskdResponse => ({
    username,
    files: [{ filename, size: 1_000_000, length }],
    hasFreeUploadSlot: true,
    queueLength: 0,
    uploadSpeed: 1,
  });
  const addSong = (init: Partial<MediaListSong> = {}) =>
    getRepository(MediaListSong).save(
      new MediaListSong({
        listId: list.id,
        sourceId: `s-${Math.random()}`,
        position: 0,
        title: 'Worst of the Weather',
        artistName: 'Static Garden',
        length: LENGTH,
        state: 'unmatched',
        requestForId: user.id,
        ...init,
      })
    );
  const songNow = (song: MediaListSong) =>
    getRepository(MediaListSong).findOneByOrFail({ id: song.id });
  const direct = () => getRepository(DirectSong).findOneOrFail({ where: {} });
  const shown = async () => (await playlistView(list)).songs[0];
  /** Everything in the library, as paths. */
  const library = async () =>
    (await fs.readdir(music, { recursive: true, withFileTypes: true }))
      .filter((e) => e.isFile())
      .map((e) => path.relative(music, path.join(e.parentPath, e.name)))
      .sort();
  const arrive = async (name: string, file: Buffer) => {
    const folder = path.join(downloads, ...asked.at(-1)!.folder.split('/'));
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, name), file);
    state = 'Completed, Succeeded';
  };

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(tmpdir(), 'seerr-direct-'));
    music = path.join(root, 'music');
    downloads = path.join(root, 'downloads');
    await fs.mkdir(music);
    await fs.mkdir(downloads);
    const settings = getSettings();
    settings.main.mediaServerType = MediaServerType.PLEX;
    settings.main.disabledFeatures = [];
    settings.plex.ip = '';
    settings.lidarr = [{ ...lidarr.settings(), activeDirectory: music }];
    settings.music = {
      ...musicDefaults(),
      directSongs: true,
      soulseek: { url: 'http://slskd', apiKey: 'k', downloadsPath: downloads },
    };
    user = await getRepository(User).save(
      new User({
        email: 'direct@test.local',
        username: 'direct',
        avatar: '',
        permissions: Permission.REQUEST + Permission.AUTO_APPROVE_MUSIC,
      })
    );
    list = await getRepository(MediaList).save(
      new MediaList({ name: 'Long Drive', ownerId: user.id, kind: 'music' })
    );
    answers = [
      shared('live-fan', 'Static Garden\\Live\\Worst of the Weather.flac', 260),
      shared('collector', 'Static Garden\\Worst of the Weather.flac'),
    ];
    searched = [];
    asked = [];
    state = 'Queued, Remotely';
    cleared = [];
    slskdDown = false;
    const slskd = SlskdAPI.prototype;
    mock.method(slskd, 'search', async (text: string) => {
      if (slskdDown) throw new Error('connect ECONNREFUSED');
      searched.push(text);
      return answers;
    });
    mock.method(
      slskd,
      'download',
      async (
        username: string,
        [file]: { filename: string }[],
        folder: string
      ) => {
        asked.push({ username, file: file.filename, folder });
        return `batch-${asked.length}`;
      }
    );
    mock.method(slskd, 'getBatch', async (id: string) => ({
      id,
      username: '',
      transfers: [
        {
          id: `t-${id}`,
          username: asked.at(-1)!.username,
          filename: asked.at(-1)!.file,
          size: 1_000_000,
          state,
          bytesTransferred: state === 'InProgress' ? 450_000 : 0,
        } satisfies SlskdTransfer,
      ],
    }));
    mock.method(slskd, 'removeTransfer', async () => undefined);
    mock.method(slskd, 'removeIncompleteFile', async () => undefined);
    mock.method(slskd, 'removeDownloadFolder', async (folder: string) => {
      cleared.push(folder);
      return true;
    });
  });

  afterEach(async () => {
    mock.restoreAll();
    getSettings().lidarr = [];
    await fs.rm(root, { recursive: true, force: true });
  });

  it('are found by their length, named, and saved into the artist’s folder', async () => {
    await fs.mkdir(path.join(music, 'static garden'));
    if (process.getuid?.() === 0) await fs.chown(music, 0, 3000);
    const song = await addSong();
    await directSongs.tick();
    assert.deepEqual(searched, ['static garden worst of the weather']);
    assert.equal(asked[0].username, 'collector');
    assert.match(asked[0].folder, /^seerr-ai\/one-\d+-/);

    state = 'InProgress';
    await directSongs.tick();
    let view = await shown();
    assert.equal(view.state, 'requested');
    assert.deepEqual(
      [view.direct?.step, view.direct?.percent],
      ['downloading', 45]
    );

    await arrive('Worst of the Weather.flac', flac(LENGTH, ['TITLE=01 wow']));
    await directSongs.tick();
    assert.deepEqual(await library(), [
      'static garden/Worst of the Weather/Worst of the Weather.flac',
    ]);
    const saved = await fs.readFile(path.join(music, (await library())[0]));
    // The library's group may change what was added.
    for (const [made, mode] of [
      ['static garden/Worst of the Weather', 0o775],
      ['static garden/Worst of the Weather/Worst of the Weather.flac', 0o664],
    ] as const) {
      const stat = await fs.stat(path.join(music, made));
      assert.equal(stat.mode & 0o777, mode);
      assert.equal(stat.gid, (await fs.stat(music)).gid);
    }
    assert.ok(saved.includes('TITLE=Worst of the Weather'));
    assert.ok(!saved.includes('01 wow'));
    assert.equal((await songNow(song)).state, 'here');
    view = await shown();
    assert.deepEqual([view.state, view.direct?.step], ['here', 'here']);
    assert.deepEqual(cleared, [asked[0].folder]);
    // It counts as one of their songs.
    getSettings().music.songQuota = { quotaLimit: 5, quotaDays: 7 };
    assert.equal((await user.getQuota()).song?.used, 1);

    // The same song on another playlist is here at once.
    const again = await addSong();
    await directSongs.tick();
    assert.equal((await songNow(again)).state, 'here');
    assert.equal(searched.length, 1);
  });

  it('never replace a song that is there', async () => {
    const folder = path.join(music, 'Static Garden', 'Worst of the Weather');
    await fs.mkdir(folder, { recursive: true });
    const there = path.join(folder, 'Worst Of The Weather.mp3');
    await fs.writeFile(there, 'theirs');
    const song = await addSong();
    await directSongs.tick();
    await arrive('x.flac', flac(LENGTH));
    await directSongs.tick();
    assert.equal(await fs.readFile(there, 'utf8'), 'theirs');
    assert.equal((await library()).length, 1);
    assert.equal((await songNow(song)).state, 'here');
  });

  it('come from the next sharer when a file isn’t the song', async () => {
    answers = [
      shared('faker', 'Static Garden\\Worst of the Weather.flac'),
      {
        ...shared('collector', 'Static Garden\\Worst of the Weather.flac'),
        queueLength: 5,
      },
    ];
    await addSong();
    await directSongs.tick();
    assert.equal(asked[0].username, 'faker');
    // As long as said on Soulseek, but not really.
    await arrive('x.flac', flac(180_000));
    await directSongs.tick();
    assert.deepEqual(await library(), []);
    assert.equal(asked[1].username, 'collector');
    await arrive('x.flac', Buffer.from('not music'));
    await directSongs.tick();
    assert.deepEqual(await library(), []);
    assert.deepEqual(cleared, asked.map((a) => a.folder).slice(0, 2));
  });

  it('are looked for again, less and less often, or when asked', async () => {
    answers = [];
    const song = await addSong();
    const start = Date.now();
    await directSongs.tick(start);
    let view = await shown();
    assert.deepEqual([view.state, view.direct?.step], ['unmatched', 'waiting']);
    await directSongs.tick(start + LOOK_AGAIN_MS[0] - 60_000);
    assert.equal(searched.length, 1);
    await directSongs.tick(start + LOOK_AGAIN_MS[0] + 60_000);
    assert.equal(searched.length, 2);
    assert.ok(
      (await direct()).searchAgainAt!.getTime() - start >
        LOOK_AGAIN_MS[0] + LOOK_AGAIN_MS[1]
    );

    mock.method(playlists, 'kick', () => undefined);
    await playlists.retry(await songNow(song));
    await directSongs.tick();
    assert.equal(searched.length, 3);
    view = await shown();
    assert.equal(view.direct?.step, 'waiting');
  });

  it('are left alone once Lidarr can take them, or off the playlist', async () => {
    const song = await addSong();
    await directSongs.tick();
    await getRepository(MediaListSong).update(song.id, { state: 'matched' });
    await directSongs.tick();
    assert.equal(await getRepository(DirectSong).count(), 0);
    assert.deepEqual(cleared, [asked[0].folder]);
    assert.equal((await songNow(song)).directId, null);
  });

  it('are only those with nowhere to go, for people who need no approval', async () => {
    await addSong({ state: 'failed', problem: 'Who linked it is gone.' });
    await addSong({ length: null });
    await directSongs.tick();
    assert.equal(await getRepository(DirectSong).count(), 0);

    user.permissions = Permission.REQUEST;
    await getRepository(User).save(user);
    const nowhere = await addSong({
      state: 'failed',
      problem: 'It is only on compilations, so it can’t be requested.',
    });
    await directSongs.tick();
    assert.equal(await getRepository(DirectSong).count(), 0);

    user.permissions = Permission.REQUEST + Permission.AUTO_APPROVE_MUSIC;
    await getRepository(User).save(user);
    getSettings().music.songQuota = { quotaLimit: 1, quotaDays: 7 };
    await addSong({ title: 'Paper Boats' });
    await directSongs.tick();
    assert.equal(await getRepository(DirectSong).count(), 1);
    assert.ok((await songNow(nowhere)).directId);

    getSettings().music.directSongs = false;
    assert.equal(
      (await playlistView(list)).songs.some((s) => s.direct),
      false
    );
  });

  it('wait, and say why, while a folder can’t be used', async () => {
    await addSong();
    await fs.rm(music, { recursive: true });
    await directSongs.tick();
    assert.deepEqual(searched, []);
    assert.match(directSongsProblem() ?? '', /can’t open .*music.*same path/);
    assert.equal(await folderProblem(), directSongsProblem());

    await fs.mkdir(music);
    slskdDown = true;
    await directSongs.tick();
    assert.equal(directSongsProblem(), undefined);
    const song = await direct();
    assert.equal(song.searches, 0);
    assert.ok(song.searchAgainAt);
    assert.deepEqual(await library(), []);
  });

  it('stay in the library whatever they are called', async () => {
    assert.equal(safeName('../../etc/passwd'), 'etc passwd');
    assert.equal(safeName('..'), 'Unknown');
    assert.equal(safeName('AC/DC: Live?'), 'AC DC Live');
    const song = await addSong({
      title: '../../Up',
      artistName: '../Static Garden',
    });
    answers = [shared('collector', 'Static Garden\\Up.flac')];
    await directSongs.tick();
    assert.equal((await songNow(song)).state, 'unmatched');
    await arrive('x.flac', flac(LENGTH));
    await directSongs.tick();
    assert.deepEqual(await library(), ['Static Garden/Up/Up.flac']);
    assert.deepEqual((await fs.readdir(root)).sort(), ['downloads', 'music']);
  });
});
