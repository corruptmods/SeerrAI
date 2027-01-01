import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import StatusBadgeMini from '@app/components/Common/StatusBadgeMini';
import { SeasonSubtitleCount } from '@app/components/Subtitles/EpisodeSubtitles';
import Season from '@app/components/TvDetails/Season';
import useSettings from '@app/hooks/useSettings';
import { Permission, useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { SERVER_NAMES } from '@app/utils/mediaServerAccounts';
import { viewerServer } from '@app/utils/playLinks';
import {
  airedEpisodes,
  seasonState,
  type SeasonState,
} from '@app/utils/seasonState';
import {
  Disclosure,
  DisclosureButton,
  DisclosurePanel,
  Transition,
} from '@headlessui/react';
import {
  ArrowDownTrayIcon,
  ChevronDownIcon,
} from '@heroicons/react/24/outline';
import { MediaRequestStatus, MediaStatus } from '@server/constants/media';
import type { TvDetails } from '@server/models/Tv';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.TvDetails.SeasonRow', {
  seasonnumber: 'Season {seasonNumber}',
  episodeCount: '{episodeCount, plural, one {# episode} other {# episodes}}',
  next: 'next {date}',
  status4k: '4K {status}',
  allHere: 'All here',
  waitingFor: 'Waiting for {server}',
  missing: '{count} missing',
  toCome: '{count} to come',
  downloading: 'Downloading',
  count: '{here} of {total}',
  requestSeason: 'Request season {seasonNumber}',
});

/** A 4K state as the badge it shows as. */
const BADGE_4K: Record<
  Exclude<SeasonState, 'none'>,
  {
    status: MediaStatus;
    type: 'success' | 'primary' | 'warning' | 'danger';
    label: keyof typeof globalMessages;
  }
> = {
  available: {
    status: MediaStatus.AVAILABLE,
    type: 'success',
    label: 'available',
  },
  partial: {
    status: MediaStatus.PARTIALLY_AVAILABLE,
    type: 'success',
    label: 'partiallyavailable',
  },
  requested: {
    status: MediaStatus.PROCESSING,
    type: 'primary',
    label: 'requested',
  },
  pending: { status: MediaStatus.PENDING, type: 'warning', label: 'pending' },
  deleted: { status: MediaStatus.DELETED, type: 'danger', label: 'deleted' },
};

const TONES = {
  success: { text: 'text-success-text', bar: 'bg-green-500' },
  warning: { text: 'text-warning-text', bar: 'bg-yellow-500' },
  accent: {
    text: 'text-accent-soft light:text-accent-text',
    bar: 'bg-indigo-500',
  },
  danger: { text: 'text-danger-text', bar: 'bg-red-500' },
};

interface SeasonRowProps {
  tv: TvDetails;
  season: TvDetails['seasons'][number];
  /** Set when the season can be requested. */
  onRequestSeason?: () => void;
  onRequestEpisode?: (episodeNumber: number) => void;
}

/**
 * A season on a series' page: how much of it is in the library or on its
 * way, and its episodes when opened.
 */
const SeasonRow = ({
  tv,
  season,
  onRequestSeason,
  onRequestEpisode,
}: SeasonRowProps) => {
  const intl = useIntl();
  const settings = useSettings();
  const { user, hasPermission } = useUser();
  const watchServer = viewerServer(user, settings.currentSettings.mediaServers);
  const { seasonNumber, episodeCount, episodesHere: here } = season;

  const show4k =
    settings.currentSettings.series4kEnabled &&
    hasPermission(
      [
        Permission.MANAGE_REQUESTS,
        Permission.REQUEST_4K,
        Permission.REQUEST_4K_TV,
      ],
      { type: 'or' }
    );
  const mediaSeason = tv.mediaInfo?.seasons?.find(
    (s) => s.seasonNumber === seasonNumber
  );
  const newestRequest = (is4k: boolean) =>
    (tv.mediaInfo?.requests ?? [])
      .filter(
        (r) =>
          r.is4k === is4k &&
          r.status !== MediaRequestStatus.DECLINED &&
          r.seasons.some(
            (s) =>
              s.seasonNumber === seasonNumber &&
              s.status !== MediaRequestStatus.COMPLETED
          )
      )
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      )[0]?.status;
  const state = seasonState(mediaSeason?.status, newestRequest(false));
  const state4k = show4k
    ? seasonState(mediaSeason?.status4k, newestRequest(true))
    : 'none';
  const badge4k = state4k === 'none' ? undefined : BADGE_4K[state4k];

  const downloading =
    state !== 'available' &&
    (tv.mediaInfo?.downloadStatus ?? []).some(
      (item) =>
        item.episode?.seasonNumber === seasonNumber &&
        ['downloading', 'finishing', 'importing'].includes(item.stage)
    );
  const missing =
    here === undefined
      ? undefined
      : airedEpisodes(season, tv.lastEpisodeToAir) - here;

  const standing = (): { label: string; tone: keyof typeof TONES } | null => {
    if (downloading) {
      return {
        label: intl.formatMessage(messages.downloading),
        tone: 'accent',
      };
    }
    switch (state) {
      case 'available':
        return { label: intl.formatMessage(messages.allHere), tone: 'success' };
      case 'partial':
        return missing === undefined
          ? {
              label: intl.formatMessage(globalMessages.partiallyavailable),
              tone: 'success',
            }
          : missing > 0
            ? {
                label: intl.formatMessage(messages.missing, { count: missing }),
                tone: 'warning',
              }
            : episodeCount > here!
              ? {
                  label: intl.formatMessage(messages.toCome, {
                    count: episodeCount - here!,
                  }),
                  tone: 'success',
                }
              : // Every file is in, but the media server doesn't list them all
                // yet: what the title's own status goes by.
                watchServer
                ? {
                    label: intl.formatMessage(messages.waitingFor, {
                      server: SERVER_NAMES[watchServer],
                    }),
                    tone: 'accent',
                  }
                : {
                    label: intl.formatMessage(messages.allHere),
                    tone: 'success',
                  };
      case 'requested':
        return {
          label: intl.formatMessage(globalMessages.requested),
          tone: 'accent',
        };
      case 'pending':
        return {
          label: intl.formatMessage(globalMessages.pending),
          tone: 'warning',
        };
      case 'deleted':
        return {
          label: intl.formatMessage(globalMessages.deleted),
          tone: 'danger',
        };
      default:
        return null;
    }
  };
  const stands = standing();
  const counted =
    here !== undefined &&
    (downloading || ['available', 'partial', 'requested'].includes(state));
  // Nothing of it here or on its way: ask for it without opening it.
  const offered =
    !downloading && (state === 'none' || state === 'deleted')
      ? onRequestSeason
      : undefined;

  const name =
    seasonNumber === 0
      ? intl.formatMessage(globalMessages.specials)
      : intl.formatMessage(messages.seasonnumber, { seasonNumber });
  const next =
    tv.nextEpisodeToAir?.seasonNumber === seasonNumber
      ? tv.nextEpisodeToAir.airDate
      : null;

  return (
    <Disclosure>
      {({ open }) => (
        <div className="border-t border-subtle first:border-t-0">
          <div className="relative">
            <DisclosureButton className="flex w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-raised/50 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-inset sm:gap-4">
              <span className="min-w-0 flex-1 whitespace-normal">
                <span className="block font-semibold text-gray-100">
                  {name}
                </span>
                <span className="block text-[0.8125rem] text-muted">
                  {[
                    season.airDate?.slice(0, 4),
                    intl.formatMessage(messages.episodeCount, { episodeCount }),
                    next &&
                      intl.formatMessage(messages.next, {
                        date: intl.formatDate(next, {
                          month: 'short',
                          day: 'numeric',
                          timeZone: 'UTC',
                        }),
                      }),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  <SeasonSubtitleCount
                    tvId={tv.id}
                    seasonNumber={seasonNumber}
                  />
                </span>
              </span>
              {badge4k && (
                <>
                  <span className="hidden md:flex">
                    <Badge badgeType={badge4k.type}>
                      {intl.formatMessage(messages.status4k, {
                        status: intl.formatMessage(
                          globalMessages[badge4k.label]
                        ),
                      })}
                    </Badge>
                  </span>
                  <span className="flex md:hidden">
                    <StatusBadgeMini status={badge4k.status} is4k />
                  </span>
                </>
              )}
              {stands && (
                <span className="flex flex-none flex-col items-end gap-1.5 text-[0.8125rem] sm:items-stretch">
                  <span className="flex justify-between gap-3">
                    <span
                      className={`${TONES[stands.tone].text} ${
                        // A phone has the bar's colour, and no room for both.
                        counted ? 'max-sm:sr-only' : ''
                      }`}
                    >
                      {stands.label}
                    </span>
                    {counted && (
                      <span className="text-gray-300 max-sm:ml-auto">
                        {intl.formatMessage(messages.count, {
                          here,
                          total: episodeCount,
                        })}
                      </span>
                    )}
                  </span>
                  {counted && (
                    <span className="block h-[0.3125rem] w-26 overflow-hidden rounded-full bg-gray-700 sm:w-40">
                      <span
                        className={`block h-full rounded-full ${TONES[stands.tone].bar}`}
                        style={{
                          width: `${Math.min(1, here / episodeCount) * 100}%`,
                        }}
                      />
                    </span>
                  )}
                </span>
              )}
              {/* Holds the place of the button over it. */}
              {offered && (
                <span
                  className="button-sm invisible inline-flex flex-none items-center border px-2.5 text-xs font-medium"
                  aria-hidden
                >
                  <ArrowDownTrayIcon />
                  <span>{intl.formatMessage(globalMessages.request)}</span>
                </span>
              )}
              <ChevronDownIcon
                className={`h-5 w-5 flex-none text-gray-400 transition-transform ${
                  open ? 'rotate-180' : ''
                }`}
              />
            </DisclosureButton>
            {offered && (
              <Button
                buttonSize="sm"
                className="absolute top-1/2 right-12 -translate-y-1/2 sm:right-13"
                aria-label={
                  seasonNumber === 0
                    ? undefined
                    : intl.formatMessage(messages.requestSeason, {
                        seasonNumber,
                      })
                }
                onClick={offered}
              >
                <ArrowDownTrayIcon />
                <span>{intl.formatMessage(globalMessages.request)}</span>
              </Button>
            )}
          </div>
          <Transition
            as="div"
            show={open}
            enter="transition-opacity duration-100 ease-out"
            enterFrom="opacity-0"
            enterTo="opacity-100"
            leave="transition-opacity duration-75 ease-out"
            leaveFrom="opacity-100"
            leaveTo="opacity-0"
          >
            <DisclosurePanel className="w-full border-t border-subtle bg-page px-4 pb-2">
              <Season
                tvId={tv.id}
                seasonNumber={seasonNumber}
                onRequestSeason={onRequestSeason}
                onRequestEpisode={onRequestEpisode}
              />
            </DisclosurePanel>
          </Transition>
        </div>
      )}
    </Disclosure>
  );
};

export default SeasonRow;
