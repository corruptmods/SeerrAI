import { RECENTLY_ADDED_URL } from '@app/components/Discover/homeRows';
import Slider from '@app/components/Slider';
import TmdbTitleCard from '@app/components/TitleCard/TmdbTitleCard';
import useTitleBatch from '@app/hooks/useTitleBatch';
import { Permission, useUser } from '@app/hooks/useUser';
import defineMessages from '@app/utils/defineMessages';
import type { VideoMediaType } from '@server/constants/media';
import type { MediaResultsResponse } from '@server/interfaces/api/mediaInterfaces';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Discover.RecentlyAddedSlider', {
  recentlyAdded: 'Recently Added',
});

const RecentlyAddedSlider = () => {
  const intl = useIntl();
  const { hasPermission } = useUser();
  const { data: media, error: mediaError } = useSWR<MediaResultsResponse>(
    RECENTLY_ADDED_URL,
    { revalidateOnMount: true }
  );
  // One request for the row's titles, so the cards open with their posters.
  const titlesReady = useTitleBatch(media?.results);

  if (
    (media && !media.results.length && !mediaError) ||
    !hasPermission([Permission.MANAGE_REQUESTS, Permission.RECENT_VIEW], {
      type: 'or',
    })
  ) {
    return null;
  }

  return (
    <>
      <div className="slider-header">
        <div className="slider-title">
          <span>{intl.formatMessage(messages.recentlyAdded)}</span>
        </div>
      </div>
      <Slider
        sliderKey="media"
        isLoading={!media || !titlesReady}
        // Cards mount once their titles are in, so they don't each read them.
        items={(titlesReady ? (media?.results ?? []) : []).map((item) => (
          <TmdbTitleCard
            key={`media-slider-item-${item.id}`}
            id={item.id}
            tmdbId={item.tmdbId}
            tvdbId={item.tvdbId}
            // /media returns music only when asked, so this is video only.
            type={item.mediaType as VideoMediaType}
          />
        ))}
      />
    </>
  );
};

export default RecentlyAddedSlider;
