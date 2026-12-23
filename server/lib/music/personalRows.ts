import { albumCoverUrl } from '@server/api/coverartarchive';
import ListenBrainzAPI, {
  LISTENBRAINZ_LABS_URL,
} from '@server/api/listenbrainz';
import { isMbid, musicBrainz } from '@server/api/musicbrainz';
import {
  MediaRequestStatus,
  MediaType,
  VARIOUS_ARTISTS_MBID,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import { MediaRequest } from '@server/entity/MediaRequest';
import { albumStatuses, artistStatuses } from '@server/lib/music/library';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import type { MusicAlbumResult, MusicArtistResult } from '@server/models/Music';
import { Not } from 'typeorm';

/*
 * Personal Music page rows built from the user's own requests only, so no
 * one sees another's taste. Empty for users with no music requests.
 */

/** Requests read per user, newest first. */
const REQUESTS_READ = 200;
/** Artists whose other albums are shown, most recent first. */
const ARTISTS_FOR_MORE = 10;
/** Artists sent to ListenBrainz, one call each. */
const ARTISTS_FOR_LIKE = 5;
/** Max items per row. */
const ROW_MOST = 60;

interface Asked {
  /** Requested release groups, including requested songs' albums. */
  albums: MusicAlbumResult[];
  /** Requested artists, newest first. */
  artists: { id: string; name: string }[];
}

/** Reads under way: a person's three rows ask at the same time. */
const reading = new Map<number, Promise<Asked>>();

/** A user's non-declined music requests, newest first. */
const askedBy = (userId: number): Promise<Asked> => {
  let asked = reading.get(userId);
  if (!asked) {
    asked = readAsked(userId).finally(() => reading.delete(userId));
    reading.set(userId, asked);
  }
  return asked;
};

const readAsked = async (userId: number): Promise<Asked> => {
  const requests = await getRepository(MediaRequest).find({
    select: {
      id: true,
      createdAt: true,
      media: { id: true, foreignId: true, foreignTitle: true },
      albums: { id: true, albumMbid: true, title: true, status: true },
      songs: { id: true, albumMbid: true, albumTitle: true, status: true },
    },
    where: {
      type: MediaType.MUSIC,
      requestedBy: { id: userId },
      status: Not(MediaRequestStatus.DECLINED),
    },
    // Not the season requests and people every request comes with.
    loadEagerRelations: false,
    relations: { media: true, albums: true, songs: true },
    order: { createdAt: 'DESC', id: 'DESC' },
    take: REQUESTS_READ,
  });
  const albums = new Map<string, MusicAlbumResult>();
  const artists = new Map<string, string>();
  for (const request of requests) {
    const artistId = request.media?.foreignId ?? undefined;
    const artistName = request.media?.foreignTitle ?? undefined;
    if (artistId && isMbid(artistId) && artistId !== VARIOUS_ARTISTS_MBID) {
      if (!artists.has(artistId)) artists.set(artistId, artistName ?? '');
    }
    const add = (id: string | null | undefined, title: string | null) => {
      if (!id || !isMbid(id) || albums.has(id)) return;
      albums.set(id, {
        mediaType: 'album',
        id,
        title: title ?? '',
        secondaryTypes: [],
        artistId,
        artistName,
        coverUrl: albumCoverUrl(id),
      });
    };
    for (const album of request.albums ?? []) {
      if (album.status !== MediaRequestStatus.DECLINED) {
        add(album.albumMbid, album.title);
      }
    }
    for (const song of request.songs ?? []) {
      if (song.status !== MediaRequestStatus.DECLINED) {
        add(song.albumMbid, song.albumTitle);
      }
    }
  }
  return {
    albums: [...albums.values()],
    artists: [...artists].map(([id, name]) => ({ id, name })),
  };
};

/** Albums the user requested, including their songs' albums. */
export const yourMusicRequests = async (
  userId: number
): Promise<MusicAlbumResult[]> => {
  const { albums } = await askedBy(userId);
  const statuses = await albumStatuses(albums.map((album) => album.id));
  return albums
    .slice(0, ROW_MOST)
    .map((album) => ({ ...album, status: statuses.get(album.id) }));
};

/**
 * Other studio albums and EPs by the user's artists, newest first. Uses
 * cached MusicBrainz lists; uncached artists are fetched in the background
 * and appear next time, so the page never waits on MusicBrainz.
 */
export const moreFromYourArtists = async (
  userId: number
): Promise<MusicAlbumResult[]> => {
  const { albums, artists } = await askedBy(userId);
  const asked = new Set(albums.map((album) => album.id));
  const mb = musicBrainz();
  const found: MusicAlbumResult[] = [];
  const seen = new Set<string>();
  const from = artists.slice(0, ARTISTS_FOR_MORE);
  const kept = await mb.keptReleaseGroupsOf(from.map((artist) => artist.id));
  for (const artist of from) {
    const groups = kept.get(artist.id);
    if (!groups?.length) {
      mb.getArtistReleaseGroups(artist.id, {}, 'background').catch((e) =>
        logger.debug('Could not list an artist’s albums for their row', {
          label: 'Music',
          artist: artist.id,
          errorMessage: e instanceof Error ? e.message : String(e),
        })
      );
      continue;
    }
    for (const group of groups) {
      if (
        asked.has(group.id) ||
        seen.has(group.id) ||
        !['Album', 'EP'].includes(group['primary-type'] ?? '') ||
        (group['secondary-types'] ?? []).length > 0 ||
        !group['first-release-date']
      ) {
        continue;
      }
      seen.add(group.id);
      found.push({
        mediaType: 'album',
        id: group.id,
        title: group.title,
        primaryType: group['primary-type'] ?? undefined,
        secondaryTypes: [],
        releaseDate: group['first-release-date'],
        artistId: artist.id,
        artistName: artist.name || undefined,
        coverUrl: albumCoverUrl(group.id),
      });
    }
  }
  found.sort((a, b) =>
    (b.releaseDate ?? '').localeCompare(a.releaseDate ?? '')
  );
  const shown = found.slice(0, ROW_MOST);
  const statuses = await albumStatuses(shown.map((album) => album.id));
  return shown.map((album) => ({ ...album, status: statuses.get(album.id) }));
};

/**
 * Similar artists from ListenBrainz (toggle in Settings → Music), excluding
 * ones already requested. Scores are normalised per artist so one long list
 * doesn't crowd out the rest.
 */
export const artistsLikeYours = async (
  userId: number
): Promise<MusicArtistResult[]> => {
  if (!getSettings().music.listenBrainz) return [];
  const { artists } = await askedBy(userId);
  if (!artists.length) return [];
  const theirs = new Set(artists.map((artist) => artist.id));
  const lb = new ListenBrainzAPI(LISTENBRAINZ_LABS_URL);
  const lists = await Promise.allSettled(
    artists
      .slice(0, ARTISTS_FOR_LIKE)
      .map((artist) => lb.getSimilarArtists(artist.id))
  );
  const like = new Map<string, { artist: MusicArtistResult; weight: number }>();
  for (const list of lists) {
    if (list.status !== 'fulfilled' || !Array.isArray(list.value)) continue;
    const top = Math.max(1, ...list.value.map((a) => a.score ?? 0));
    for (const similar of list.value) {
      if (!isMbid(similar.artist_mbid) || theirs.has(similar.artist_mbid)) {
        continue;
      }
      const weight = (similar.score ?? 0) / top;
      const known = like.get(similar.artist_mbid);
      if (known) {
        known.weight += weight;
      } else {
        like.set(similar.artist_mbid, {
          weight,
          artist: {
            mediaType: 'artist',
            id: similar.artist_mbid,
            name: similar.name,
            disambiguation: similar.comment || undefined,
            type: similar.type ?? undefined,
          },
        });
      }
    }
  }
  const shown = [...like.values()]
    .sort((a, b) => b.weight - a.weight)
    .slice(0, ROW_MOST)
    .map((entry) => entry.artist);
  const statuses = await artistStatuses(shown.map((artist) => artist.id));
  return shown.map((artist) => ({
    ...artist,
    status: statuses.get(artist.id),
  }));
};
