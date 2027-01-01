import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import Tooltip from '@app/components/Common/Tooltip';
import MusicImage from '@app/components/Music/MusicImage';
import { albumCoverUrl, trackLength } from '@app/components/Music/musicHelpers';
import useSettings from '@app/hooks/useSettings';
import defineMessages from '@app/utils/defineMessages';
import {
  ArrowPathIcon,
  ArrowTopRightOnSquareIcon,
  ExclamationTriangleIcon,
  LinkIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import type { SongProgress } from '@server/lib/music/songProgress';
import type {
  PlaylistSongShown,
  PlaylistSongView,
  PlaylistView,
} from '@server/lib/playlists/view';
import Link from 'next/link';
import { useState } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.MediaLists.PlaylistSongs', {
  linkedTo: 'Linked to {name} on {service}',
  readAt: 'read {time}',
  unlink: 'Unlink',
  checkNow: 'Check for New Songs',
  emptyNoImport: 'No songs yet.',
  readProblem: 'It couldn’t be read last time: {problem}',
  empty:
    'No songs yet. Import a Spotify or Apple Music playlist link and its songs are requested for you.',
  notLinked:
    'Import a Spotify or Apple Music playlist link to bring its songs in.',
  matching: 'Finding it',
  queued: 'About to be requested',
  limit: 'Waiting for your limit',
  limitTip:
    'It will be requested automatically once your song limit allows it.',
  approval: 'Waiting for approval',
  requested: 'Requested',
  here: 'Available',
  declined: 'Declined',
  failed: 'Can’t be requested',
  notGot: 'Couldn’t be downloaded',
  notGotTip:
    'No download of its album with this song could be found. Try again to search once more.',
  unmatched: 'Not found',
  unmatchedTip:
    'MusicBrainz doesn’t have this song, so it can’t be requested yet. Songs only on Spotify or YouTube are often missing. We check again every week.',
  notFoundTitle: 'Not found on MusicBrainz',
  notFoundIntro:
    'These songs aren’t on MusicBrainz, which Lidarr uses to find music, so they can’t be requested yet. Songs only on Spotify or YouTube are often missing. We check again every week, or now with Try again.',
  tryAgain: 'Try again',
  addToMusicBrainz: 'Add to MusicBrainz',
  addToMusicBrainzTip:
    'Opens Harmony with this album filled in from Deezer, ready to add to MusicBrainz. Once it’s added, use Try again to request it.',
  remove: 'Take off the playlist',
  waitingToSearch:
    'Albums with nothing found yet, to be searched again later: {count}',
  searchAgain: 'Search again now',
  statAvailable: 'Available',
  statOfTotal: 'of {total} requested',
  statWaiting: 'Waiting',
  statFinding: 'Being found',
  onTheirWay: 'On their way',
  beingSearched: 'Being searched for',
  searchedLater: 'Searched again later',
  stepSearching: 'Searching',
  stepWaiting: 'Nothing found yet',
  stepFound: 'Found',
  stepDownloading: 'Downloading',
  stepImporting: 'Importing',
  progressSingle: 'Lidarr is searching for the single “{release}”',
  progressPreparing: 'Getting “{release}” ready to search',
  progressSearching: 'Searching for “{release}”',
  progressWaiting: 'Nothing found on “{release}” yet. Searching again {time}.',
  progressSlot: 'Found on “{release}”, waiting for a free download slot',
  progressDownloading: 'Downloading from “{release}”, {percent}%',
  progressDownloadingStarted: 'Downloading from “{release}”',
  progressImporting: 'Importing from “{release}”',
  directSearching: 'Looking on Soulseek',
  directDownloading: 'From Soulseek, {percent}%',
  directWaiting: 'Looking again {time}',
  directHere: 'Saved by Seerr AI, outside Lidarr',
  notFoundYet: 'Not found yet',
});

/** The badge an in-progress song shows instead of Requested. */
const STEP_LABEL = {
  single: 'stepSearching',
  preparing: 'stepSearching',
  searching: 'stepSearching',
  waiting: 'stepWaiting',
  slot: 'stepFound',
  downloading: 'stepDownloading',
  importing: 'stepImporting',
} as const satisfies Record<SongProgress['step'], keyof typeof messages>;

/** The same for one Seerr AI gets itself. */
const DIRECT_LABEL = {
  searching: 'stepSearching',
  waiting: 'notFoundYet',
  downloading: 'stepDownloading',
  here: 'here',
} as const satisfies Record<
  NonNullable<PlaylistSongView['direct']>['step'],
  keyof typeof messages
>;

const BADGE: Record<
  PlaylistSongShown,
  'default' | 'primary' | 'danger' | 'warning' | 'success'
> = {
  matching: 'default',
  queued: 'default',
  limit: 'warning',
  approval: 'warning',
  requested: 'primary',
  here: 'success',
  declined: 'danger',
  failed: 'danger',
  notGot: 'danger',
  unmatched: 'danger',
};

interface PlaylistSongsProps {
  playlist: PlaylistView;
  isOwner: boolean;
  /** The owner may import playlists and re-read linked ones. */
  canImport: boolean;
  onCheckNow: () => Promise<void>;
  onUnlink: () => void;
  onRemove: (song: PlaylistSongView) => void;
  onRetry: (song: PlaylistSongView) => void;
  onSearchAgain: () => void;
}

const SERVICE_NAMES: Record<string, string> = {
  spotify: 'Spotify',
  apple: 'Apple Music',
};

/**
 * A playlist's songs with request status and Spotify or Apple Music links.
 * Songs unknown to MusicBrainz go last: they can't be requested yet.
 */
const PlaylistSongs = ({
  playlist,
  isOwner,
  canImport,
  onCheckNow,
  onUnlink,
  onRemove,
  onRetry,
  onSearchAgain,
}: PlaylistSongsProps) => {
  const intl = useIntl();
  const { currentSettings } = useSettings();
  const [isChecking, setChecking] = useState(false);
  // One Seerr AI keeps looking for itself isn't a dead end.
  const isLeft = (s: PlaylistSongView) => s.state === 'unmatched' && !s.direct;
  const found = playlist.songs.filter((s) => !isLeft(s));
  const notFound = playlist.songs.filter(isLeft);
  const count = (states: PlaylistSongShown[]) =>
    playlist.songs.filter((s) => states.includes(s.state)).length;

  /** An in-progress song's step, in words. */
  const progressText = (progress: SongProgress): string => {
    const release = progress.release;
    switch (progress.step) {
      case 'single':
        return intl.formatMessage(messages.progressSingle, { release });
      case 'preparing':
        return intl.formatMessage(messages.progressPreparing, { release });
      case 'searching':
        return intl.formatMessage(messages.progressSearching, { release });
      case 'waiting':
        return intl.formatMessage(messages.progressWaiting, {
          release,
          time: intl.formatDate(progress.searchAgainAt, {
            weekday: 'short',
            hour: 'numeric',
            minute: '2-digit',
          }),
        });
      case 'slot':
        return intl.formatMessage(messages.progressSlot, { release });
      case 'downloading':
        return progress.percent === null
          ? intl.formatMessage(messages.progressDownloadingStarted, {
              release,
            })
          : intl.formatMessage(messages.progressDownloading, {
              release,
              percent: progress.percent,
            });
      case 'importing':
        return intl.formatMessage(messages.progressImporting, { release });
    }
  };

  /** How Seerr AI's own download of a song is going, in words. */
  const directText = ({
    step,
    percent,
    searchAgainAt,
  }: NonNullable<PlaylistSongView['direct']>): string => {
    switch (step) {
      case 'searching':
        return intl.formatMessage(messages.directSearching);
      case 'downloading':
        return intl.formatMessage(messages.directDownloading, {
          percent: percent ?? 0,
        });
      case 'waiting':
        return intl.formatMessage(messages.directWaiting, {
          time: intl.formatDate(searchAgainAt ?? undefined, {
            weekday: 'long',
          }),
        });
      case 'here':
        return intl.formatMessage(messages.directHere);
    }
  };

  const onItsWay = playlist.songs.filter(
    (song) => song.state === 'requested' && song.progress
  );
  const steps = (wanted: SongProgress['step'][]) =>
    onItsWay.filter((song) => wanted.includes(song.progress!.step)).length;

  const row = (song: PlaylistSongView) => {
    const progress = song.state === 'requested' ? song.progress : null;
    const direct = song.direct;
    const label = intl.formatMessage(
      direct
        ? messages[DIRECT_LABEL[direct.step]]
        : progress
          ? messages[STEP_LABEL[progress.step]]
          : messages[song.state]
    );
    const tip = direct
      ? undefined
      : song.state === 'limit'
        ? intl.formatMessage(messages.limitTip)
        : song.state === 'unmatched'
          ? intl.formatMessage(messages.unmatchedTip)
          : song.state === 'notGot'
            ? intl.formatMessage(messages.notGotTip)
            : (song.problem ?? undefined);
    return (
      <li
        key={song.id}
        className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-gray-800/60"
      >
        <div className="relative h-11 w-11 flex-none overflow-hidden rounded-sm">
          <MusicImage
            src={
              song.albumMbid
                ? albumCoverUrl(song.albumMbid, !!currentSettings.cacheImages)
                : undefined
            }
            fallback="album"
            sizes="2.75rem"
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold wrap-break-word text-strong">
            {song.title}
          </div>
          <div className="text-xs wrap-break-word text-muted">
            {song.artistMbid ? (
              <Link
                href={`/music/artist/${song.artistMbid}`}
                className="hover:underline"
              >
                {song.artistName}
              </Link>
            ) : (
              song.artistName
            )}
            {song.length ? ` · ${trackLength(song.length)}` : ''}
          </div>
          {(direct || progress) && (
            <div className="mt-0.5 text-xs wrap-break-word text-muted">
              {direct ? directText(direct) : progressText(progress!)}
            </div>
          )}
          {song.addToMusicBrainz && (
            <Tooltip content={intl.formatMessage(messages.addToMusicBrainzTip)}>
              <a
                href={song.addToMusicBrainz}
                target="_blank"
                rel="noreferrer"
                className="mt-0.5 inline-flex items-center gap-1 text-xs text-gray-400 hover:text-strong hover:underline"
              >
                {intl.formatMessage(messages.addToMusicBrainz)}
                <ArrowTopRightOnSquareIcon className="h-3 w-3" />
              </a>
            </Tooltip>
          )}
          {/* Shown inline: tooltips don't work on a phone. */}
          {(song.state === 'failed' || song.state === 'notGot') && tip && (
            <div className="mt-0.5 text-xs wrap-break-word text-red-300 light:text-danger-text">
              {tip}
            </div>
          )}
        </div>
        <div className="flex flex-none items-center gap-2">
          {tip ? (
            <Tooltip content={tip}>
              <span>
                <Badge badgeType={BADGE[song.state]}>{label}</Badge>
              </span>
            </Tooltip>
          ) : (
            <Badge
              badgeType={
                direct?.step === 'downloading' ||
                progress?.step === 'downloading' ||
                progress?.step === 'importing'
                  ? 'success'
                  : direct?.step === 'waiting' || progress?.step === 'waiting'
                    ? 'warning'
                    : BADGE[song.state]
              }
            >
              {label}
            </Badge>
          )}
          {isOwner &&
            (song.state === 'unmatched' ||
              song.state === 'failed' ||
              song.state === 'notGot') && (
              <Tooltip content={intl.formatMessage(messages.tryAgain)}>
                <button
                  type="button"
                  className="rounded-sm p-1 text-gray-400 hover:text-strong"
                  aria-label={intl.formatMessage(messages.tryAgain)}
                  onClick={() => onRetry(song)}
                >
                  <ArrowPathIcon className="h-4 w-4" />
                </button>
              </Tooltip>
            )}
          <Tooltip content={intl.formatMessage(messages.remove)}>
            <button
              type="button"
              className="rounded-sm p-1 text-gray-400 hover:text-red-400"
              aria-label={intl.formatMessage(messages.remove)}
              onClick={() => onRemove(song)}
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          </Tooltip>
        </div>
      </li>
    );
  };

  // In-progress songs by step: each step's share of the bar, and its key.
  const way = [
    {
      key: 'downloading',
      count: steps(['slot', 'downloading', 'importing']),
      label: messages.stepDownloading,
      bar: 'bg-green-500',
    },
    {
      key: 'searching',
      count: steps(['single', 'preparing', 'searching']),
      label: messages.beingSearched,
      bar: 'bg-indigo-500',
    },
    {
      key: 'later',
      count: steps(['waiting']),
      label: messages.searchedLater,
      bar: 'bg-yellow-500',
    },
  ];
  const requestedCount = count(['requested', 'approval', 'here']);
  const availableCount = count(['here']);
  const stats: {
    key: string;
    count: number;
    /** Out of this many, shown beside the count. */
    of?: number;
    label: (typeof messages)[keyof typeof messages];
    tone: string;
  }[] = [
    {
      // How many of the requested songs are in the library.
      key: 'available',
      count: availableCount,
      of: requestedCount,
      label: messages.statAvailable,
      tone: availableCount
        ? 'text-green-400 light:text-success-text'
        : 'text-strong',
    },
    {
      key: 'waiting',
      count: count(['limit', 'queued']),
      label: messages.statWaiting,
      tone: 'text-strong',
    },
    {
      key: 'finding',
      count: count(['matching']),
      label: messages.statFinding,
      tone: 'text-strong',
    },
    {
      key: 'notFound',
      count: count(['unmatched']),
      label: messages.unmatched,
      tone: count(['unmatched'])
        ? 'text-red-400 light:text-danger-text'
        : 'text-strong',
    },
  ];

  return (
    <div>
      {playlist.sourceUrl ? (
        // On a phone the buttons take their own row, so the name keeps the
        // card's width instead of wrapping beside them.
        <div className="mb-4 flex flex-col gap-3 rounded-lg border border-subtle bg-surface px-4 py-3 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-gray-700/60">
              <LinkIcon className="h-4 w-4 text-gray-300" />
            </span>
            <div className="min-w-0 flex-1">
              <a
                href={playlist.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="block font-semibold wrap-break-word text-strong hover:underline"
              >
                {intl.formatMessage(messages.linkedTo, {
                  name: playlist.sourceName ?? '',
                  service: SERVICE_NAMES[playlist.sourceService ?? ''] ?? '',
                })}
              </a>
              {playlist.sourceReadAt && (
                <span className="block text-xs text-muted">
                  {intl.formatMessage(messages.readAt, {
                    time: intl.formatRelativeTime(
                      Math.round(
                        (new Date(playlist.sourceReadAt).getTime() -
                          Date.now()) /
                          3_600_000
                      ),
                      'hours',
                      { numeric: 'auto' }
                    ),
                  })}
                </span>
              )}
            </div>
          </div>
          {isOwner && (
            <div className="flex flex-none flex-wrap gap-2">
              {canImport && (
                <Button
                  buttonSize="sm"
                  disabled={isChecking}
                  onClick={async () => {
                    setChecking(true);
                    try {
                      await onCheckNow();
                    } finally {
                      setChecking(false);
                    }
                  }}
                >
                  <ArrowPathIcon className={isChecking ? 'animate-spin' : ''} />
                  <span>{intl.formatMessage(messages.checkNow)}</span>
                </Button>
              )}
              <Button buttonSize="sm" onClick={onUnlink}>
                {intl.formatMessage(messages.unlink)}
              </Button>
            </div>
          )}
        </div>
      ) : (
        playlist.songs.length > 0 &&
        isOwner &&
        canImport && (
          <p className="mb-4 text-sm text-muted">
            {intl.formatMessage(messages.notLinked)}
          </p>
        )
      )}
      {playlist.sourceProblem && (
        <p className="mb-4 flex items-center gap-2 text-sm text-yellow-400 light:text-warning-text">
          <ExclamationTriangleIcon className="h-4 w-4 flex-none" />
          {intl.formatMessage(messages.readProblem, {
            problem: playlist.sourceProblem,
          })}
        </p>
      )}

      {!playlist.songs.length ? (
        <p className="text-muted">
          {intl.formatMessage(
            canImport ? messages.empty : messages.emptyNoImport
          )}
        </p>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {stats.map((stat) => (
              <div
                key={stat.key}
                className="rounded-lg border border-subtle bg-surface px-4 py-3"
              >
                <div className={`text-2xl font-bold ${stat.tone}`}>
                  {intl.formatNumber(stat.count)}
                  {stat.of !== undefined && (
                    <span className="ml-1.5 text-sm font-medium text-muted">
                      {intl.formatMessage(messages.statOfTotal, {
                        total: intl.formatNumber(stat.of),
                      })}
                    </span>
                  )}
                </div>
                <div className="text-xs text-muted">
                  {intl.formatMessage(stat.label)}
                </div>
                {stat.of ? (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-gray-700">
                    <div
                      className="h-full rounded-full bg-green-500"
                      style={{
                        width: `${Math.round((stat.count / stat.of) * 100)}%`,
                      }}
                    />
                  </div>
                ) : null}
              </div>
            ))}
          </div>
          {(onItsWay.length > 0 || playlist.waitingToSearch > 0) && (
            <div className="mb-6 rounded-lg border border-subtle bg-surface px-4 py-3">
              {onItsWay.length > 0 && (
                <>
                  <div className="mb-2 flex items-baseline justify-between gap-3">
                    <span className="text-sm font-semibold text-strong">
                      {intl.formatMessage(messages.onTheirWay)}
                    </span>
                    <span className="text-xs text-muted">
                      {intl.formatNumber(onItsWay.length)}
                    </span>
                  </div>
                  <div className="flex h-2 overflow-hidden rounded-full bg-gray-700">
                    {way
                      .filter((part) => part.count)
                      .map((part) => (
                        <div
                          key={part.key}
                          className={part.bar}
                          style={{
                            width: `${(part.count / onItsWay.length) * 100}%`,
                          }}
                        />
                      ))}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                    {way.map((part) => (
                      <span
                        key={part.key}
                        className="flex items-center gap-1.5"
                      >
                        <span
                          className={`inline-block h-2 w-2 rounded-full ${part.bar}`}
                        />
                        {intl.formatMessage(part.label)}{' '}
                        <span className="font-semibold text-strong">
                          {intl.formatNumber(part.count)}
                        </span>
                      </span>
                    ))}
                  </div>
                </>
              )}
              {playlist.waitingToSearch > 0 && (
                <div
                  className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-sm text-muted ${
                    onItsWay.length > 0
                      ? 'mt-3 border-t border-subtle pt-3'
                      : ''
                  }`}
                >
                  <span>
                    {intl.formatMessage(messages.waitingToSearch, {
                      count: playlist.waitingToSearch,
                    })}
                  </span>
                  {isOwner && (
                    <Button buttonSize="sm" onClick={onSearchAgain}>
                      <ArrowPathIcon />
                      <span>{intl.formatMessage(messages.searchAgain)}</span>
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
          <ul className="space-y-1 mb-8">{found.map(row)}</ul>
          {notFound.length > 0 && (
            <>
              <h2 className="mb-1 text-lg font-semibold text-gray-200">
                {intl.formatMessage(messages.notFoundTitle)}
              </h2>
              <p className="mb-3 text-sm text-muted">
                {intl.formatMessage(messages.notFoundIntro)}
              </p>
              <ul className="space-y-1">{notFound.map(row)}</ul>
            </>
          )}
        </>
      )}
    </div>
  );
};

export default PlaylistSongs;
