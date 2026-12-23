import { sliderTitles } from '@app/components/Discover/constants';
import defineMessages from '@app/utils/defineMessages';
import { DiscoverSliderType } from '@server/constants/discover';

const messages = defineMessages('components.Music.musicRows', {
  yourRequests: 'Your Music Requests',
  moreFromYourArtists: 'More from Your Artists',
  artistsLikeYours: 'Artists Like Yours',
});

/*
 * Music Discover rows: server list key and title. /discover/music shows all
 * of them, and each in full.
 */

export const MUSIC_ROWS = [
  {
    type: DiscoverSliderType.MUSIC_RECENTLY_ADDED,
    show: 'recently-added',
    title: sliderTitles.musicRecentlyAdded,
  },
  {
    type: DiscoverSliderType.MUSIC_NEW_RELEASES,
    show: 'new-releases',
    title: sliderTitles.musicNewReleases,
  },
  {
    type: DiscoverSliderType.MUSIC_TOP_SONGS,
    show: 'top-songs',
    title: sliderTitles.musicTopSongs,
  },
  {
    type: DiscoverSliderType.MUSIC_TRENDING,
    show: 'trending',
    title: sliderTitles.musicTrending,
  },
  {
    type: DiscoverSliderType.MUSIC_POPULAR_ALBUMS,
    show: 'popular-albums',
    title: sliderTitles.musicTopAlbums,
  },
  {
    type: DiscoverSliderType.MUSIC_POPULAR_ARTISTS,
    show: 'popular-artists',
    title: sliderTitles.musicTopArtists,
  },
] as const;

export type MusicRow = (typeof MUSIC_ROWS)[number];

/**
 * Personal rows from the person's requests, above the rest; empty (hidden)
 * until they request something.
 */
export const PERSONAL_MUSIC_ROWS = [
  { show: 'your-requests', title: messages.yourRequests },
  { show: 'more-from-your-artists', title: messages.moreFromYourArtists },
  { show: 'artists-like-yours', title: messages.artistsLikeYours },
] as const;

/** The Music page's rows: a person's own first, then shared ones. */
export const PAGE_MUSIC_ROWS = [...PERSONAL_MUSIC_ROWS, ...MUSIC_ROWS];

type AnyMusicRow = MusicRow | (typeof PERSONAL_MUSIC_ROWS)[number];

export const musicRowFor = (type?: DiscoverSliderType): MusicRow | undefined =>
  MUSIC_ROWS.find((row) => row.type === type);

export const musicRowUrl = (row: AnyMusicRow): string =>
  `/api/v1/discover/music/${row.show}`;

export const musicRowLink = (row: AnyMusicRow): string =>
  `/discover/music?show=${row.show}`;
