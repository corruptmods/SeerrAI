import { sliderTitles } from '@app/components/Discover/constants';
import RequestCard from '@app/components/RequestCard';
import PlaylistRequestCard from '@app/components/RequestCard/PlaylistRequestCard';
import Slider from '@app/components/Slider';
import { sentCard } from '@app/hooks/useCardTitle';
import useEmptyRow from '@app/hooks/useEmptyRow';
import { Permission, useUser } from '@app/hooks/useUser';
import defineMessages from '@app/utils/defineMessages';
import { recentRequestsUrl } from '@app/utils/homeRows';
import {
  ArrowRightCircleIcon,
  ExclamationTriangleIcon,
} from '@heroicons/react/24/outline';
import type { RequestResultsResponse } from '@server/interfaces/api/requestInterfaces';
import Link from 'next/link';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Discover.RecentRequestsSlider', {
  unableToConnect: 'Can’t reach {services}, so some details may be missing.',
});

/**
 * Latest video requests, or music ones with `music`, where a playlist import
 * is one card.
 */
const RecentRequestsSlider = ({ music = false }: { music?: boolean }) => {
  const intl = useIntl();
  const { hasPermission } = useUser();
  const { data: requests, error: requestError } =
    useSWR<RequestResultsResponse>(recentRequestsUrl(music), {
      revalidateOnMount: true,
      // Poll while a playlist has songs pending; request cards poll
      // themselves.
      refreshInterval: (latest) =>
        music &&
        latest?.playlists?.some(
          (group) => group.onTheWay + group.approval + group.waiting > 0
        )
          ? 15_000
          : 0,
    });
  const { hidden, slot } = useEmptyRow(
    music ? 'music-requests' : 'requests',
    requests &&
      requests.results.length === 0 &&
      !requests.playlists?.length &&
      !requestError
  );
  if (hidden) {
    return <div ref={slot} />;
  }

  const hasServiceErrors =
    !music &&
    requests?.serviceErrors &&
    (requests.serviceErrors.radarr.length > 0 ||
      requests.serviceErrors.sonarr.length > 0);

  return (
    <>
      <div className="slider-header">
        <Link href="/requests?filter=all" className="slider-title">
          <span>
            {intl.formatMessage(
              music
                ? sliderTitles.musicRecentRequests
                : sliderTitles.recentrequests
            )}
          </span>
          <ArrowRightCircleIcon />
        </Link>
      </div>

      <Slider
        sliderKey={music ? 'music-requests' : 'requests'}
        isLoading={!requests}
        items={[
          // Their titles came with them, so the cards open with their posters.
          ...(requests?.results ?? []).map((request) => ({
            at: new Date(request.createdAt).getTime(),
            card: (
              <RequestCard
                key={`request-slider-item-${request.id}`}
                request={request}
                sent={sentCard(requests?.titles, request.media)}
              />
            ),
          })),
          ...(requests?.playlists ?? []).map((group) => ({
            at: new Date(group.latestAt).getTime(),
            card: (
              <PlaylistRequestCard
                key={`request-slider-playlist-${group.listId}`}
                group={group}
              />
            ),
          })),
        ]
          .sort((a, b) => b.at - a.at)
          .slice(0, 10)
          .map(({ card }) => card)}
        placeholder={<RequestCard.Placeholder />}
      />
      {/* Under the cards: above them it would sit behind the row's arrows. */}
      {hasServiceErrors &&
        (hasPermission(Permission.MANAGE_REQUESTS) ||
          hasPermission(Permission.REQUEST_ADVANCED)) && (
          <div className="service-error-banner mt-3">
            <ExclamationTriangleIcon className="h-5 w-5 shrink-0" />
            <span>
              {intl.formatMessage(messages.unableToConnect, {
                services: [
                  ...requests.serviceErrors.radarr.map((s) => s.name),
                  ...requests.serviceErrors.sonarr.map((s) => s.name),
                ].join(', '),
              })}
            </span>
          </div>
        )}
    </>
  );
};

export default RecentRequestsSlider;
