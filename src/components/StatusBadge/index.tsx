import Spinner from '@app/assets/spinner.svg';
import Badge from '@app/components/Common/Badge';
import Tooltip from '@app/components/Common/Tooltip';
import DownloadBlock from '@app/components/DownloadBlock';
import { useIsTouch } from '@app/hooks/useIsTouch';
import useSettings from '@app/hooks/useSettings';
import { Permission, useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import {
  downloadBadgeLabel,
  episodeSpan,
  isDownloadBusy,
  isOneRelease,
  releasesOf,
  summarizeDownloads,
} from '@app/utils/downloadSummary';
import { SERVER_NAMES } from '@app/utils/mediaServerAccounts';
import type { PlayTarget } from '@app/utils/playLinks';
import { viewerServer } from '@app/utils/playLinks';
import { MediaStatus } from '@server/constants/media';
import type { DownloadingItem } from '@server/lib/downloadtracker';
import Link from 'next/link';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.StatusBadge', {
  status: '{status}',
  status4k: '4K {status}',
  playonplex: 'Play on {mediaServerName}',
  openinarr: 'Open in {arr}',
  managemedia: 'Manage {mediaType}',
  manageartist: 'Manage Artist',
  seasonnumber: 'S{seasonNumber}',
  seasonepisodenumber: 'S{seasonNumber}E{episodeNumber}',
  episoderange: 'S{seasonNumber}E{first}–E{last}',
  seasonrange: 'S{first}–S{last}',
  downloading: 'Downloading',
  downloadingPercent: 'Downloading {percent}%',
  stalled: 'Stalled',
  gettingDetails: 'Getting details',
  checking: 'Checking',
  queued: 'Queued',
  paused: 'Paused',
  waiting: 'Waiting',
  verifying: 'Verifying',
  repairing: 'Repairing',
  unpacking: 'Unpacking',
  moving: 'Moving',
  runningScript: 'Running script',
  finishing: 'Finishing up',
  importing: 'Importing',
  needsAttention: 'Needs attention',
  failed: 'Download failed',
  imported: 'Adding to {mediaServerName}',
  showDownload: '{status}: show the download',
});

interface StatusBadgeProps {
  status?: MediaStatus;
  downloadItem?: DownloadingItem[];
  is4k?: boolean;
  inProgress?: boolean;
  /** Where the viewer can play this version (usePlayLinks). */
  playLink?: PlayTarget;
  serviceUrl?: string;
  tmdbId?: number;
  mediaType?: 'movie' | 'tv' | 'music';
  /** Music: the artist's MusicBrainz id; its page manages the album. */
  artistId?: string;
  title?: string | string[];
  statusLabelOverride?: string;
  /** The size and shape of a Button, where one would otherwise be. */
  asButton?: boolean;
}

const StatusBadge = ({
  status,
  downloadItem = [],
  is4k = false,
  inProgress = false,
  playLink,
  serviceUrl,
  tmdbId,
  mediaType,
  artistId,
  title,
  statusLabelOverride,
  asButton = false,
}: StatusBadgeProps) => {
  const intl = useIntl();
  const { user, hasPermission } = useUser();
  const settings = useSettings();
  // No hover on touch: tapping a downloading pill opens its details (which
  // hold the link) instead of following the link.
  const isTouch = useIsTouch();

  let mediaLink: string | undefined;
  let mediaLinkDescription: string | undefined;

  // The server a finished download goes to, from the viewer's view: the one they play on.
  const watchServer = viewerServer(user, settings.currentSettings.mediaServers);
  const mediaServerName = watchServer ? SERVER_NAMES[watchServer] : '';

  // All of its downloads combined.
  const download = summarizeDownloads(downloadItem);
  const downloadBusy = !download || isDownloadBusy(download);
  const downloadLabel = (() => {
    if (!download) {
      return intl.formatMessage(globalMessages.processing);
    }
    const label = downloadBadgeLabel(download);
    return label === 'downloading' && download.percent !== undefined
      ? intl.formatMessage(messages.downloadingPercent, {
          percent: download.percent,
        })
      : intl.formatMessage(messages[label], { mediaServerName });
  })();

  // A season pack names its season, not its first listed episode.
  const span = mediaType === 'tv' ? episodeSpan(downloadItem) : undefined;
  const episodeLabel = !span
    ? undefined
    : span.kind === 'episode'
      ? intl.formatMessage(messages.seasonepisodenumber, {
          seasonNumber: span.season,
          episodeNumber: span.episode,
        })
      : span.kind === 'season'
        ? intl.formatMessage(messages.seasonnumber, {
            seasonNumber: span.season,
          })
        : span.kind === 'episodes'
          ? intl.formatMessage(messages.episoderange, {
              seasonNumber: span.season,
              first: span.first,
              last: span.last,
            })
          : intl.formatMessage(messages.seasonrange, {
              first: span.first,
              last: span.last,
            });

  if (
    mediaType &&
    mediaType !== 'music' &&
    playLink &&
    hasPermission(
      is4k
        ? [
            Permission.REQUEST_4K,
            mediaType === 'movie'
              ? Permission.REQUEST_4K_MOVIE
              : Permission.REQUEST_4K_TV,
          ]
        : [
            Permission.REQUEST,
            mediaType === 'movie'
              ? Permission.REQUEST_MOVIE
              : Permission.REQUEST_TV,
          ],
      {
        type: 'or',
      }
    ) &&
    (!is4k ||
      (mediaType === 'movie'
        ? settings.currentSettings.movie4kEnabled
        : settings.currentSettings.series4kEnabled))
  ) {
    mediaLink = playLink.url;
    mediaLinkDescription = intl.formatMessage(messages.playonplex, {
      mediaServerName: playLink.name,
    });
  } else if (hasPermission(Permission.MANAGE_REQUESTS)) {
    if (mediaType === 'music' && artistId) {
      mediaLink = `/music/artist/${artistId}?manage=1`;
      mediaLinkDescription = intl.formatMessage(messages.manageartist);
    } else if (mediaType && mediaType !== 'music' && tmdbId) {
      mediaLink = `/${mediaType}/${tmdbId}?manage=1`;
      mediaLinkDescription = intl.formatMessage(messages.managemedia, {
        mediaType: intl.formatMessage(
          mediaType === 'movie' ? globalMessages.movie : globalMessages.tvshow
        ),
      });
    } else if (hasPermission(Permission.ADMIN) && serviceUrl) {
      mediaLink = serviceUrl;
      mediaLinkDescription = intl.formatMessage(messages.openinarr, {
        arr:
          mediaType === 'movie'
            ? 'Radarr'
            : mediaType === 'music'
              ? 'Lidarr'
              : 'Sonarr',
      });
    }
  }

  // A downloading pill links to the download list (the title page, or its
  // downloads for managers), not the play link, which is in its details.
  const downloadsLink =
    mediaType === 'music'
      ? artistId && hasPermission(Permission.MANAGE_REQUESTS)
        ? `/music/artist/${artistId}?manage=1`
        : undefined
      : mediaType && tmdbId
        ? `/${mediaType}/${tmdbId}${
            hasPermission(Permission.MANAGE_REQUESTS) ? '?manage=1' : ''
          }`
        : undefined;

  const tooltipContent =
    mediaType === 'tv' &&
    downloadItem.length > 1 &&
    isOneRelease(downloadItem) ? (
      <DownloadBlock
        downloadItem={downloadItem[0]}
        title={Array.isArray(title) ? title[0] : title}
        is4k={is4k}
        pack
      />
    ) : (
      <ul>
        {/* One row per release: a pack is one download, not one per episode. */}
        {(mediaType === 'tv'
          ? releasesOf(downloadItem)
          : downloadItem.map((item) => ({ item, episodes: 1 }))
        ).map(({ item: status, episodes }, index) => (
          <li
            key={`dl-status-${status.externalId}-${index}`}
            className="border-b border-gray-700 last:border-b-0"
          >
            <DownloadBlock
              downloadItem={status}
              title={Array.isArray(title) ? title[index] : title}
              is4k={is4k}
              pack={episodes > 1}
            />
          </li>
        ))}
      </ul>
    );

  const badgeDownloadProgress = (
    <div
      className={`absolute top-0 left-0 z-10 flex h-full ${
        status === MediaStatus.DELETED
          ? 'bg-danger/fill'
          : status === MediaStatus.PROCESSING
            ? 'bg-info/fill'
            : 'bg-success/fill'
      } transition-all duration-200 ease-in-out`}
      style={{
        width: `${download?.percent ?? 0}%`,
      }}
    />
  );

  /** The details' footer link. */
  const detailsLink =
    mediaLink && mediaLinkDescription ? (
      <div className="border-t border-gray-700 px-4 py-2.5 text-right">
        {mediaLink.includes('://') ? (
          <a
            href={mediaLink}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-indigo-400 hover:text-indigo-300 light:text-accent-text light:hover:text-accent-text"
          >
            {mediaLinkDescription}
          </a>
        ) : (
          <Link
            href={mediaLink}
            className="font-semibold text-indigo-400 hover:text-indigo-300 light:text-accent-text light:hover:text-accent-text"
          >
            {mediaLinkDescription}
          </Link>
        )}
      </div>
    ) : null;

  /** A pill with download progress and hover (or tap) details; else the plain status. */
  const progressBadge = (
    badgeType: 'success' | 'primary' | 'danger',
    idleLabel: string
  ) => {
    const tapForDetails = inProgress && isTouch;
    const badge = (
      <Badge
        badgeType={badgeType}
        asButton={asButton}
        href={
          tapForDetails
            ? undefined
            : inProgress
              ? (downloadsLink ?? mediaLink)
              : mediaLink
        }
        // Truncates text but keeps the spinner. On the in-progress grey, text
        // uses the page colour: a fill's ink (e.g. dark on orange) won't read on grey.
        className={`${
          inProgress
            ? 'relative bg-gray-700/80! px-0! text-strong! hover:bg-gray-700!'
            : ''
        } ${asButton ? '' : 'min-w-0'} max-w-full overflow-hidden`}
      >
        {inProgress && badgeDownloadProgress}
        <div
          className={`relative z-20 flex min-w-0 items-center ${inProgress && (asButton ? 'px-4' : 'px-2')}`}
        >
          <span className="truncate">
            {intl.formatMessage(is4k ? messages.status4k : messages.status, {
              status: inProgress ? downloadLabel : idleLabel,
            })}
            {inProgress && episodeLabel && ` ${episodeLabel}`}
          </span>
          {inProgress && downloadBusy && (
            <Spinner className="ml-1 h-3 w-3 flex-none" />
          )}
        </div>
      </Badge>
    );
    return (
      <Tooltip
        content={
          inProgress ? (
            <>
              {tooltipContent}
              {(tapForDetails || mediaLink !== downloadsLink) && detailsLink}
            </>
          ) : (
            mediaLinkDescription
          )
        }
        className={
          inProgress
            ? 'max-h-96 w-96 max-w-[calc(100vw-1rem)] overflow-y-auto'
            : undefined
        }
        tooltipConfig={{
          ...(inProgress && { interactive: true, delayHide: 100 }),
          ...(tapForDetails && {
            trigger: 'click',
            followCursor: false,
            placement: 'bottom',
            offset: [0, 8],
          }),
        }}
      >
        {tapForDetails ? (
          <button
            type="button"
            className={
              asButton ? 'max-w-full min-w-0 rounded-md' : 'rounded-full'
            }
            aria-label={intl.formatMessage(messages.showDownload, {
              status: downloadLabel,
            })}
          >
            {badge}
          </button>
        ) : (
          badge
        )}
      </Tooltip>
    );
  };

  switch (status) {
    case MediaStatus.AVAILABLE:
      return progressBadge(
        'success',
        intl.formatMessage(globalMessages.available)
      );

    case MediaStatus.PARTIALLY_AVAILABLE:
      return progressBadge(
        'success',
        intl.formatMessage(globalMessages.partiallyavailable)
      );

    case MediaStatus.PROCESSING:
      return progressBadge(
        'primary',
        intl.formatMessage(globalMessages.requested)
      );

    case MediaStatus.PENDING:
      return (
        <Tooltip content={mediaLinkDescription}>
          <Badge badgeType="warning" asButton={asButton} href={mediaLink}>
            {intl.formatMessage(is4k ? messages.status4k : messages.status, {
              status: intl.formatMessage(globalMessages.pending),
            })}
          </Badge>
        </Tooltip>
      );

    case MediaStatus.BLOCKLISTED:
      return (
        <Tooltip content={mediaLinkDescription}>
          <Badge badgeType="danger" asButton={asButton} href={mediaLink}>
            {intl.formatMessage(is4k ? messages.status4k : messages.status, {
              status:
                statusLabelOverride ??
                intl.formatMessage(globalMessages.blocklisted),
            })}
          </Badge>
        </Tooltip>
      );

    case MediaStatus.DELETED:
      return progressBadge(
        'danger',
        intl.formatMessage(globalMessages.deleted)
      );

    default:
      return null;
  }
};

export default StatusBadge;
