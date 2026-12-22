import { WATCHLIST_URL } from '@app/components/Discover/homeRows';
import Slider from '@app/components/Slider';
import TmdbTitleCard from '@app/components/TitleCard/TmdbTitleCard';
import useTitleBatch from '@app/hooks/useTitleBatch';
import { useUser } from '@app/hooks/useUser';
import defineMessages from '@app/utils/defineMessages';
import { hasAccountOn } from '@app/utils/mediaServerAccounts';
import { ArrowRightCircleIcon } from '@heroicons/react/24/outline';
import type { WatchlistItem } from '@server/interfaces/api/discoverInterfaces';
import Link from 'next/link';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Discover.PlexWatchlistSlider', {
  plexwatchlist: 'Your Watchlist',
  emptywatchlist:
    'Titles on your <PlexWatchlistSupportLink>Plex Watchlist</PlexWatchlistSupportLink> show here.',
  emptywatchlistSeerr: 'Titles you add to your watchlist will appear here.',
});

const PlexWatchlistSlider = () => {
  const intl = useIntl();
  const { user } = useUser();

  const { data: watchlistItems, error: watchlistError } = useSWR<{
    page: number;
    totalPages: number;
    totalResults: number;
    results: WatchlistItem[];
  }>(WATCHLIST_URL, {
    revalidateOnMount: true,
  });
  // One request for the row's titles, so the cards open with their posters.
  const titlesReady = useTitleBatch(watchlistItems?.results);

  if (
    (watchlistItems &&
      watchlistItems.results.length === 0 &&
      !user?.settings?.watchlistSyncMovies &&
      !user?.settings?.watchlistSyncTv) ||
    watchlistError
  ) {
    return null;
  }

  return (
    <>
      <div className="slider-header">
        <Link href="/discover/watchlist" className="slider-title">
          <span>{intl.formatMessage(messages.plexwatchlist)}</span>
          <ArrowRightCircleIcon />
        </Link>
      </div>
      <Slider
        sliderKey="watchlist"
        isLoading={!watchlistItems || !titlesReady}
        isEmpty={!!watchlistItems && watchlistItems.results.length === 0}
        emptyMessage={
          // Plex users see their Plex watchlist; others the local one.
          hasAccountOn(user, 'plex')
            ? intl.formatMessage(messages.emptywatchlist, {
                PlexWatchlistSupportLink: (msg: React.ReactNode) => (
                  <a
                    href="https://support.plex.tv/articles/universal-watchlist/"
                    className="text-strong transition duration-300 hover:underline"
                    target="_blank"
                    rel="noreferrer"
                  >
                    {msg}
                  </a>
                ),
              })
            : intl.formatMessage(messages.emptywatchlistSeerr)
        }
        items={(titlesReady ? (watchlistItems?.results ?? []) : []).map(
          (item) => (
            <TmdbTitleCard
              id={item.tmdbId}
              key={`watchlist-slider-item-${item.ratingKey}`}
              tmdbId={item.tmdbId}
              type={item.mediaType}
              isAddedToWatchlist={true}
            />
          )
        )}
      />
    </>
  );
};

export default PlexWatchlistSlider;
