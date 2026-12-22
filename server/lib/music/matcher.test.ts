import type { LidarrArtist } from '@server/api/servarr/lidarr';
import { MediaStatus } from '@server/constants/media';
import { artistStatus, lidarrStatus } from '@server/lib/music/availability';
import {
  LidarrIndex,
  folderName,
  matchByFolderOrTitle,
  normalizeName,
  parentPath,
} from '@server/lib/music/matcher';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

/*
 * Pure music matching rules: name and folder normalisation, folder/title
 * matching, and artist status from album statuses.
 */

describe('names and folders', () => {
  it('are compared without case, accents, “the”, “&” or punctuation', () => {
    assert.equal(normalizeName('The Tin Larks'), normalizeName('tinlarks'));
    assert.equal(normalizeName('Sölvi'), 'solvi');
    assert.equal(normalizeName('Hollis & Wren'), 'hollisandwren');
    assert.equal(normalizeName('Static Garden (1997)'), 'staticgarden1997');
    assert.equal(normalizeName('坂本龍一'), '坂本龍一');
    assert.equal(normalizeName(undefined), '');
  });

  it('takes the last folder of a path, either kind of slash', () => {
    assert.equal(folderName('/music/Glasswing/Fog B/'), 'Fog B');
    assert.equal(folderName('D:\\Music\\Glasswing\\Fog B'), 'Fog B');
    assert.equal(
      parentPath('/music/Glasswing/Fog B/01.flac'),
      '/music/Glasswing/Fog B'
    );
    assert.equal(parentPath('/music/Glasswing/'), '/music');
    assert.equal(folderName(undefined), undefined);
  });
});

describe('matching an album by folder or title', () => {
  const candidates = [
    { mbid: 'sing', title: 'Sing to the Ferryman', releaseDate: '2003-06-09' },
    { mbid: 'kid-a', title: 'Fog B', releaseDate: '2000-10-02' },
    { mbid: 'live', title: 'Live', releaseDate: '1994' },
    { mbid: 'live-2', title: 'Live', releaseDate: '2001' },
    { mbid: 'kept', title: 'Bootleg', folder: 'bootleg-1995' },
  ];

  it('matches the folder against a title, with or without its year', () => {
    assert.equal(
      matchByFolderOrTitle(
        { path: '/m/Glasswing/Sing to the Ferryman (2003)', title: 'x' },
        candidates
      ),
      'sing'
    );
    assert.equal(
      matchByFolderOrTitle(
        { path: '/m/Glasswing/Fog B', title: 'x' },
        candidates
      ),
      'kid-a'
    );
    // A folder stored for this album earlier.
    assert.equal(
      matchByFolderOrTitle(
        { path: '/m/R/Bootleg-1995', title: 'x' },
        candidates
      ),
      'kept'
    );
  });

  it('then the title and year, and only a single match', () => {
    assert.equal(matchByFolderOrTitle({ title: 'FOG B' }, candidates), 'kid-a');
    assert.equal(
      matchByFolderOrTitle({ title: 'Live', year: 2001 }, candidates),
      'live-2'
    );
    // Two albums with that title and no year: ambiguous.
    assert.equal(
      matchByFolderOrTitle({ title: 'Live' }, candidates),
      undefined
    );
    assert.equal(
      matchByFolderOrTitle({ title: 'Fog B', year: 2009 }, candidates),
      undefined
    );
    assert.equal(
      matchByFolderOrTitle({ title: 'Somnolent' }, candidates),
      undefined
    );
  });
});

describe('a Lidarr artist by folder or name', () => {
  const ONE = '3c9e5f21-8d47-4b6a-a1e3-5f7d2c90b844';
  const TWO = '5c72e1b9-4f3d-4a86-b917-d2a8f60c3e51';
  /** An index of Lidarrs that each have an artist of one name and folder. */
  const lidarrs = (...mbids: string[]) => {
    const index = new LidarrIndex([], { full: false });
    const { addArtist } = index as unknown as {
      addArtist: (serverId: number, artist: Partial<LidarrArtist>) => void;
    };
    mbids.forEach((foreignArtistId, serverId) =>
      addArtist.call(index, serverId, {
        id: 7,
        foreignArtistId,
        artistName: 'Glasswing',
        path: '/music/Glasswing',
      })
    );
    return index;
  };

  it('is found when two Lidarrs have the same one', () => {
    const index = lidarrs(ONE, ONE);
    assert.equal(index.artistByFolder('/data/Glasswing')?.mbid, ONE);
    assert.equal(index.artistByName('glasswing')?.mbid, ONE);
  });

  it('is not guessed between two of that name', () => {
    const index = lidarrs(ONE, TWO);
    assert.equal(index.artistByFolder('/data/Glasswing'), undefined);
    assert.equal(index.artistByName('Glasswing'), undefined);
    assert.equal(index.artistByName('Harbour Lights'), undefined);
  });
});

describe('statuses', () => {
  it('follow Lidarr’s files when Lidarr decides', () => {
    assert.equal(lidarrStatus(10, 10), MediaStatus.AVAILABLE);
    assert.equal(lidarrStatus(10, 12), MediaStatus.AVAILABLE);
    assert.equal(lidarrStatus(10, 3), MediaStatus.PARTIALLY_AVAILABLE);
    assert.equal(lidarrStatus(10, 0), undefined);
    assert.equal(lidarrStatus(0, 0), undefined);
  });

  const { AVAILABLE, PARTIALLY_AVAILABLE, PROCESSING, PENDING, UNKNOWN } =
    MediaStatus;
  const album = (status: MediaStatus, wanted = false) => ({ status, wanted });

  it('make an artist available once every album wanted is here', () => {
    assert.equal(
      artistStatus(PROCESSING, [album(AVAILABLE, true), album(UNKNOWN)]),
      AVAILABLE
    );
    assert.equal(
      artistStatus(PROCESSING, [
        album(AVAILABLE, true),
        album(PROCESSING, true),
      ]),
      PARTIALLY_AVAILABLE
    );
    // Nothing wanted: some music is here, so partly available.
    assert.equal(
      artistStatus(UNKNOWN, [album(AVAILABLE)]),
      PARTIALLY_AVAILABLE
    );
    assert.equal(
      artistStatus(UNKNOWN, [album(PARTIALLY_AVAILABLE, true)]),
      PARTIALLY_AVAILABLE
    );
  });

  it('leave what requests say while nothing is here', () => {
    assert.equal(artistStatus(PENDING, [album(UNKNOWN, true)]), PENDING);
    assert.equal(artistStatus(PROCESSING, []), PROCESSING);
    assert.equal(artistStatus(UNKNOWN, [album(PROCESSING, true)]), PROCESSING);
    assert.equal(artistStatus(UNKNOWN, [album(UNKNOWN)]), UNKNOWN);
  });

  it('go down with their albums', () => {
    assert.equal(
      artistStatus(AVAILABLE, [album(MediaStatus.DELETED, true)]),
      MediaStatus.DELETED
    );
    assert.equal(artistStatus(PARTIALLY_AVAILABLE, [album(UNKNOWN)]), UNKNOWN);
    assert.equal(
      artistStatus(MediaStatus.BLOCKLISTED, [album(AVAILABLE, true)]),
      MediaStatus.BLOCKLISTED
    );
  });
});
