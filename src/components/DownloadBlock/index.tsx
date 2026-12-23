import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import useToasts from '@app/hooks/useToasts';
import { Permission, useUser } from '@app/hooks/useUser';
import defineMessages from '@app/utils/defineMessages';
import { secondsLeft } from '@app/utils/downloadSummary';
import { MediaType } from '@server/constants/media';
import type {
  DownloadStage,
  DownloadStep,
  DownloadingItem,
} from '@server/lib/downloadtracker';
import axios from 'axios';
import { useState } from 'react';
import type { IntlShape } from 'react-intl';
import { FormattedRelativeTime, useIntl } from 'react-intl';
import { useSWRConfig } from 'swr';

const messages = defineMessages('components.DownloadBlock', {
  estimatedtime: 'Estimated {time}',
  waiting: 'Waiting',
  waitingDetail: 'In case a better release turns up ({arr}’s delay profile)',
  downloadsIn: 'Downloads in {time}',
  hoursMinutes: '{hours} h {minutes} min',
  minutes: '{minutes} min',
  queued: 'Queued',
  paused: 'Paused',
  downloading: 'Downloading',
  stalled: 'Stalled',
  stalledDetail: 'Not downloading right now',
  finishing: 'Finishing up',
  finishingDetail: 'Downloaded; getting it ready to import',
  importing: 'Importing',
  importingDetail: 'Downloaded; being added to the library',
  needsAttention: 'Needs attention',
  needsAttentionDetail: 'Held up; an admin needs to look at it',
  failed: 'Failed',
  failedDetail: 'Download failed; looking for another',
  imported: 'Imported',
  importedDetail: 'In the library folder; showing up in a moment',
  importedMatching: 'Waiting for {mediaServer} to match it',
  stepVerifying: 'Downloaded; being verified',
  stepRepairing: 'Downloaded; being repaired',
  stepUnpacking: 'Downloaded; being unpacked',
  stepMoving: 'Downloaded; being moved into place',
  stepScript: 'Downloaded; running the post-processing script',
  stepChecked: 'Downloaded; being checked',
  stepChecking: 'Being checked before it starts',
  stepMetadata: 'Getting the torrent’s details',
  stepNoPeers: 'No one to download from right now',
  formattedTitle: '{title}: Season {seasonNumber} Episode {episodeNumber}',
  formattedSeason: '{title}: Season {seasonNumber}',
  formattedAlbum: '{album} — {title}',
  cancel: 'Cancel download',
  cancelQuestion: 'Remove it and its files from the download client?',
  cancelSearch: 'Remove and find another',
  cancelOnly: 'Remove',
  cancelKeep: 'Keep',
  cancelled: 'Download cancelled',
  cancelFailed: 'Couldn’t cancel the download: {error}',
});

/** Pages whose data shows downloads, refreshed after a cancel. */
const SHOWS_DOWNLOADS =
  /^\/api\/v1\/(movie|tv|music|media|request|collection|backfill|downloads)/;

/** Progress 0–100, clamped whatever the server reports. */
const downloadedPercent = ({ size, sizeLeft }: DownloadingItem) => {
  if (!size || !Number.isFinite(size) || !Number.isFinite(sizeLeft)) {
    return 0;
  }
  return Math.min(
    100,
    Math.max(0, Math.round(((size - sizeLeft) / size) * 100))
  );
};

/** Badge text, and the line under the download. */
const STAGES: Record<
  DownloadStage,
  {
    label: keyof typeof messages;
    detail?: keyof typeof messages;
    badge: 'default' | 'primary' | 'warning' | 'danger' | 'success';
  }
> = {
  waiting: { label: 'waiting', detail: 'waitingDetail', badge: 'default' },
  queued: { label: 'queued', badge: 'default' },
  paused: { label: 'paused', badge: 'default' },
  downloading: { label: 'downloading', badge: 'primary' },
  stalled: { label: 'stalled', detail: 'stalledDetail', badge: 'warning' },
  finishing: {
    label: 'finishing',
    detail: 'finishingDetail',
    badge: 'primary',
  },
  importing: {
    label: 'importing',
    detail: 'importingDetail',
    badge: 'success',
  },
  needsAttention: {
    label: 'needsAttention',
    detail: 'needsAttentionDetail',
    badge: 'warning',
  },
  failed: { label: 'failed', detail: 'failedDetail', badge: 'danger' },
  imported: { label: 'imported', detail: 'importedDetail', badge: 'success' },
};

/** A stage's badge label and colour. */
export const stageBadge = (
  intl: IntlShape,
  stage: DownloadStage
): { label: string; badgeType: (typeof STAGES)[DownloadStage]['badge'] } => ({
  label: intl.formatMessage(messages[STAGES[stage].label]),
  badgeType: STAGES[stage].badge,
});

/** The client's own step, when Seerr reads it directly; more precise than the stage line. */
const stepDetail = (
  stage: DownloadStage,
  step?: DownloadStep
): keyof typeof messages | undefined => {
  switch (step) {
    case 'verifying':
      return 'stepVerifying';
    case 'repairing':
      return 'stepRepairing';
    case 'unpacking':
      return 'stepUnpacking';
    case 'moving':
      return 'stepMoving';
    case 'script':
      return 'stepScript';
    case 'checking':
      return stage === 'finishing' ? 'stepChecked' : 'stepChecking';
    case 'metadata':
      return 'stepMetadata';
    case 'noPeers':
      return 'stepNoPeers';
    default:
      return undefined;
  }
};

interface DownloadBlockProps {
  downloadItem: DownloadingItem;
  is4k?: boolean;
  title?: string;
  /** Several episodes of one season, like a pack. */
  pack?: boolean;
}

const DownloadBlock = ({
  downloadItem,
  is4k = false,
  title,
  pack = false,
}: DownloadBlockProps) => {
  const intl = useIntl();
  const { hasPermission } = useUser();
  const { addToast } = useToasts();
  const { mutate } = useSWRConfig();
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const percent = downloadedPercent(downloadItem);
  // Imported ones and those only awaiting a media server's match are done.
  const cancellable =
    hasPermission([Permission.MANAGE_REQUESTS, Permission.ADMIN], {
      type: 'or',
    }) &&
    !!downloadItem.downloadId &&
    !downloadItem.downloadId.startsWith('match:') &&
    !downloadItem.matching &&
    !['imported', 'importing'].includes(downloadItem.stage);

  /** Clicks here stay here (after the button's own handler). */
  const keepClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
  };

  const cancel = async (search: boolean) => {
    setCancelling(true);
    try {
      await axios.post('/api/v1/downloads/cancel', {
        downloadId: downloadItem.downloadId,
        search,
      });
      addToast(intl.formatMessage(messages.cancelled), {
        appearance: 'success',
        autoDismiss: true,
      });
      setConfirming(false);
      void mutate(
        (key) => typeof key === 'string' && SHOWS_DOWNLOADS.test(key)
      );
    } catch (e) {
      addToast(
        intl.formatMessage(messages.cancelFailed, {
          error:
            (axios.isAxiosError(e) && e.response?.data?.message) ||
            (e as Error).message,
        }),
        { appearance: 'error', autoDismiss: true }
      );
    } finally {
      setCancelling(false);
    }
  };
  // A missing stage (older cached data) counts as downloading.
  const stage = STAGES[downloadItem.stage] ?? STAGES.downloading;
  // Imported, but the media server matched another title; admins are notified.
  const detail = downloadItem.matching
    ? 'importedMatching'
    : (stepDetail(downloadItem.stage, downloadItem.step) ?? stage.detail);
  const arr =
    downloadItem.mediaType === MediaType.MOVIE
      ? 'Radarr'
      : downloadItem.mediaType === MediaType.MUSIC
        ? 'Lidarr'
        : 'Sonarr';
  // During a profile delay, Radarr/Sonarr's time left is until they send it.
  const held =
    downloadItem.stage === 'waiting'
      ? secondsLeft(downloadItem.timeLeft)
      : undefined;
  const heldFor =
    held === undefined
      ? undefined
      : held >= 3600
        ? intl.formatMessage(messages.hoursMinutes, {
            hours: Math.floor(held / 3600),
            minutes: Math.floor((held % 3600) / 60),
          })
        : intl.formatMessage(messages.minutes, {
            minutes: Math.max(1, Math.round(held / 60)),
          });
  const estimate = downloadItem.estimatedCompletionTime
    ? new Date(downloadItem.estimatedCompletionTime)
    : undefined;
  const arrives =
    !detail && estimate && estimate.getTime() > Date.now()
      ? intl.formatMessage(messages.estimatedtime, {
          time: (
            <FormattedRelativeTime
              value={Math.floor((estimate.getTime() - Date.now()) / 1000)}
              updateIntervalInSeconds={1}
              numeric="auto"
            />
          ),
        })
      : undefined;

  return (
    <div className="p-4">
      <div className="mb-3 text-sm [overflow-wrap:anywhere]">
        {hasPermission(Permission.ADMIN)
          ? downloadItem.title
          : downloadItem.episode && pack
            ? intl.formatMessage(messages.formattedSeason, {
                title,
                seasonNumber: downloadItem.episode.seasonNumber,
              })
            : downloadItem.episode
              ? intl.formatMessage(messages.formattedTitle, {
                  title,
                  seasonNumber: downloadItem?.episode?.seasonNumber,
                  episodeNumber: downloadItem?.episode?.episodeNumber,
                })
              : downloadItem.album?.title && title
                ? intl.formatMessage(messages.formattedAlbum, {
                    title,
                    album: downloadItem.album.title,
                  })
                : (downloadItem.album?.title ?? title)}
      </div>
      {/* Nothing has been downloaded yet while it is held back. */}
      {downloadItem.stage !== 'waiting' && (
        <div className="relative mb-2 h-6 min-w-0 overflow-hidden rounded-full bg-gray-700">
          <div
            className="h-8 bg-accent transition-all duration-200 ease-in-out"
            style={{ width: `${percent}%` }}
          />
          <div className="absolute inset-0 flex h-6 w-full items-center justify-center text-xs">
            <span>{percent}%</span>
          </div>
        </div>
      )}
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="flex-none">
          {is4k && (
            <Badge badgeType="warning" className="mr-2">
              4K
            </Badge>
          )}
          <Badge badgeType={stage.badge}>
            {intl.formatMessage(messages[stage.label])}
          </Badge>
        </span>
        {(heldFor || arrives) && (
          <span className="min-w-0 text-right">
            {heldFor
              ? intl.formatMessage(messages.downloadsIn, { time: heldFor })
              : arrives}
          </span>
        )}
      </div>
      {detail && (
        <p className="mt-2 text-xs text-muted">
          {intl.formatMessage(messages[detail], {
            arr,
            mediaServer: downloadItem.matching,
          })}
        </p>
      )}
      {cancellable &&
        (confirming ? (
          // The pop-up's React parent may be a card's link: keep clicks here.
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
          <div className="mt-3 text-xs" onClick={keepClick}>
            <p className="mb-2 text-gray-300">
              {intl.formatMessage(messages.cancelQuestion)}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                buttonType="primary"
                buttonSize="sm"
                disabled={cancelling}
                onClick={() => cancel(true)}
              >
                {intl.formatMessage(messages.cancelSearch)}
              </Button>
              <Button
                buttonType="danger"
                buttonSize="sm"
                disabled={cancelling}
                onClick={() => cancel(false)}
              >
                {intl.formatMessage(messages.cancelOnly)}
              </Button>
              <Button
                buttonSize="sm"
                disabled={cancelling}
                onClick={() => setConfirming(false)}
              >
                {intl.formatMessage(messages.cancelKeep)}
              </Button>
            </div>
          </div>
        ) : (
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
          <div className="mt-2 text-right text-xs" onClick={keepClick}>
            <button
              type="button"
              className="text-gray-400 underline-offset-2 hover:text-red-400 hover:underline"
              onClick={() => setConfirming(true)}
            >
              {intl.formatMessage(messages.cancel)}
            </button>
          </div>
        ))}
    </div>
  );
};

export default DownloadBlock;
