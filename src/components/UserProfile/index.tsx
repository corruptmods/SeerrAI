import ImageFader from '@app/components/Common/ImageFader';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import PageTitle from '@app/components/Common/PageTitle';
import ProgressCircle from '@app/components/Common/ProgressCircle';
import RequestCard from '@app/components/RequestCard';
import Slider from '@app/components/Slider';
import TmdbTitleCard from '@app/components/TitleCard/TmdbTitleCard';
import ProfileHeader from '@app/components/UserProfile/ProfileHeader';
import { sentCard } from '@app/hooks/useCardTitle';
import useFeature from '@app/hooks/useFeature';
import useSettings from '@app/hooks/useSettings';
import { Permission, useUser } from '@app/hooks/useUser';
import ErrorPage from '@app/pages/_error';
import defineMessages from '@app/utils/defineMessages';
import { connectedAccountServers } from '@app/utils/mediaServerAccounts';
import { ArrowRightCircleIcon } from '@heroicons/react/24/outline';
import type { VideoMediaType } from '@server/constants/media';
import type { WatchlistResponse } from '@server/interfaces/api/discoverInterfaces';
import type { CardTitle } from '@server/interfaces/api/titlesInterfaces';
import type {
  QuotaResponse,
  QuotaStatus,
  UserRequestsResponse,
  UserWatchDataResponse,
} from '@server/interfaces/api/userInterfaces';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useCallback, useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.UserProfile', {
  recentrequests: 'Recent Requests',
  limit: '{remaining} of {limit}',
  requestsperdays: '{limit} remaining',
  unlimited: 'Unlimited',
  totalrequests: 'Total Requests',
  pastdays: '{type} (past {days} days)',
  movierequests: 'Movie Requests',
  seriesrequest: 'Series Requests',
  musicrequests: 'Album Requests',
  recentlywatched: 'Recently Watched',
  plexwatchlist: 'Plex Watchlist',
  localWatchlist: "{username}'s Watchlist",
  emptywatchlist:
    'Titles on your <PlexWatchlistSupportLink>Plex Watchlist</PlexWatchlistSupportLink> show here.',
});

/** A request limit: how much of it is left, or that there is none. */
const QuotaTile = ({ quota, label }: { quota: QuotaStatus; label: string }) => {
  const intl = useIntl();
  return (
    <div
      className={`overflow-hidden rounded-lg bg-gray-800/50 px-4 py-5 shadow-sm ring-1 light:bg-surface/90 ${
        quota.restricted
          ? 'bg-linear-to-t/srgb from-red-900 to-transparent ring-red-500'
          : 'ring-gray-700'
      } sm:p-6`}
    >
      <dt
        className={`text-sm font-bold wrap-break-word ${
          quota.restricted ? 'text-red-500' : 'text-gray-300'
        }`}
      >
        {quota.limit
          ? intl.formatMessage(messages.pastdays, {
              type: label,
              days: quota.days,
            })
          : label}
      </dt>
      <dd
        className={`mt-1 flex items-center text-sm ${
          quota.restricted ? 'text-danger-text' : 'text-strong'
        }`}
      >
        {quota.limit ? (
          <>
            <ProgressCircle
              progress={Math.round(
                ((quota.remaining ?? 0) / (quota.limit ?? 1)) * 100
              )}
              useHeatLevel
              className="mr-2 h-8 w-8"
            />
            <div>
              {intl.formatMessage(messages.requestsperdays, {
                limit: (
                  <span className="text-3xl font-semibold">
                    {intl.formatMessage(messages.limit, {
                      remaining: quota.remaining,
                      limit: quota.limit,
                    })}
                  </span>
                ),
              })}
            </div>
          </>
        ) : (
          <span className="text-3xl font-semibold">
            {intl.formatMessage(messages.unlimited)}
          </span>
        )}
      </dd>
    </div>
  );
};

const UserProfile = () => {
  const intl = useIntl();
  const router = useRouter();
  const settings = useSettings();
  // Music adds an album quota.
  const showMusic = useFeature('music');
  const { user, error } = useUser({
    id: Number(router.query.userId),
  });
  const { user: currentUser, hasPermission: currentHasPermission } = useUser();
  const [availableTitles, setAvailableTitles] = useState<
    Record<number, CardTitle>
  >({});

  const { data: requests, error: requestError } = useSWR<UserRequestsResponse>(
    user &&
      (user.id === currentUser?.id ||
        currentHasPermission(
          [Permission.MANAGE_REQUESTS, Permission.REQUEST_VIEW],
          { type: 'or' }
        ))
      ? `/api/v1/user/${user?.id}/requests?take=10&skip=0&titles=true`
      : null
  );
  const seesQuota =
    !!user &&
    (user.id === currentUser?.id ||
      currentHasPermission(
        [Permission.MANAGE_USERS, Permission.MANAGE_REQUESTS],
        { type: 'and' }
      ));
  const { data: quota, error: quotaError } = useSWR<QuotaResponse>(
    seesQuota ? `/api/v1/user/${user.id}/quota` : null
  );
  // Watch history (Tautulli) and Plex watchlist need a linked account on a
  // connected Plex.
  const hasPlex =
    !!user &&
    connectedAccountServers(
      user,
      settings.currentSettings.mediaServers
    ).includes('plex');
  const { data: watchData, error: watchDataError } =
    useSWR<UserWatchDataResponse>(
      hasPlex &&
        user &&
        (user.id === currentUser?.id || currentHasPermission(Permission.ADMIN))
        ? `/api/v1/user/${user.id}/watch_data`
        : null
    );

  const { data: watchlistItems, error: watchlistError } =
    useSWR<WatchlistResponse>(
      user &&
        (user.id === currentUser?.id ||
          currentHasPermission(
            [Permission.MANAGE_REQUESTS, Permission.WATCHLIST_VIEW],
            { type: 'or' }
          ))
        ? `/api/v1/user/${user.id}/watchlist?titles=true`
        : null,
      {
        revalidateOnMount: true,
      }
    );

  const updateAvailableTitles = useCallback(
    (requestId: number, mediaTitle: CardTitle) => {
      setAvailableTitles((titles) => ({
        ...titles,
        [requestId]: mediaTitle,
      }));
    },
    []
  );

  useEffect(() => {
    setAvailableTitles({});
  }, [user?.id]);

  if (!user && !error) {
    return <LoadingSpinner />;
  }

  if (!user) {
    return <ErrorPage statusCode={404} />;
  }

  const watchlistSliderTitle = intl.formatMessage(
    hasPlex ? messages.plexwatchlist : messages.localWatchlist,
    { username: user.displayName }
  );

  return (
    <>
      <PageTitle title={user.displayName} />
      {Object.keys(availableTitles).length > 0 && (
        <div className="absolute -top-16 right-0 left-0 z-0 h-96">
          <ImageFader
            key={user.id}
            isDarker
            backgroundImages={Object.values(availableTitles)
              .filter((media) => media.backdropPath)
              .map(
                (media) =>
                  `https://image.tmdb.org/t/p/w1920_and_h800_multi_faces/${media.backdropPath}`
              )
              .slice(0, 6)}
          />
        </div>
      )}
      <ProfileHeader user={user} />
      {/* Their place while they load, so the rows below don't move. */}
      {!quota && !quotaError && seesQuota && (
        <div
          className={`mt-5 grid grid-cols-1 gap-5 ${
            showMusic ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
          }`}
          aria-busy="true"
        >
          {Array.from({ length: showMusic ? 4 : 3 }, (_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-lg bg-surface" />
          ))}
        </div>
      )}
      {quota && seesQuota && (
        <div className="relative z-40">
          <dl
            className={`mt-5 grid grid-cols-1 gap-5 ${
              showMusic ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
            }`}
          >
            <div className="overflow-hidden rounded-lg bg-gray-800/50 px-4 py-5 shadow-sm ring-1 ring-gray-700 sm:p-6 light:bg-surface/90">
              <dt className="text-sm font-bold wrap-break-word text-gray-300">
                {intl.formatMessage(messages.totalrequests)}
              </dt>
              <dd className="mt-1 text-3xl font-semibold text-strong">
                <Link
                  href={
                    currentHasPermission(
                      [Permission.MANAGE_REQUESTS, Permission.REQUEST_VIEW],
                      { type: 'or' }
                    )
                      ? `/users/${user?.id}/requests?filter=all`
                      : '/requests'
                  }
                >
                  {intl.formatNumber(user.requestCount)}
                </Link>
              </dd>
            </div>
            <QuotaTile
              quota={quota.movie}
              label={intl.formatMessage(messages.movierequests)}
            />
            <QuotaTile
              quota={quota.tv}
              label={intl.formatMessage(messages.seriesrequest)}
            />
            {showMusic && (
              <QuotaTile
                quota={quota.music}
                label={intl.formatMessage(messages.musicrequests)}
              />
            )}
          </dl>
        </div>
      )}
      {(user.id === currentUser?.id ||
        currentHasPermission(
          [Permission.MANAGE_REQUESTS, Permission.REQUEST_VIEW],
          { type: 'or' }
        )) &&
        (!requests || !!requests.results.length) &&
        !requestError && (
          <>
            <div className="slider-header">
              <Link
                href={
                  currentHasPermission(
                    [Permission.MANAGE_REQUESTS, Permission.REQUEST_VIEW],
                    { type: 'or' }
                  )
                    ? `/users/${user?.id}/requests?filter=all`
                    : '/requests'
                }
                className="slider-title"
              >
                <span>{intl.formatMessage(messages.recentrequests)}</span>
                <ArrowRightCircleIcon />
              </Link>
            </div>
            <Slider
              sliderKey="requests"
              isLoading={!requests}
              items={(requests?.results ?? []).map((request) => (
                <RequestCard
                  key={`request-slider-item-${request.id}`}
                  request={request}
                  sent={sentCard(requests?.titles, request.media)}
                  onTitleData={updateAvailableTitles}
                />
              ))}
              placeholder={<RequestCard.Placeholder />}
            />
          </>
        )}
      {(user.id === currentUser?.id ||
        currentHasPermission(
          [Permission.MANAGE_REQUESTS, Permission.WATCHLIST_VIEW],
          { type: 'or' }
        )) &&
        (!watchlistItems ||
          !!watchlistItems.results.length ||
          (user.id === currentUser?.id &&
            (user.settings?.watchlistSyncMovies ||
              user.settings?.watchlistSyncTv))) &&
        !watchlistError && (
          <>
            <div className="slider-header">
              <Link
                href={
                  user.id === currentUser?.id
                    ? '/profile/watchlist'
                    : `/users/${user.id}/watchlist`
                }
                className="slider-title"
              >
                <span>{watchlistSliderTitle}</span>
                <ArrowRightCircleIcon />
              </Link>
            </div>
            <Slider
              sliderKey="watchlist"
              isLoading={!watchlistItems}
              isEmpty={!!watchlistItems && watchlistItems.results.length === 0}
              emptyMessage={intl.formatMessage(messages.emptywatchlist, {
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
              })}
              items={watchlistItems?.results.map((item) => (
                <TmdbTitleCard
                  id={item.tmdbId}
                  key={`watchlist-slider-item-${item.ratingKey}`}
                  sent={item.card ?? undefined}
                  tmdbId={item.tmdbId}
                  type={item.mediaType}
                />
              ))}
            />
          </>
        )}
      {hasPlex &&
        (user.id === currentUser?.id ||
          currentHasPermission(Permission.ADMIN)) &&
        (!watchData || !!watchData.recentlyWatched?.length) &&
        !watchDataError && (
          <>
            <div className="slider-header">
              <div className="slider-title">
                <span>{intl.formatMessage(messages.recentlywatched)}</span>
              </div>
            </div>
            <Slider
              sliderKey="media"
              isLoading={!watchData}
              items={watchData?.recentlyWatched?.map((item) => (
                <TmdbTitleCard
                  key={`media-slider-item-${item.id}`}
                  id={item.id}
                  tmdbId={item.tmdbId}
                  tvdbId={item.tvdbId}
                  // Watch history is video only.
                  type={item.mediaType as VideoMediaType}
                />
              ))}
            />
          </>
        )}
    </>
  );
};

export default UserProfile;
