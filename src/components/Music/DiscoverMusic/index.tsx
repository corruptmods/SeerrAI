import Header from '@app/components/Common/Header';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import PageSearch from '@app/components/Common/PageSearch';
import PageTitle from '@app/components/Common/PageTitle';
import ArtistCard from '@app/components/Music/ArtistCard';
import type { MusicPageHint } from '@app/components/Music/DiscoverMusic/emptyPage';
import { emptyMusicPage } from '@app/components/Music/DiscoverMusic/emptyPage';
import MusicCard from '@app/components/Music/MusicCard';
import MusicSearchResults from '@app/components/Music/MusicSearchResults';
import MusicSlider from '@app/components/Music/MusicSlider';
import SongCard from '@app/components/Music/SongCard';
import {
  MUSIC_ROWS,
  PERSONAL_MUSIC_ROWS,
  musicRowLink,
  musicRowUrl,
} from '@app/components/Music/musicRows';
import useFeature from '@app/hooks/useFeature';
import usePageReturn from '@app/hooks/usePageReturn';
import { Permission, useUser } from '@app/hooks/useUser';
import useVerticalScroll from '@app/hooks/useVerticalScroll';
import ErrorPage from '@app/pages/_error';
import defineMessages from '@app/utils/defineMessages';
import { MusicalNoteIcon } from '@heroicons/react/24/outline';
import type {
  MusicAlbumResult,
  MusicArtistResult,
  MusicPage,
  MusicSongResult,
} from '@server/models/Music';
import Link from 'next/link';
import { useRouter } from 'next/router';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';
import useSWRInfinite from 'swr/infinite';

const messages = defineMessages('components.Music.DiscoverMusic', {
  music: 'Music',
  nothingYet: 'Nothing here yet.',
  search: 'Search music for an artist or album',
  searchPlaceholder: 'Artist or album',
  clearSearch: 'Clear search',
  emptySearch: 'Search above for any artist or album.',
  emptyListenBrainz:
    'Turn on New and Popular Music in <link>Settings → Music</link>.',
  emptyAlbumsHere: 'Music shows here once albums are on your server.',
});

const SEARCH_KEY = 'music-search';
const readSearch = (): string => {
  try {
    return sessionStorage.getItem(SEARCH_KEY) ?? '';
  } catch {
    return '';
  }
};

/**
 * The Music page's artist and album search, shown in place of the rows while
 * non-empty. Kept for the session, like the Movies and Series filter.
 */
const useMusicSearch = (): [string, (value: string) => void] => {
  const [search, setSearch] = useState('');
  useEffect(() => {
    setSearch(readSearch());
  }, []);
  const update = useCallback((value: string) => {
    setSearch(value);
    try {
      if (value.trim()) {
        sessionStorage.setItem(SEARCH_KEY, value);
      } else {
        sessionStorage.removeItem(SEARCH_KEY);
      }
    } catch {
      // Storage unavailable: the search just isn't kept.
    }
  }, []);
  return [search, update];
};

type Item = MusicAlbumResult | MusicArtistResult | MusicSongResult;

/** One row's full list, paged on scroll. */
const MusicGrid = ({ url }: { url: string }) => {
  const intl = useIntl();
  const { data, error, size, setSize, isValidating, mutate } = useSWRInfinite<
    MusicPage<Item>
  >((index, previous: MusicPage<Item> | null) =>
    previous && index + 1 > previous.totalPages
      ? null
      : `${url}?page=${index + 1}`
  );

  const items = (data ?? []).flatMap((page) => page.results ?? []);
  const reachedEnd = !!data && size >= (data[data.length - 1]?.totalPages ?? 1);
  const loading =
    (!data && !error) || (isValidating && size > (data?.length ?? 0));

  const returnPages = usePageReturn('music', {
    pages: data?.length,
    isReady: (wanted) =>
      !!error || (!!data && (reachedEnd || data.length >= (wanted ?? 1))),
  });
  useEffect(() => {
    if (returnPages && returnPages > 1) {
      setSize(returnPages);
    }
  }, [returnPages, setSize]);

  useVerticalScroll(() => setSize(size + 1), !reachedEnd && !loading);

  if (error) {
    return <ErrorPage statusCode={500} />;
  }

  return (
    <>
      <ul className="cards-vertical">
        {items.map((item) => (
          <li key={`${item.mediaType}-${item.id}`}>
            {item.mediaType === 'artist' ? (
              <ArtistCard artist={item} canExpand />
            ) : item.mediaType === 'song' ? (
              <SongCard song={item} canExpand onRequested={() => mutate()} />
            ) : (
              <MusicCard album={item} canExpand />
            )}
          </li>
        ))}
        {loading &&
          [...Array(10)].map((_, i) => (
            <li key={`placeholder-${i}`}>
              <MusicCard.Placeholder canExpand />
            </li>
          ))}
      </ul>
      {!loading && !items.length && (
        <div className="mt-16 w-full text-center text-lg text-muted">
          {intl.formatMessage(messages.nothingYet)}
        </div>
      )}
    </>
  );
};

/** Shown when every row is empty: a pointer to search, and admin hints. */
const NothingYet = ({ hints }: { hints: MusicPageHint[] }) => {
  const intl = useIntl();
  const said: Record<MusicPageHint, ReactNode> = {
    listenBrainz: intl.formatMessage(messages.emptyListenBrainz, {
      link: (text: ReactNode) => (
        <Link
          key="link"
          href="/settings/music"
          className="font-medium text-accent-soft hover:underline light:text-accent-text"
        >
          {text}
        </Link>
      ),
    }),
    albumsHere: intl.formatMessage(messages.emptyAlbumsHere),
  };
  return (
    <div className="mx-auto mt-10 max-w-md px-4 text-center">
      <MusicalNoteIcon className="mx-auto h-10 w-10 text-gray-500" />
      <p className="mt-3 text-lg font-semibold text-gray-200">
        {intl.formatMessage(messages.nothingYet)}
      </p>
      <p className="mt-1 text-sm text-muted">
        {intl.formatMessage(messages.emptySearch)}
      </p>
      {hints.length > 0 && (
        <ul className="space-y-2 mt-5 border-t border-subtle pt-5 text-sm text-muted">
          {hints.map((hint) => (
            <li key={hint}>{said[hint]}</li>
          ))}
        </ul>
      )}
    </div>
  );
};

/** Personal rows first, then shared ones. */
const PAGE_ROWS = [...PERSONAL_MUSIC_ROWS, ...MUSIC_ROWS];

/** Every music row, or one in full (/discover/music?show=new-releases). */
const DiscoverMusic = () => {
  const intl = useIntl();
  const router = useRouter();
  const musicOn = useFeature('music');
  const { hasPermission } = useUser();
  const admin = hasPermission(Permission.ADMIN);
  const row = PAGE_ROWS.find((r) => r.show === router.query.show);
  const [search, setSearch] = useMusicSearch();
  const searching = !!search.trim();

  // Each row's count, to tell when all are empty.
  const [rowCounts, setRowCounts] = useState<Record<string, number>>({});
  const rowLoaded = useCallback(
    (show: string, count: number) =>
      setRowCounts((counts) =>
        counts[show] === count ? counts : { ...counts, [show]: count }
      ),
    []
  );
  const rowStates = PAGE_ROWS.map((r) => ({
    loaded: r.show in rowCounts,
    count: rowCounts[r.show] ?? 0,
  }));
  // Fetched only when every row is empty; admin-only.
  const { data: sources } = useSWR<{ listenBrainz: boolean }>(
    admin && emptyMusicPage(rowStates, false, undefined)
      ? '/api/v1/settings/music'
      : null
  );
  const nothing = emptyMusicPage(rowStates, admin, sources?.listenBrainz);

  if (!musicOn) {
    return <ErrorPage statusCode={404} />;
  }
  if (!router.isReady) {
    return <LoadingSpinner />;
  }

  const title = row
    ? intl.formatMessage(row.title)
    : intl.formatMessage(messages.music);

  return (
    <>
      <PageTitle
        title={row ? [title, intl.formatMessage(messages.music)] : title}
      />
      <div className="mt-1 mb-4">
        <Header>{title}</Header>
      </div>
      <div className="mb-5 flex">
        <PageSearch
          name="music-search"
          value={search}
          onChange={setSearch}
          label={intl.formatMessage(messages.search)}
          placeholder={intl.formatMessage(messages.searchPlaceholder)}
          clearLabel={intl.formatMessage(messages.clearSearch)}
        />
      </div>
      {searching ? (
        <MusicSearchResults query={search} />
      ) : row ? (
        <MusicGrid url={musicRowUrl(row)} />
      ) : (
        <>
          {PAGE_ROWS.map((r) => (
            <MusicSlider
              key={r.show}
              sliderKey={`music-page-${r.show}`}
              title={intl.formatMessage(r.title)}
              url={musicRowUrl(r)}
              linkUrl={musicRowLink(r)}
              onLoaded={(count) => rowLoaded(r.show, count)}
            />
          ))}
          {nothing && <NothingYet hints={nothing.hints} />}
        </>
      )}
    </>
  );
};

export default DiscoverMusic;
