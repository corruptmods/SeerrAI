import type { DeezerTrack } from '@server/api/deezer';
import DeezerAPI from '@server/api/deezer';
import { MusicBrainz } from '@server/api/musicbrainz';
import type {
  MbArtist,
  MbRecording,
  MbRecordingRelease,
} from '@server/api/musicbrainz/interfaces';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaList, MediaListSong } from '@server/entity/MediaList';
import {
  InvalidMusicRequestError,
  MediaRequest,
  NoAlbumsAvailableError,
} from '@server/entity/MediaRequest';
import MusicAlbum from '@server/entity/MusicAlbum';
import SongRequest from '@server/entity/SongRequest';
import { User } from '@server/entity/User';
import { UserSettings } from '@server/entity/UserSettings';
import notificationManager, { Notification } from '@server/lib/notifications';
import { Permission } from '@server/lib/permissions';
import playlists, {
  PlaylistLinkError,
  STALL_RETRY_MS,
  versionFor,
} from '@server/lib/playlists';
import { notifyDonePlaylists } from '@server/lib/playlists/doneNotices';
import {
  LONGEST_MS,
  QUIET_MS,
  notifyPlaylistFailures,
  playlistOfRequests,
} from '@server/lib/playlists/failureNotices';
import {
  playlistRequestGroups,
  withoutPlaylistRequests,
} from '@server/lib/playlists/requestGroups';
import {
  PlaylistSourceError,
  parsePlaylistLink,
  readApplePage,
  readSpotifyPage,
} from '@server/lib/playlists/sources';
import { playlistView } from '@server/lib/playlists/view';
import { getSettings, musicDefaults } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import axios from 'axios';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { In } from 'typeorm';

/*
 * Linked Spotify and Apple Music playlists: read from public pages, matched
 * on MusicBrainz, and requested within the user's limit or as one batch for
 * admin approval. Names are invented.
 */

setupTestDb();

const ARTIST = '3c9e5f21-8d47-4b6a-a1e3-5f7d2c90b844';
const LANTERN = 'a1b2c3d4-0002-4000-8000-000000000002';
const LANTERN_ALBUM = 'a1b2c3d4-0009-4000-8000-000000000009';
const NIGHT_SWIM = 'a1b2c3d4-0007-4000-8000-000000000007';
const WRONG_TAKE = 'a1b2c3d4-0008-4000-8000-000000000008';
const LANTERN_SINGLE = '6b2e9c41-7d38-3f05-a6e1-0c4d8b7f2a93';
const NIGHT_SWIM_SINGLE = '3e9a7c15-2d84-4f60-a1b3-c5d7e9f02468';
const PLAYLIST_ID = '0aB1cD2eF3gH4iJ5kL6mN7';

const onRelease = (
  groupId: string,
  title: string,
  type = 'Single'
): MbRecordingRelease => ({
  id: `${groupId.slice(0, 30)}r1`,
  title,
  status: 'Official',
  date: '2001-03-04',
  'release-group': {
    id: groupId,
    title,
    'primary-type': type,
    'secondary-types': [],
  },
});

const credit = [
  { name: 'Glasswing', artist: { id: ARTIST, name: 'Glasswing' } },
];
const RECORDINGS: MbRecording[] = [
  {
    id: LANTERN,
    title: 'Lantern Song',
    disambiguation: 'radio edit',
    length: 214_000,
    'artist-credit': credit,
    releases: [onRelease(LANTERN_SINGLE, 'Lantern Song')],
  },
  {
    id: LANTERN_ALBUM,
    title: 'Lantern Song',
    length: 301_000,
    'artist-credit': credit,
    releases: [onRelease(LANTERN_SINGLE, 'Lantern Song')],
  },
  {
    id: NIGHT_SWIM,
    title: 'Night Swim',
    length: 190_000,
    'artist-credit': credit,
    releases: [onRelease(NIGHT_SWIM_SINGLE, 'Night Swim')],
  },
];

/** A Spotify embedded player page with these tracks. */
const spotifyPage = (
  tracks: { id: string; title: string; artists: string; ms?: number }[]
) =>
  `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    {
      props: {
        pageProps: {
          state: {
            data: {
              entity: {
                name: 'Late Drives',
                trackList: tracks.map((t) => ({
                  uri: `spotify:track:${t.id}`,
                  title: t.title,
                  subtitle: t.artists,
                  duration: t.ms,
                })),
              },
            },
          },
        },
      },
    }
  )}</script></body></html>`;

const TRACKS = [
  { id: 'trk1', title: 'Lantern Song', artists: 'Glasswing', ms: 214_500 },
  {
    id: 'trk2',
    title: 'Night Swim',
    artists: 'Glasswing, Someone',
    ms: 190_200,
  },
  { id: 'trk3', title: 'Unheard Tune', artists: 'Glasswing', ms: 100_000 },
];

let page = spotifyPage(TRACKS);
let user: User;

const songsOf = async (list: MediaList) =>
  Object.fromEntries(
    (await playlistView(list)).songs.map((s) => [s.title, s.state])
  );

const makePlaylist = async () =>
  getRepository(MediaList).save(
    new MediaList({ name: 'Drives', kind: 'music', ownerId: user.id })
  );

const linked = async () => {
  const list = await makePlaylist();
  await playlists.link(
    list,
    `https://open.spotify.com/playlist/${PLAYLIST_ID}?si=abc`,
    user
  );
  await playlists.settled();
  return getRepository(MediaList).findOneByOrFail({ id: list.id });
};

beforeEach(async () => {
  page = spotifyPage(TRACKS);
  const settings = getSettings();
  settings.music = musicDefaults();
  settings.lidarr = [];
  settings.main.defaultQuotas.music = {};
  user = await getRepository(User).save(
    new User({
      email: `pl-${Math.random()}@test.local`,
      avatar: '',
      permissions: Permission.REQUEST,
    })
  );
  mock.method(MediaRequest, 'sendNotification', async () => true);
  mock.method(axios, 'get', async () => ({ data: page }));
  mock.method(MusicBrainz.prototype, 'searchArtists', async () => ({
    count: 1,
    offset: 0,
    artists: [{ id: ARTIST, name: 'Glasswing', score: 100 }],
  }));
  mock.method(
    MusicBrainz.prototype,
    'searchRecordings',
    async (title: string) => {
      const found = RECORDINGS.filter(
        (r) => r.title.toLowerCase() === title.toLowerCase()
      );
      return { count: found.length, offset: 0, recordings: found };
    }
  );
  mock.method(
    MusicBrainz.prototype,
    'getRecording',
    async (id: string) => RECORDINGS.find((r) => r.id === id) ?? null
  );
  mock.method(
    MusicBrainz.prototype,
    'getArtist',
    async (id: string) => ({ id, name: 'Glasswing' }) as MbArtist
  );
  mock.method(MusicBrainz.prototype, 'keptArtistReleaseGroups', async () => []);
  // Deezer finds nothing unless a test says otherwise.
  mock.method(DeezerAPI.prototype, 'searchTracks', async () => []);
});

afterEach(() => mock.restoreAll());

describe('a playlist link', () => {
  it('is read from Spotify and Apple Music links, and nothing else', () => {
    assert.deepEqual(
      parsePlaylistLink(
        `https://open.spotify.com/intl-de/playlist/${PLAYLIST_ID}?si=x`
      ),
      {
        service: 'spotify',
        id: PLAYLIST_ID,
        url: `https://open.spotify.com/playlist/${PLAYLIST_ID}`,
      }
    );
    assert.equal(
      parsePlaylistLink(`spotify:playlist:${PLAYLIST_ID}`)?.service,
      'spotify'
    );
    assert.deepEqual(
      parsePlaylistLink(
        'music.apple.com/gb/playlist/late-drives/pl.u-AbCdEf123?l=en'
      ),
      {
        service: 'apple',
        id: 'pl.u-AbCdEf123',
        url: 'https://music.apple.com/gb/playlist/late-drives/pl.u-AbCdEf123',
      }
    );
    assert.equal(parsePlaylistLink('https://open.spotify.com/album/x'), null);
    assert.equal(parsePlaylistLink('https://example.com/playlist/1'), null);
    assert.equal(parsePlaylistLink('not a link'), null);
  });

  it('reads the songs Spotify’s and Apple Music’s pages hold', () => {
    const spotify = readSpotifyPage(page);
    assert.equal(spotify.name, 'Late Drives');
    assert.deepEqual(spotify.songs[1], {
      sourceId: 'spotify:track:trk2',
      title: 'Night Swim',
      artistName: 'Glasswing',
      length: 190_200,
    });

    const apple = readApplePage(
      `<script type="application/json" id="serialized-server-data">${JSON.stringify(
        {
          data: [
            {
              data: {
                sections: [
                  {
                    itemKind: 'containerDetailHeaderLockup',
                    items: [{ title: 'Harbour Mix' }],
                  },
                  {
                    itemKind: 'trackLockup',
                    items: [
                      {
                        title: 'Night Swim',
                        artistName: 'Glasswing & Someone',
                        duration: 190_000,
                        subtitleLinks: [{ title: 'Glasswing' }],
                        contentDescriptor: {
                          identifiers: { storeAdamID: '111' },
                        },
                      },
                    ],
                  },
                ],
              },
            },
          ],
        }
      )}</script>`
    );
    assert.deepEqual(apple, {
      name: 'Harbour Mix',
      songs: [
        {
          sourceId: 'apple:song:111',
          title: 'Night Swim',
          artistName: 'Glasswing',
          length: 190_000,
        },
      ],
    });
    assert.throws(() => readSpotifyPage('<html></html>'), /has changed/);
  });

  it('picks the version nearest the playlist’s length', () => {
    const song = {
      key: 'k',
      title: 'Lantern Song',
      artistMbid: ARTIST,
      artistName: 'Glasswing',
      versions: [
        { mbId: LANTERN_ALBUM, length: 301_000 },
        { mbId: LANTERN, length: 214_000 },
      ],
    } as Parameters<typeof versionFor>[0];
    assert.equal(versionFor(song, 214_500, 'Lantern Song')?.mbId, LANTERN);
    assert.equal(
      versionFor(song, 300_000, 'Lantern Song')?.mbId,
      LANTERN_ALBUM
    );
    assert.equal(versionFor(song, null, 'Lantern Song')?.mbId, LANTERN_ALBUM);
  });

  it('never picks a take the playlist’s title doesn’t name', () => {
    const version = (
      mbId: string,
      title: string,
      length: number,
      label?: string
    ) => ({
      mbId,
      title,
      version: label ?? null,
      length,
    });
    const song = {
      key: 'k',
      title: 'Lantern Song',
      artistMbid: ARTIST,
      artistName: 'Glasswing',
      versions: [
        // Nearest in length, but acoustic or live.
        version(LANTERN, 'Lantern Song (acoustic)', 193_234, 'acoustic'),
        version(NIGHT_SWIM, 'Lantern Song', 193_400, 'live, 2019: Pier Hall'),
        version(LANTERN_ALBUM, 'Lantern Song', 193_000),
      ],
    } as unknown as Parameters<typeof versionFor>[0];
    assert.equal(
      versionFor(song, 193_467, 'Lantern Song')?.mbId,
      LANTERN_ALBUM
    );
    // Picked when the title names it.
    assert.equal(
      versionFor(song, 193_467, 'Lantern Song (Acoustic)')?.mbId,
      LANTERN
    );
    // Only other takes: none rather than the wrong one.
    const onlyLive = { ...song, versions: song.versions.slice(1, 2) };
    assert.equal(versionFor(onlyLive, 193_467, 'Lantern Song'), undefined);
  });

  it('picks a version that can be requested over one only on others’ compilations', () => {
    const group = (
      type: string,
      byArtist: boolean,
      secondary: string[] = []
    ) => ({
      mbId: `g-${type}-${byArtist}`,
      title: type,
      primaryType: type,
      secondaryTypes: secondary,
      date: '2017-06-02',
      byArtist,
    });
    const song = {
      key: 'k',
      title: 'Lantern Song',
      artistMbid: ARTIST,
      artistName: 'Glasswing',
      versions: [
        // Nearest in length, but only on another artist's compilation.
        {
          mbId: LANTERN,
          length: 223_000,
          releaseGroups: [group('Album', false, ['Compilation'])],
        },
        {
          mbId: LANTERN_ALBUM,
          length: 224_500,
          releaseGroups: [group('Single', true)],
        },
      ],
    } as unknown as Parameters<typeof versionFor>[0];
    assert.equal(
      versionFor(song, 223_000, 'Lantern Song')?.mbId,
      LANTERN_ALBUM
    );
  });
});

describe('a linked playlist', () => {
  it('matches its songs and requests them for whoever linked it', async () => {
    const list = await linked();
    assert.equal(list.sourceService, 'spotify');
    assert.equal(list.sourceName, 'Late Drives');
    assert.equal(
      list.sourceUrl,
      `https://open.spotify.com/playlist/${PLAYLIST_ID}`
    );
    // Can't approve their own: requests wait for an admin.
    assert.deepEqual(await songsOf(list), {
      'Lantern Song': 'approval',
      'Night Swim': 'approval',
      'Unheard Tune': 'unmatched',
    });
    const songs = await getRepository(MediaListSong).find({
      where: { listId: list.id },
      order: { position: 'ASC' },
    });
    assert.equal(songs[0].recordingMbid, LANTERN, 'the radio edit, by length');
    const requests = await getRepository(MediaRequest).find({
      relations: { requestedBy: true },
    });
    assert.equal(requests.length, 1, 'one request for the artist');
    assert.equal(requests[0].requestedBy.id, user.id);
    assert.deepEqual(
      requests[0].songs.map((s) => s.recordingMbid).sort(),
      [LANTERN, NIGHT_SWIM].sort()
    );
  });

  it('requests what their song limit allows, and the rest as it frees up', async () => {
    getSettings().music.songQuota = { quotaLimit: 1, quotaDays: 7 };
    const list = await linked();
    assert.deepEqual(await songsOf(list), {
      'Lantern Song': 'approval',
      'Night Swim': 'limit',
      'Unheard Tune': 'unmatched',
    });

    // Declining the first request frees the limit; the next pass requests
    // the rest.
    const asked = await getRepository(MediaRequest).find();
    await getRepository(MediaRequest).update(
      asked.map((r) => r.id),
      { status: MediaRequestStatus.DECLINED }
    );
    await playlists.sync();
    await playlists.settled();
    const after = await songsOf(list);
    assert.equal(after['Night Swim'], 'approval');
  });

  it('sends a big import to an admin as one batch, outside the limit, when chosen', async () => {
    const settings = getSettings();
    settings.music.songQuota = { quotaLimit: 1, quotaDays: 7 };
    settings.music.playlists = {
      ...settings.music.playlists,
      overLimit: 'approve',
      approveOver: 1,
    };
    await getRepository(User).update(user.id, {
      permissions: Permission.REQUEST | Permission.AUTO_APPROVE,
    });
    user = await getRepository(User).findOneByOrFail({ id: user.id });
    const list = await linked();
    assert.deepEqual(await songsOf(list), {
      'Lantern Song': 'approval',
      'Night Swim': 'approval',
      'Unheard Tune': 'unmatched',
    });
    const [request] = await getRepository(MediaRequest).find();
    assert.equal(request.status, MediaRequestStatus.PENDING);
    assert.equal(request.songs.length, 2, 'not held back by the limit');
  });

  it('asks for none of a big import while some of it is still being found', async () => {
    const settings = getSettings();
    settings.music.playlists = {
      ...settings.music.playlists,
      overLimit: 'approve',
      approveOver: 1,
    };
    await getRepository(User).update(user.id, {
      permissions: Permission.REQUEST | Permission.AUTO_APPROVE,
    });
    user = await getRepository(User).findOneByOrFail({ id: user.id });
    // MusicBrainz stops answering mid-import.
    let answering = false;
    const search = MusicBrainz.prototype.searchRecordings;
    mock.method(
      MusicBrainz.prototype,
      'searchRecordings',
      async function (this: MusicBrainz, ...args: unknown[]) {
        if (!answering && args[0] === 'Night Swim') {
          throw new Error('MusicBrainz is busy');
        }
        return (search as (...a: unknown[]) => unknown).apply(this, args);
      }
    );
    const list = await linked();
    assert.equal(await getRepository(MediaRequest).count(), 0, 'none yet');
    assert.equal((await songsOf(list))['Lantern Song'], 'queued');

    answering = true;
    playlists.kick();
    await playlists.settled();
    const requests = await getRepository(MediaRequest).find();
    assert.equal(requests.length, 1, 'one batch');
    assert.equal(requests[0].status, MediaRequestStatus.PENDING);
    assert.equal(requests[0].songs.length, 2);
  });

  it('carries on by itself when MusicBrainz stops answering partway through', async () => {
    // Long enough that no slow database lets it run before it is looked at.
    playlists.stallRetryMs = 1_000;
    let busy = 2;
    const search = MusicBrainz.prototype.searchRecordings;
    mock.method(
      MusicBrainz.prototype,
      'searchRecordings',
      async function (this: MusicBrainz, ...args: unknown[]) {
        if (args[0] === 'Night Swim' && busy > 0) {
          busy--;
          throw new Error('MusicBrainz is busy');
        }
        return (search as (...a: unknown[]) => unknown).apply(this, args);
      }
    );
    try {
      const list = await linked();
      assert.equal((await songsOf(list))['Night Swim'], 'matching');
      assert.equal(playlists.retryState().waiting, true, 'a retry waits');
      // Nobody presses Check for New Songs: the retries find the rest.
      const until = Date.now() + 15_000;
      while (
        (await songsOf(list))['Night Swim'] === 'matching' &&
        Date.now() < until
      ) {
        await new Promise((r) => setTimeout(r, 20));
      }
      await playlists.settled();
      assert.equal(busy, 0, 'tried again after each busy answer');
      assert.notEqual((await songsOf(list))['Night Swim'], 'matching');
      assert.equal(
        playlists.retryState().waiting,
        false,
        'nothing left to retry'
      );
    } finally {
      playlists.cancelRetry();
      playlists.stallRetryMs = STALL_RETRY_MS;
    }
  });

  it('shows a song on an album that’s coming as requested until the album is here', async () => {
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MUSIC,
        tmdbId: 0,
        foreignId: ARTIST,
        status: MediaStatus.PROCESSING,
      })
    );
    const album = await getRepository(MusicAlbum).save(
      new MusicAlbum({
        mediaId: media.id,
        mbId: LANTERN_SINGLE,
        title: 'Lantern Song',
        secondaryTypes: [],
        status: MediaStatus.PROCESSING,
      })
    );
    // Every song is already covered: Lantern Song by that album, the rest
    // by nothing this test knows (already here).
    mock.method(MediaRequest, 'requestMusic', async () => {
      throw new NoAlbumsAvailableError(
        'Every song asked for is already here or on its way.',
        new Map([
          [
            LANTERN,
            {
              by: 'album' as const,
              albumMbid: LANTERN_SINGLE,
              albumTitle: 'Lantern Song',
              status: MediaStatus.PROCESSING,
            },
          ],
        ])
      );
    });
    const list = await linked();
    assert.equal((await songsOf(list))['Lantern Song'], 'requested');
    assert.equal((await songsOf(list))['Night Swim'], 'here');
    assert.equal(
      await getRepository(SongRequest).count(),
      0,
      'nothing requested twice'
    );

    await getRepository(MusicAlbum).update(album.id, {
      status: MediaStatus.AVAILABLE,
    });
    assert.equal((await songsOf(list))['Lantern Song'], 'here');
  });

  it('keeps a song taken off while it was being found off', async () => {
    const list = await makePlaylist();
    mock.method(
      MusicBrainz.prototype,
      'searchRecordings',
      async (title: string) => {
        // Removed from the playlist during the lookup.
        await getRepository(MediaListSong).update(
          { listId: list.id, title },
          { state: 'removed' }
        );
        const found = RECORDINGS.filter(
          (r) => r.title.toLowerCase() === title.toLowerCase()
        );
        return { count: found.length, offset: 0, recordings: found };
      }
    );
    await playlists.link(
      list,
      `https://open.spotify.com/playlist/${PLAYLIST_ID}`,
      user
    );
    await playlists.settled();
    const states = await getRepository(MediaListSong).find({
      where: { listId: list.id },
    });
    assert.ok(states.every((s) => s.state === 'removed'));
    assert.equal(await getRepository(MediaRequest).count(), 0);
  });

  it('keeps a song taken off while it was being requested off', async () => {
    const list = await makePlaylist();
    mock.method(MediaRequest, 'sendNotification', async () => {
      await getRepository(MediaListSong).update(
        { listId: list.id, title: 'Lantern Song' },
        { state: 'removed' }
      );
      return true;
    });
    await playlists.link(
      list,
      `https://open.spotify.com/playlist/${PLAYLIST_ID}`,
      user
    );
    await playlists.settled();
    const song = await getRepository(MediaListSong).findOneByOrFail({
      listId: list.id,
      title: 'Lantern Song',
    });
    assert.equal(await getRepository(MediaRequest).count(), 1);
    assert.equal(song.state, 'removed');
  });

  it('asks again for a song whose request was deleted, when tried again', async () => {
    const list = await linked();
    const lantern = await getRepository(MediaListSong).findOneByOrFail({
      listId: list.id,
      title: 'Lantern Song',
    });
    // An admin deletes it for being the wrong take.
    await getRepository(MediaRequest).remove(
      await getRepository(MediaRequest).findOneByOrFail({
        id: lantern.requestId!,
      })
    );
    await getRepository(MediaListSong).update(lantern.id, {
      recordingMbid: WRONG_TAKE,
    });
    assert.equal((await songsOf(list))['Lantern Song'], 'notGot');

    await playlists.retry(
      await getRepository(MediaListSong).findOneByOrFail({ id: lantern.id })
    );
    await playlists.settled();
    const now = await getRepository(MediaListSong).findOneByOrFail({
      id: lantern.id,
    });
    assert.notEqual(now.requestId, lantern.requestId);
    // Rematched rather than re-requested as before.
    assert.equal(now.recordingMbid, LANTERN);
    assert.equal((await songsOf(list))['Lantern Song'], 'approval');
  });

  it('asks for the rest together when one song of an artist can’t be', async () => {
    const list = await makePlaylist();
    const ids = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];
    await getRepository(MediaListSong).save(
      ids.map(
        (id, position) =>
          new MediaListSong({
            listId: list.id,
            sourceId: id,
            position,
            title: id,
            artistName: 'Glasswing',
            state: 'matched',
            recordingMbid: `a1b2c3d4-0000-4000-8000-0000000000${position}0`,
            artistMbid: ARTIST,
            requestForId: user.id,
          })
      )
    );
    const bad = `a1b2c3d4-0000-4000-8000-000000000030`;
    const asked: string[][] = [];
    mock.method(
      MediaRequest,
      'requestMusic',
      async (body: { songs: string[] }) => {
        if (body.songs.includes(bad)) {
          throw new InvalidMusicRequestError('only on compilations');
        }
        asked.push(body.songs);
        return Object.assign(new MediaRequest(), {
          id: asked.length,
          songs: body.songs.map((recordingMbid) => ({ recordingMbid })),
        });
      }
    );
    playlists.kick();
    await playlists.settled();
    assert.ok(asked.length <= 3, `${asked.length} requests`);
    assert.equal(asked.flat().length, 7);
    const states = await getRepository(MediaListSong).find({
      where: { listId: list.id },
    });
    assert.equal(states.filter((s) => s.state === 'failed').length, 1);
  });

  it('follows someone else’s request for a song, and asks afresh if it’s declined', async () => {
    const other = await getRepository(User).save(
      new User({
        email: `other-${Math.random()}@test.local`,
        avatar: '',
        permissions: Permission.REQUEST,
      })
    );
    const theirs = await MediaRequest.requestMusic(
      { artistMbid: ARTIST, songs: [NIGHT_SWIM] },
      other
    );
    const list = await linked();
    assert.equal((await songsOf(list))['Night Swim'], 'approval');
    const swim = await getRepository(MediaListSong).findOneByOrFail({
      listId: list.id,
      title: 'Night Swim',
    });
    assert.equal(swim.requestId, theirs.id);
    // Their request, so not this playlist's to notify about.
    assert.equal((await playlistOfRequests([theirs.id])).has(theirs.id), false);

    // An admin declines it, along with its songs.
    const declined = await getRepository(MediaRequest).findOneByOrFail({
      id: theirs.id,
    });
    declined.status = MediaRequestStatus.DECLINED;
    await getRepository(MediaRequest).save(declined);
    assert.equal((await songsOf(list))['Night Swim'], 'notGot');
    await playlists.retry(
      await getRepository(MediaListSong).findOneByOrFail({ id: swim.id })
    );
    await playlists.settled();
    const now = await getRepository(MediaListSong).findOneByOrFail({
      id: swim.id,
    });
    assert.notEqual(now.requestId, theirs.id);
    assert.equal((await songsOf(list))['Night Swim'], 'approval');
  });

  it('says why when songs can’t be asked for one at a time', async () => {
    getSettings().music.songRequests = false;
    const list = await linked();
    const view = await playlistView(list);
    const lantern = view.songs.find((s) => s.title === 'Lantern Song')!;
    assert.equal(lantern.state, 'failed');
    assert.match(lantern.problem ?? '', /one at a time/);
  });

  it('asks for nothing while Music is turned off, for everyone or for whoever linked it', async () => {
    const list = await makePlaylist();
    const queued = (sourceId: string, state: 'matched' | 'waiting') =>
      new MediaListSong({
        listId: list.id,
        sourceId,
        position: 0,
        title: 'Lantern Song',
        artistName: 'Glasswing',
        state,
        problem: state === 'waiting' ? 'limit' : null,
        recordingMbid: LANTERN,
        artistMbid: ARTIST,
        requestForId: user.id,
      });
    const [matched, waiting] = await getRepository(MediaListSong).save([
      queued('trk1', 'matched'),
      queued('trk2', 'waiting'),
    ]);
    const main = getSettings().main;
    main.disabledFeatures = ['music'];
    try {
      await playlists.retry(waiting);
      playlists.kick();
      await playlists.settled();
      assert.equal(await getRepository(MediaRequest).count(), 0);
      assert.equal(
        (await getRepository(MediaListSong).findOneByOrFail({ id: matched.id }))
          .state,
        'matched'
      );
    } finally {
      main.disabledFeatures = [];
    }

    await getRepository(UserSettings).save(
      new UserSettings({ user, disabledFeatures: ['music'] })
    );
    playlists.kick();
    await playlists.settled();
    assert.equal(await getRepository(MediaRequest).count(), 0);
    const held = await getRepository(MediaListSong).find({
      where: { listId: list.id },
      order: { id: 'ASC' },
    });
    assert.deepEqual(
      held.map((s) => [s.state, s.problem]),
      [
        ['waiting', 'Music is turned off.'],
        ['waiting', 'Music is turned off.'],
      ]
    );
  });

  it('brings in only new songs when read again, and not ones taken off', async () => {
    const list = await linked();
    const taken = await getRepository(MediaListSong).findOneByOrFail({
      listId: list.id,
      title: 'Unheard Tune',
    });
    await getRepository(MediaListSong).update(taken.id, { state: 'removed' });
    page = spotifyPage([
      ...TRACKS,
      { id: 'trk4', title: 'Fresh Song', artists: 'Glasswing' },
    ]);
    await getRepository(MediaList).update(list.id, {
      sourceReadAt: new Date(Date.now() - 24 * 60 * 60_000),
    });
    await playlists.sync();
    await playlists.settled();
    const titles = (await playlistView(list)).songs.map((s) => s.title);
    assert.deepEqual(titles, ['Lantern Song', 'Night Swim', 'Fresh Song']);
    assert.equal(
      await getRepository(MediaListSong).count({ where: { listId: list.id } }),
      4
    );
  });

  it('looks again for a song MusicBrainz didn’t know, each week and when asked', async () => {
    const list = await linked();
    const unheard = await getRepository(MediaListSong).findOneByOrFail({
      listId: list.id,
      title: 'Unheard Tune',
    });
    // MusicBrainz now has it.
    RECORDINGS.push({
      id: 'a1b2c3d4-0010-4000-8000-000000000010',
      title: 'Unheard Tune',
      length: 100_000,
      'artist-credit': credit,
      releases: [onRelease('5d1c7b20-3e4f-4a8b-9c0d-1e2f3a4b5c6d', 'Unheard')],
    });
    try {
      // Under a week: unchanged.
      await playlists.sync();
      await playlists.settled();
      assert.equal((await songsOf(list))['Unheard Tune'], 'unmatched');

      await playlists.retry(unheard);
      await playlists.settled();
      assert.equal((await songsOf(list))['Unheard Tune'], 'approval');
    } finally {
      RECORDINGS.pop();
    }
  });

  it('says plainly when the page can’t be read', async () => {
    const list = await makePlaylist();
    page = '<html>nothing here</html>';
    await assert.rejects(
      playlists.link(list, `spotify:playlist:${PLAYLIST_ID}`, user),
      /Spotify’s page for that playlist has changed/
    );
    await assert.rejects(
      playlists.link(list, 'https://example.com/x', user),
      /isn’t a link to a Spotify or Apple Music playlist/
    );
  });
});

describe('a playlist’s songs as they are got', () => {
  it('each follow their own part of the request', async () => {
    const list = await linked();
    const [request] = await getRepository(MediaRequest).find();
    // One song can't be fetched: the request fails, the other continues.
    await getRepository(MediaRequest).update(request.id, {
      status: MediaRequestStatus.FAILED,
    });
    await getRepository(SongRequest).update(
      { recordingMbid: LANTERN },
      { status: MediaRequestStatus.FAILED }
    );
    await getRepository(SongRequest).update(
      { recordingMbid: NIGHT_SWIM },
      { status: MediaRequestStatus.APPROVED }
    );
    assert.deepEqual(await songsOf(list), {
      'Lantern Song': 'notGot',
      'Night Swim': 'requested',
      'Unheard Tune': 'unmatched',
    });

    // Try again retries the request and the song with it, for an owner
    // whose requests need no approval, as Retry would.
    const song = await getRepository(MediaListSong).findOneByOrFail({
      listId: list.id,
      recordingMbid: LANTERN,
    });
    assert.match(
      (await playlists.retry(song)) ?? '',
      /an admin retries it/,
      'not for an owner whose requests wait for an admin'
    );
    assert.equal(
      (await getRepository(MediaRequest).findOneByOrFail({ id: request.id }))
        .status,
      MediaRequestStatus.FAILED
    );
    await getRepository(User).update(user.id, {
      permissions: Permission.REQUEST | Permission.AUTO_APPROVE,
    });
    assert.equal(await playlists.retry(song), undefined);
    const again = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(again.status, MediaRequestStatus.APPROVED);
    assert.equal(
      again.songs.find((s) => s.recordingMbid === LANTERN)?.status,
      MediaRequestStatus.APPROVED
    );
  });
});

describe('a playlist’s songs that couldn’t be got', () => {
  it('are told as one, once they have settled', async () => {
    const list = await linked();
    const [request] = await getRepository(MediaRequest).find();
    await getRepository(MediaRequest).update(request.id, {
      status: MediaRequestStatus.FAILED,
    });
    await getRepository(SongRequest).update(
      { recordingMbid: LANTERN },
      { status: MediaRequestStatus.FAILED }
    );
    // Night Swim is still on its way.
    await getRepository(SongRequest).update(
      { recordingMbid: NIGHT_SWIM },
      { status: MediaRequestStatus.APPROVED }
    );
    const failed = await getRepository(MediaRequest).find({
      relations: { media: true, requestedBy: true },
    });
    const listOf = await playlistOfRequests(failed.map((r) => r.id));
    assert.equal(listOf.get(request.id), list.id);
    const told: {
      type: Notification;
      subject: string;
      actionUrl?: string;
      message?: string;
      holdUser?: boolean;
      notifyAdmin?: boolean;
    }[] = [];
    mock.method(
      notificationManager,
      'sendNotification',
      (type: Notification, payload: Omit<(typeof told)[number], 'type'>) => {
        told.push({ type, ...payload });
      }
    );
    const failedAt = new Date(failed[0].updatedAt).getTime();

    // Failures still arriving: held.
    await notifyPlaylistFailures(failed, listOf, failedAt + 60_000);
    assert.equal(told.length, 0);

    // Settled, but the playlist is still working on its other songs: held
    // until it's done, so admins hear once, with its owner.
    await notifyPlaylistFailures(failed, listOf, failedAt + QUIET_MS);
    assert.equal(told.length, 0);
    await getRepository(SongRequest).update(
      { recordingMbid: NIGHT_SWIM },
      { status: MediaRequestStatus.COMPLETED }
    );

    // Done: one for admins and channels naming the failed song. The owner
    // hears of it in the playlist's done notice instead.
    await notifyPlaylistFailures(failed, listOf, failedAt + QUIET_MS);
    assert.equal(told.length, 1);
    const [admins] = told;
    assert.equal(admins.type, Notification.MEDIA_FAILED);
    assert.equal(admins.holdUser, true);
    assert.equal(admins.subject, 'Playlist import — 1 song');
    assert.equal(admins.message, 'Lantern Song (radio edit) — Glasswing');
    assert.equal(admins.actionUrl, `/lists/${list.id}`);

    // Sent only once.
    await notifyPlaylistFailures(failed, listOf, failedAt + LONGEST_MS);
    assert.equal(told.length, 1);
  });
});

describe('a playlist that’s done', () => {
  it('tells its owner once, with what came of its songs, and not song by song', async () => {
    const told: { type: Notification; subject?: string; message?: string }[] =
      [];
    mock.method(
      notificationManager,
      'sendNotification',
      (type: Notification, payload: { subject?: string; message?: string }) => {
        told.push({ type, ...payload });
      }
    );
    const sent = mock.method(MediaRequest, 'sendNotification');
    const list = await linked();
    const [request] = await getRepository(MediaRequest).find({
      relations: { media: true, requestedBy: true },
    });
    // Approved and on their way.
    await getRepository(MediaRequest).update(request.id, {
      status: MediaRequestStatus.APPROVED,
    });
    await getRepository(SongRequest).update(
      { recordingMbid: In([LANTERN, NIGHT_SWIM]) },
      { status: MediaRequestStatus.APPROVED }
    );
    // Its own requests don't announce approval or arrival one by one.
    sent.mock.restore();
    for (const type of [
      Notification.MEDIA_AUTO_APPROVED,
      Notification.MEDIA_AVAILABLE,
    ]) {
      assert.equal(
        await MediaRequest.sendNotification(request, request.media, type),
        true
      );
    }
    assert.equal(told.length, 0, 'nothing per song');

    // Still on their way: nothing yet.
    await notifyDonePlaylists();
    assert.equal(told.length, 0);

    await getRepository(SongRequest).update(
      { recordingMbid: In([LANTERN, NIGHT_SWIM]) },
      { status: MediaRequestStatus.COMPLETED }
    );
    await notifyDonePlaylists();
    assert.equal(told.length, 1);
    assert.equal(told[0].type, Notification.PLAYLIST_UPDATE);
    assert.equal(told[0].subject, `${list.name} is done`);
    assert.equal(told[0].message, '2 songs available · 1 not on MusicBrainz');

    // Once.
    await notifyDonePlaylists();
    assert.equal(told.length, 1);
  });

  it('tells its owner again when a song waiting for approval comes later', async () => {
    const told: { type: Notification; message?: string }[] = [];
    mock.method(
      notificationManager,
      'sendNotification',
      (type: Notification, payload: { message?: string }) => {
        told.push({ type, ...payload });
      }
    );
    const list = await linked();
    const [request] = await getRepository(MediaRequest).find();
    await getRepository(MediaRequest).update(request.id, {
      status: MediaRequestStatus.APPROVED,
    });
    await getRepository(SongRequest).update(
      { recordingMbid: LANTERN },
      { status: MediaRequestStatus.COMPLETED }
    );
    // Waiting for an admin.
    await getRepository(SongRequest).update(
      { recordingMbid: NIGHT_SWIM },
      { status: MediaRequestStatus.PENDING }
    );
    await notifyDonePlaylists();
    assert.equal(told.length, 1);
    assert.equal(
      told[0].message,
      '1 song available · 1 waiting for approval · 1 not on MusicBrainz'
    );

    // Approved, much later than songs last changed: the playlist's rows
    // don't change, only the song's request.
    const later = Date.now() + 30 * 24 * 60 * 60_000;
    await getRepository(SongRequest).update(
      { recordingMbid: NIGHT_SWIM },
      { status: MediaRequestStatus.APPROVED }
    );
    await notifyDonePlaylists(later);
    assert.equal(told.length, 1, 'on its way: nothing yet');
    await getRepository(SongRequest).update(
      { recordingMbid: NIGHT_SWIM },
      { status: MediaRequestStatus.COMPLETED }
    );
    await notifyDonePlaylists(later);
    assert.equal(told.length, 2);
    assert.equal(told[1].message, '2 songs available · 1 not on MusicBrainz');

    // Nothing waiting now: once.
    await notifyDonePlaylists(later + 60_000);
    assert.equal(told.length, 2);
    const saved = await getRepository(MediaList).findOneOrFail({
      where: { id: list.id },
    });
    assert.equal(saved.doneNotice?.waiting, 0);
  });
});

describe('a song of a finished playlist retried after it failed', () => {
  it('has its owner told again, even if it only fails again', async () => {
    let told = 0;
    mock.method(notificationManager, 'sendNotification', () => {
      told++;
    });
    const list = await linked();
    const [request] = await getRepository(MediaRequest).find();
    const fail = async () => {
      await getRepository(MediaRequest).update(request.id, {
        status: MediaRequestStatus.FAILED,
      });
      await getRepository(SongRequest).update(
        { recordingMbid: In([LANTERN, NIGHT_SWIM]) },
        { status: MediaRequestStatus.FAILED }
      );
    };
    await fail();
    await notifyDonePlaylists();
    await notifyDonePlaylists();
    const before = told;
    assert.equal(before, 1);

    const song = await getRepository(MediaListSong).findOneOrFail({
      where: { listId: list.id, requestId: request.id },
    });
    await getRepository(MediaListSong).update(
      { listId: list.id },
      { updatedAt: new Date(Date.now() - 60 * 60_000) }
    );
    mock.method(
      playlists as unknown as { retryRequest: () => Promise<undefined> },
      'retryRequest',
      async () => undefined
    );
    assert.equal(await playlists.retry(song), undefined);
    await fail();
    await notifyDonePlaylists();
    assert.equal(told, before + 1);
  });
});

describe('a linked playlist that can’t be read', () => {
  it('is told to its owner once, as it starts', async () => {
    const list = await linked();
    await getRepository(MediaList).update(list.id, {
      sourceReadAt: new Date(Date.now() - 2 * 24 * 60 * 60_000),
    });
    const told: { type: Notification; subject: string; userId?: number }[] = [];
    mock.method(
      notificationManager,
      'sendNotification',
      (
        type: Notification,
        payload: { subject: string; notifyUser?: { id: number } }
      ) => {
        told.push({
          type,
          subject: payload.subject,
          userId: payload.notifyUser?.id,
        });
      }
    );
    mock.method(axios, 'get', async () => {
      throw new Error('Request failed with status code 404');
    });

    await playlists.sync();
    await playlists.settled();
    assert.deepEqual(told, [
      {
        type: Notification.PLAYLIST_UPDATE,
        subject: `${list.name}: its playlist can’t be read`,
        userId: user.id,
      },
    ]);

    // Still unreadable next time: no second notice.
    await playlists.sync();
    await playlists.settled();
    assert.equal(told.length, 1);
  });
});

describe('a playlist’s requests in a row of requests', () => {
  const requests = () =>
    getRepository(MediaRequest).createQueryBuilder('request');

  it('are shown once, for their playlist', async () => {
    const list = await linked();
    assert.equal(await withoutPlaylistRequests(requests()).getCount(), 0);

    const [group, ...rest] = await playlistRequestGroups(requests(), user, 10);
    assert.deepEqual(rest, []);
    assert.equal(group.listId, list.id);
    assert.equal(group.canOpen, true);
    assert.equal(group.requestedBy.id, user.id);
    assert.equal(group.songs, 3);
    assert.equal(group.approval, 2);
    assert.equal(group.waiting, 0);
    assert.deepEqual(group.albums, [LANTERN_SINGLE, NIGHT_SWIM_SINGLE]);

    // A viewer who can't open the list gets no link to it.
    const other = await getRepository(User).save(
      new User({
        email: `pl-other-${Math.random()}@test.local`,
        avatar: '',
        permissions: Permission.ADMIN,
      })
    );
    const [seen] = await playlistRequestGroups(requests(), other, 10);
    assert.equal(seen.listId, list.id);
    assert.equal(seen.canOpen, false);
  });

  it('say when nothing more can arrive', async () => {
    const list = await linked();
    await getRepository(SongRequest)
      .createQueryBuilder()
      .update()
      .set({ status: MediaRequestStatus.DECLINED })
      .execute();
    const [group] = await playlistRequestGroups(requests(), user, 10);
    assert.equal(group.listId, list.id);
    assert.equal(group.declined, 2);
    assert.equal(group.unmatched, 1);
  });
});

describe('a song Deezer lists', () => {
  const ISRC_TAKE = 'a1b2c3d4-0010-4000-8000-000000000010';
  const HARBOUR = '7c1d2e3f-4a5b-4c6d-8e7f-90a1b2c3d4e5';
  const ISRC = 'QZABC2600001';
  const listing = (
    id: number,
    title: string,
    seconds: number,
    albumId: number
  ): DeezerTrack => ({
    id,
    title,
    title_short: title,
    title_version: '',
    duration: seconds,
    artist: { id: 9, name: 'Glasswing' },
    album: { id: albumId, title: 'Harbour Lights' },
  });
  const deezerLists = (tracks: Record<string, DeezerTrack>, isrc = ISRC) => {
    mock.method(DeezerAPI.prototype, 'searchTracks', async (title: string) =>
      tracks[title] ? [tracks[title]] : []
    );
    mock.method(DeezerAPI.prototype, 'getTrack', async (id: number) => {
      const track = Object.values(tracks).find((t) => t.id === id);
      return track ? { ...track, isrc, track_position: 3 } : null;
    });
  };
  const songNamed = async (list: MediaList, title: string) =>
    getRepository(MediaListSong).findOneByOrFail({ listId: list.id, title });

  it('is matched to the recording its ISRC names, over one its name and length would pick', async () => {
    deezerLists({ 'Lantern Song': listing(11, 'Lantern Song', 215, 501) });
    // The radio edit is nearer in length, but the ISRC names the album
    // take the store lists.
    mock.method(
      MusicBrainz.prototype,
      'searchRecordingsByIsrc',
      async (code: string) => ({
        count: 1,
        offset: 0,
        recordings:
          code === ISRC
            ? [
                {
                  id: ISRC_TAKE,
                  title: 'Lantern Song',
                  length: 216_000,
                  'artist-credit': credit,
                  releases: [onRelease(HARBOUR, 'Harbour Lights', 'Album')],
                },
              ]
            : [],
      })
    );
    const list = await linked();
    const lantern = await songNamed(list, 'Lantern Song');
    assert.equal(lantern.recordingMbid, ISRC_TAKE);
    assert.equal(lantern.isrc, ISRC);
    assert.equal(lantern.catalog?.albumId, 501);
    assert.equal(lantern.catalog?.trackNumber, 3);
    // Songs Deezer lacks are matched by name.
    assert.equal(
      (await songNamed(list, 'Night Swim')).recordingMbid,
      NIGHT_SWIM
    );
  });

  it('is matched by name when MusicBrainz has no recording with its ISRC, or Deezer can’t be asked', async () => {
    deezerLists({ 'Lantern Song': listing(11, 'Lantern Song', 215, 501) });
    mock.method(MusicBrainz.prototype, 'searchRecordingsByIsrc', async () => ({
      count: 0,
      offset: 0,
      recordings: [],
    }));
    let list = await linked();
    assert.equal(
      (await songNamed(list, 'Lantern Song')).recordingMbid,
      LANTERN
    );

    mock.method(DeezerAPI.prototype, 'searchTracks', async () => {
      throw new Error('connect ECONNREFUSED');
    });
    list = await linked();
    const lantern = await songNamed(list, 'Lantern Song');
    assert.equal(lantern.recordingMbid, LANTERN);
    assert.equal(lantern.isrc, null);
  });

  it('is matched to the artist’s own recording when its ISRC is only on others’ compilations', async () => {
    deezerLists({ 'Lantern Song': listing(11, 'Lantern Song', 215, 501) });
    const various = [
      {
        name: 'Various Artists',
        artist: {
          id: '89ad4ac3-39f7-470e-963a-56509c546377',
          name: 'Various Artists',
        },
      },
    ];
    // The ISRC's recording is only on another artist's compilation, which
    // can't be requested.
    mock.method(MusicBrainz.prototype, 'searchRecordingsByIsrc', async () => ({
      count: 1,
      offset: 0,
      recordings: [
        {
          id: ISRC_TAKE,
          title: 'Lantern Song',
          length: 214_000,
          'artist-credit': credit,
          releases: [
            {
              ...onRelease(HARBOUR, 'Harbour Lights Hits', 'Album'),
              'artist-credit': various,
              'release-group': {
                id: HARBOUR,
                title: 'Harbour Lights Hits',
                'primary-type': 'Album',
                'secondary-types': ['Compilation'],
              },
            },
          ],
        },
      ],
    }));
    let list = await linked();
    // The artist's own single version, same length.
    assert.equal(
      (await songNamed(list, 'Lantern Song')).recordingMbid,
      LANTERN
    );

    // Their own is a different length, so the ISRC match stays.
    mock.method(
      MusicBrainz.prototype,
      'searchRecordings',
      async (title: string) => {
        const found = RECORDINGS.filter(
          (r) =>
            r.id !== LANTERN && r.title.toLowerCase() === title.toLowerCase()
        );
        return { count: found.length, offset: 0, recordings: found };
      }
    );
    list = await linked();
    assert.equal(
      (await songNamed(list, 'Lantern Song')).recordingMbid,
      ISRC_TAKE
    );
  });

  it('offers adding to MusicBrainz a song it doesn’t have', async () => {
    deezerLists({ 'Unheard Tune': listing(12, 'Unheard Tune', 100, 777) });
    mock.method(MusicBrainz.prototype, 'searchRecordingsByIsrc', async () => ({
      count: 0,
      offset: 0,
      recordings: [],
    }));
    const list = await linked();
    const shown = (await playlistView(list)).songs;
    const unheard = shown.find((s) => s.title === 'Unheard Tune');
    assert.equal(unheard?.state, 'unmatched');
    assert.equal(
      unheard?.addToMusicBrainz,
      'https://harmony.pulsewidth.org.uk/release?deezer=777'
    );
    // Matched, or not on Deezer either: no add link.
    assert.ok(
      shown
        .filter((s) => s.title !== 'Unheard Tune')
        .every((s) => s.addToMusicBrainz === null)
    );
  });

  it('is not looked up with Deezer turned off', async () => {
    getSettings().music.deezer = false;
    const asked = mock.method(
      DeezerAPI.prototype,
      'searchTracks',
      async () => []
    );
    const list = await linked();
    assert.equal(asked.mock.callCount(), 0);
    assert.equal(
      (await songNamed(list, 'Lantern Song')).recordingMbid,
      LANTERN
    );
  });
});

describe('a song added to a playlist', () => {
  const OTHER_ALBUM = 'a1b2c3d4-0010-4000-8000-000000000010';
  const HARBOUR_LIGHTS = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a';
  const TRACK = 'f0e1d2c3-b4a5-4697-8879-6a5b4c3d2e1f';
  const onAlbum: MbRecording = {
    id: OTHER_ALBUM,
    title: 'Lantern Song',
    length: 214_000,
    'artist-credit': credit,
    releases: [onRelease(HARBOUR_LIGHTS, 'Harbour Lights', 'Album')],
  };
  let idSearches: string[][];

  beforeEach(() => {
    idSearches = [];
    RECORDINGS.push(onAlbum);
    mock.method(
      MusicBrainz.prototype,
      'searchRecordingsByIds',
      async (ids: string[]) => {
        idSearches.push(ids);
        const found = RECORDINGS.filter(
          (r) => ids.includes(r.id) || (ids.includes(TRACK) && r.id === LANTERN)
        );
        return { count: found.length, offset: 0, recordings: found };
      }
    );
    mock.method(
      MusicBrainz.prototype,
      'searchReleaseGroupsByIds',
      async (ids: string[]) => ({
        count: ids.includes(HARBOUR_LIGHTS) ? 1 : 0,
        offset: 0,
        'release-groups': ids.includes(HARBOUR_LIGHTS)
          ? [{ id: HARBOUR_LIGHTS, title: 'Harbour Lights' }]
          : [],
      })
    );
    mock.method(MusicBrainz.prototype, 'keepRecordings', async () => undefined);
  });

  afterEach(() => {
    RECORDINGS.splice(RECORDINGS.indexOf(onAlbum), 1);
  });

  const stored = async (list: MediaList, title: string) =>
    getRepository(MediaListSong).findOneByOrFail({ listId: list.id, title });

  it('goes at the end, matched and requested for the owner', async () => {
    const list = await linked();
    const { added, song } = await playlists.addSong(list, {
      title: 'Night Swim',
      artistName: 'Someone Else',
      length: 190_000,
    });
    assert.equal(added, true);
    assert.equal(song.position, 3);
    assert.equal(song.requestForId, user.id);
    assert.ok(song.sourceId.startsWith('added:'));
    await playlists.settled();
    assert.equal((await stored(list, 'Night Swim')).listId, list.id);
  });

  it('is not added twice, by title and artist or by recording', async () => {
    const list = await makePlaylist();
    const first = await playlists.addSong(list, {
      title: 'Lantern Song',
      artistName: 'Glasswing',
      mbids: [LANTERN],
    });
    await playlists.settled();
    const again = await playlists.addSong(list, {
      title: ' lantern song ',
      artistName: 'GLASSWING',
    });
    assert.equal(again.added, false);
    assert.equal(again.song.id, first.song.id);
    const byId = await playlists.addSong(list, {
      title: 'Lantern Song (Radio Edit)',
      artistName: 'Glasswing',
      mbids: [LANTERN.toUpperCase()],
    });
    assert.equal(byId.added, false);
    assert.equal(
      await getRepository(MediaListSong).count({ where: { listId: list.id } }),
      1
    );
  });

  it('is put back when it had been taken off', async () => {
    const list = await makePlaylist();
    const { song } = await playlists.addSong(list, {
      title: 'Unheard Tune',
      artistName: 'Glasswing',
    });
    await playlists.settled();
    await getRepository(MediaListSong).update(song.id, { state: 'removed' });
    const again = await playlists.addSong(list, {
      title: 'Unheard Tune',
      artistName: 'Glasswing',
    });
    assert.equal(again.added, false);
    assert.notEqual(again.song.state, 'removed');
    await playlists.settled();
    assert.notEqual((await stored(list, 'Unheard Tune')).state, 'removed');
  });

  it('is the recording its MusicBrainz recording id names', async () => {
    const list = await makePlaylist();
    await playlists.addSong(list, {
      title: 'Lantern Song',
      artistName: 'Glasswing',
      // The album take, though the radio edit is nearer this length.
      length: 214_000,
      mbids: [LANTERN_ALBUM, 'not-an-id'],
    });
    await playlists.settled();
    assert.deepEqual(idSearches[0], [LANTERN_ALBUM]);
    assert.equal(
      (await stored(list, 'Lantern Song')).recordingMbid,
      LANTERN_ALBUM
    );
  });

  it('is the recording its track id is of', async () => {
    const list = await makePlaylist();
    await playlists.addSong(list, {
      title: 'Lantern Song',
      artistName: 'Glasswing',
      mbids: [TRACK],
    });
    await playlists.settled();
    assert.equal((await stored(list, 'Lantern Song')).recordingMbid, LANTERN);
  });

  it('prefers the album it is on, by id or by title', async () => {
    const byId = await makePlaylist();
    await playlists.addSong(byId, {
      title: 'Lantern Song',
      artistName: 'Glasswing',
      length: 214_000,
      mbids: [HARBOUR_LIGHTS],
    });
    const byTitle = await makePlaylist();
    await playlists.addSong(byTitle, {
      title: 'Lantern Song',
      artistName: 'Glasswing',
      albumTitle: 'Harbour Lights',
      length: 214_000,
    });
    await playlists.settled();
    assert.equal(
      (await stored(byId, 'Lantern Song')).recordingMbid,
      OTHER_ALBUM
    );
    assert.equal(
      (await stored(byTitle, 'Lantern Song')).recordingMbid,
      OTHER_ALBUM
    );
  });

  it('stays on a linked playlist after its next read', async () => {
    const list = await linked();
    await playlists.addSong(list, {
      title: 'Static Garden',
      artistName: 'Glasswing',
    });
    await playlists.settled();
    // A day later, so the playlist is read again.
    await playlists.sync(Date.now() + 2 * 24 * 60 * 60_000);
    await playlists.settled();
    assert.equal(
      (await stored(list, 'Static Garden')).sourceId,
      'added:static garden|glasswing'
    );
    assert.notEqual((await stored(list, 'Static Garden')).state, 'removed');
  });
});

describe('a linked playlist with importing turned off', () => {
  const LATER = 2 * 24 * 60 * 60_000;
  const withANewSong = () =>
    spotifyPage([
      ...TRACKS,
      { id: 'trk4', title: 'Harbour Lights', artists: 'Glasswing' },
    ]);
  const titles = async (list: MediaList) =>
    (await playlistView(list)).songs.map((song) => song.title);

  it('isn’t read again for anyone, and is once importing is back on', async () => {
    const list = await linked();
    page = withANewSong();
    getSettings().music.playlists.importing = false;
    await playlists.sync(Date.now() + LATER);
    await playlists.settled();
    assert.equal((await titles(list)).includes('Harbour Lights'), false);

    getSettings().music.playlists.importing = true;
    await playlists.sync(Date.now() + LATER);
    await playlists.settled();
    assert.equal((await titles(list)).includes('Harbour Lights'), true);
  });

  it('isn’t read again while it’s off for whoever linked it', async () => {
    const list = await linked();
    page = withANewSong();
    await getRepository(User).update(user.id, { playlistLink: false });
    await playlists.sync(Date.now() + LATER);
    await playlists.settled();
    assert.equal((await titles(list)).includes('Harbour Lights'), false);

    await getRepository(User).update(user.id, { playlistLink: true });
    await playlists.sync(Date.now() + LATER);
    await playlists.settled();
    assert.equal((await titles(list)).includes('Harbour Lights'), true);
  });
});

describe('a playlist checked for new songs now', () => {
  it('brings in what was added since, without waiting a day', async () => {
    const list = await linked();
    page = spotifyPage([
      ...TRACKS,
      { id: 'trk4', title: 'Harbour Lights', artists: 'Glasswing' },
    ]);
    await playlists.checkNow(list);
    await playlists.settled();
    const view = await playlistView(list);
    assert.equal(view.songs.length, TRACKS.length + 1);
    assert.equal(view.songs.at(-1)?.title, 'Harbour Lights');
  });

  it('says so when the playlist isn’t linked', async () => {
    const list = await makePlaylist();
    await assert.rejects(
      playlists.checkNow(list),
      (e: Error) =>
        e instanceof PlaylistLinkError &&
        e.message ===
          'This playlist isn’t linked to a Spotify or Apple Music playlist.'
    );
  });

  it('keeps why it couldn’t be read on the playlist', async () => {
    const list = await linked();
    page = '<html></html>';
    await assert.rejects(
      playlists.checkNow(list),
      (e: Error) => e instanceof PlaylistSourceError
    );
    const after = await getRepository(MediaList).findOneByOrFail({
      id: list.id,
    });
    assert.ok(after.sourceProblem);
  });
});
