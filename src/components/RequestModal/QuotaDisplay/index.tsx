import Alert from '@app/components/Common/Alert';
import ProgressCircle from '@app/components/Common/ProgressCircle';
import defineMessages from '@app/utils/defineMessages';
import { ChevronDownIcon, ChevronUpIcon } from '@heroicons/react/24/solid';
import type { QuotaStatus } from '@server/interfaces/api/userInterfaces';
import Link from 'next/link';
import { useState } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.RequestModal.QuotaDisplay', {
  requestsremaining:
    '{remaining, plural, =0 {No} other {<strong>#</strong>}} {type} {remaining, plural, one {request} other {requests}} remaining',
  movielimit: '{limit, plural, one {movie} other {movies}}',
  seasonlimit: '{limit, plural, one {season} other {seasons}}',
  albumlimit: '{limit, plural, one {album} other {albums}}',
  allowedRequests:
    'You are allowed to request <strong>{limit}</strong> {type}{days, plural, =0 {} one { every day} other { every <strong>{days}</strong> days}}.',
  allowedRequestsUser:
    'This user is allowed to request <strong>{limit}</strong> {type}{days, plural, =0 {} one { every day} other { every <strong>{days}</strong> days}}.',
  quotaLink:
    'See your request limits on your <ProfileLink>profile page</ProfileLink>.',
  quotaLinkUser:
    'See this user’s request limits on their <ProfileLink>profile page</ProfileLink>.',
  movie: 'movie',
  season: 'season',
  album: 'album',
  notenoughseasonrequests: 'Not enough season requests remaining',
  notenoughalbumrequests: 'Not enough album requests remaining',
  requiredquota:
    'You need at least <strong>{seasons}</strong> {seasons, plural, one {season request} other {season requests}} left to request this series.',
  requiredquotaUser:
    'This user needs at least <strong>{seasons}</strong> {seasons, plural, one {season request} other {season requests}} left to request this series.',
  requiredquotaAlbums:
    'You need at least <strong>{albums}</strong> {albums, plural, one {album request} other {album requests}} left for this request.',
  requiredquotaAlbumsUser:
    'This user needs at least <strong>{albums}</strong> {albums, plural, one {album request} other {album requests}} left for this request.',
  overQuota:
    'This is over the request limit, so it waits for an admin to approve it.',
});

/** A request past the limit, which waits for an admin (Settings → Users). */
export const OverQuotaAlert = () => {
  const intl = useIntl();
  return (
    <div className="mt-6">
      <Alert title={intl.formatMessage(messages.overQuota)} type="warning" />
    </div>
  );
};

interface QuotaDisplayProps {
  quota?: QuotaStatus;
  /** Music counts albums, as series count seasons. */
  mediaType: 'movie' | 'tv' | 'music';
  userOverride?: number | null;
  remaining?: number;
  overLimit?: number;
}

const QuotaDisplay = ({
  quota,
  mediaType,
  userOverride,
  remaining,
  overLimit,
}: QuotaDisplayProps) => {
  const intl = useIntl();
  const [showDetails, setShowDetails] = useState(false);
  return (
    <div
      className="my-4 flex flex-col rounded-md border border-gray-700 p-4 backdrop-blur-sm"
      onClick={() => setShowDetails((s) => !s)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          setShowDetails((s) => !s);
        }
      }}
      role="button"
      tabIndex={0}
    >
      <div className="flex items-center">
        <ProgressCircle
          className="h-8 w-8"
          progress={Math.round(
            ((remaining ?? quota?.remaining ?? 0) / (quota?.limit ?? 1)) * 100
          )}
          useHeatLevel
        />
        <div
          className={`flex items-end ${
            (remaining ?? quota?.remaining ?? 0) <= 0 || quota?.restricted
              ? 'text-red-500'
              : ''
          }`}
        >
          <div className="ml-2 text-lg">
            {overLimit !== undefined
              ? intl.formatMessage(
                  mediaType === 'music'
                    ? messages.notenoughalbumrequests
                    : messages.notenoughseasonrequests
                )
              : intl.formatMessage(messages.requestsremaining, {
                  remaining: remaining ?? quota?.remaining ?? 0,
                  type: intl.formatMessage(
                    mediaType === 'movie'
                      ? messages.movie
                      : mediaType === 'music'
                        ? messages.album
                        : messages.season
                  ),
                  strong: (msg: React.ReactNode) => <strong>{msg}</strong>,
                })}
          </div>
        </div>
        <div className="flex flex-1 justify-end">
          {showDetails ? (
            <ChevronUpIcon className="h-6 w-6" />
          ) : (
            <ChevronDownIcon className="h-6 w-6" />
          )}
        </div>
      </div>
      {showDetails && (
        <div className="mt-4">
          {overLimit !== undefined && (
            <div className="mb-2">
              {mediaType === 'music'
                ? intl.formatMessage(
                    userOverride
                      ? messages.requiredquotaAlbumsUser
                      : messages.requiredquotaAlbums,
                    {
                      albums: overLimit,
                      strong: (msg: React.ReactNode) => <strong>{msg}</strong>,
                    }
                  )
                : intl.formatMessage(
                    userOverride
                      ? messages.requiredquotaUser
                      : messages.requiredquota,
                    {
                      seasons: overLimit,
                      strong: (msg: React.ReactNode) => <strong>{msg}</strong>,
                    }
                  )}
            </div>
          )}
          <div>
            {intl.formatMessage(
              userOverride
                ? messages.allowedRequestsUser
                : messages.allowedRequests,
              {
                limit: quota?.limit,
                days: quota?.days,
                type: intl.formatMessage(
                  mediaType === 'movie'
                    ? messages.movielimit
                    : mediaType === 'music'
                      ? messages.albumlimit
                      : messages.seasonlimit,
                  { limit: quota?.limit }
                ),
                strong: (msg: React.ReactNode) => <strong>{msg}</strong>,
              }
            )}
          </div>
          <div className="mt-2">
            {intl.formatMessage(
              userOverride ? messages.quotaLinkUser : messages.quotaLink,
              {
                ProfileLink: (msg: React.ReactNode) => (
                  <Link
                    href={userOverride ? `/users/${userOverride}` : '/profile'}
                    className="text-strong transition duration-300 hover:underline"
                  >
                    {msg}
                  </Link>
                ),
              }
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default QuotaDisplay;
