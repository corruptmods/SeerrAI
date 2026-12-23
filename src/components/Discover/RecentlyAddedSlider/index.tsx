import Slider from '@app/components/Slider';
import TmdbTitleCard from '@app/components/TitleCard/TmdbTitleCard';
import { sentCard } from '@app/hooks/useCardTitle';
import useEmptyRow from '@app/hooks/useEmptyRow';
import { Permission, useUser } from '@app/hooks/useUser';
import defineMessages from '@app/utils/defineMessages';
import { RECENTLY_ADDED_URL } from '@app/utils/homeRows';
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

  const allowed = hasPermission(
    [Permission.MANAGE_REQUESTS, Permission.RECENT_VIEW],
    { type: 'or' }
  );
  const { hidden, slot } = useEmptyRow(
    'media',
    !allowed || (media && !media.results.length && !mediaError)
  );
  if (hidden) {
    return <div ref={slot} />;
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
        isLoading={!media}
        // Their titles came with them, so the cards open with their posters.
        items={(media?.results ?? []).map((item) => (
          <TmdbTitleCard
            key={`media-slider-item-${item.id}`}
            id={item.id}
            tmdbId={item.tmdbId}
            tvdbId={item.tvdbId}
            // /media returns music only when asked, so this is video only.
            type={item.mediaType as VideoMediaType}
            sent={sentCard(media?.titles, item)}
          />
        ))}
      />
    </>
  );
};

export default RecentlyAddedSlider;
