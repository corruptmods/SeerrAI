import { durationParts } from '@app/components/Backfill/duration';
import type {
  CandidateView,
  JobStatus,
  JobView,
  SeriesStatus,
  TitleKind,
} from '@app/components/Backfill/types';
import Badge from '@app/components/Common/Badge';
import CachedImage from '@app/components/Common/CachedImage';
import defineMessages from '@app/utils/defineMessages';
import { FilmIcon, SparklesIcon } from '@heroicons/react/24/outline';
import Link from 'next/link';
import type { IntlShape } from 'react-intl';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Backfill', {
  stuck: 'Stuck',
  searching: 'Searching…',
  found: 'Pack waiting for approval',
  none: 'Nothing found',
  downloading: 'Backfilling',
  ignored: 'Ignored',
  done: 'Complete',
  jobQueued: 'Waiting to start',
  jobDownloading: 'Downloading',
  jobPaused: 'Paused',
  jobImporting: 'Importing',
  jobFinishing: 'Finishing',
  jobWaitingOn: 'Waiting on {app}',
  jobDone: 'Finished',
  jobFailed: 'Failed',
  jobCancelled: 'Ended',
  anime: 'Anime',
  series: 'Series',
  movie: 'Movie',
  album: 'Album',
  torrent: 'Torrent',
  usenet: 'Usenet',
  fills: 'fills {count} missing',
  upgrades: 'upgrades {count}',
  hasMovie: 'has the movie',
  upgradesMovie: 'upgrades the movie',
  daysHours: '{days} d {hours} h',
  aiSearching: 'AI searching',
  aiSearchingTip: 'The admin agent is looking for what’s missing',
  hoursMinutes: '{hours} h {minutes} min',
  minutes: '{minutes} min',
  tryingAgainAt: '{stage}; trying again at {time}',
  followReplaced: 'Replaced by #{id}',
  followSearching: 'Backfill is searching for another release',
  followAgent: 'The admin agent is looking for another release',
  followOffered: 'Backfill offered the next pack',
  followOfferedAgain:
    'The pack is offered again, to approve once that is put right',
  followNone: 'Nothing else was found',
  followGaveUp:
    'The admin agent stopped looking: three replacements failed today',
  followLimit: 'The admin agent’s downloads for today are used up',
});

export const appName = (kind: TitleKind) =>
  kind === 'album' ? 'Lidarr' : kind === 'movie' ? 'Radarr' : 'Sonarr';

/** The title's media page, when it has one. */
export const titleHref = (title: {
  kind: TitleKind;
  tmdbId: number | null;
  foreignId?: string | null;
}): string | undefined =>
  title.kind === 'album'
    ? title.foreignId
      ? `/music/album/${title.foreignId}`
      : undefined
    : title.tmdbId
      ? `/${title.kind === 'movie' ? 'movie' : 'tv'}/${title.tmdbId}`
      : undefined;

export const formatBytes = (bytes: number): string => {
  if (!bytes || bytes < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024))
  );
  const value = bytes / 1024 ** i;
  return `${value >= 100 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
};

export const formatDuration = (
  intl: IntlShape,
  seconds: number | null | undefined
): string => {
  if (!seconds || seconds <= 0) return '';
  const { hours, minutes } = durationParts(seconds);
  // Over two days: "31 d 2 h", not "746 h 0 min".
  if (hours >= 48) {
    return intl.formatMessage(messages.daysHours, {
      days: Math.floor(hours / 24),
      hours: hours % 24,
    });
  }
  return hours
    ? intl.formatMessage(messages.hoursMinutes, { hours, minutes })
    : intl.formatMessage(messages.minutes, { minutes });
};

/** A job's stage as text; a rate-limited job shows its local retry time. */
export const jobStage = (
  intl: IntlShape,
  job: Pick<JobView, 'stage' | 'retryAt'>
): string =>
  job.stage && job.retryAt
    ? intl.formatMessage(messages.tryingAgainAt, {
        stage: job.stage,
        time: intl.formatTime(job.retryAt),
      })
    : (job.stage ?? '');

/** Episode label: "E202 · S05E23" for anime, "S05E23" otherwise. */
export const episodeLabel = (e: {
  absolute?: number;
  season?: number;
  episode?: number;
}): string => {
  const se =
    e.season !== undefined && e.episode !== undefined
      ? `S${String(e.season).padStart(2, '0')}E${String(e.episode).padStart(2, '0')}`
      : '';
  return e.absolute !== undefined && e.absolute !== null
    ? se
      ? `${e.absolute} · ${se}`
      : String(e.absolute)
    : se;
};

/** Badge for an agent run in progress; links to the run when given `runId`. */
export const AiSearchingBadge = ({
  runId,
  className,
}: {
  runId?: number | null;
  className?: string;
}) => {
  const intl = useIntl();
  return (
    <Badge
      badgeType="primary"
      href={runId ? `/backfill/agent/${runId}` : undefined}
      className={`items-center gap-1 ${className ?? ''}`}
    >
      <SparklesIcon
        className="h-3 w-3 flex-none"
        aria-label={intl.formatMessage(messages.aiSearchingTip)}
      />
      <span className="truncate">
        {intl.formatMessage(messages.aiSearching)}
      </span>
    </Badge>
  );
};

export const SeriesStatusBadge = ({ status }: { status: SeriesStatus }) => {
  const intl = useIntl();
  const type = (
    {
      stuck: 'warning',
      searching: 'primary',
      found: 'warning',
      none: 'danger',
      downloading: 'primary',
      ignored: 'default',
      done: 'success',
    } as const
  )[status];
  return <Badge badgeType={type}>{intl.formatMessage(messages[status])}</Badge>;
};

/**
 * Download status pill. Uses progress and kind: 100% while "downloading" means
 * the client is unpacking or scripting; importing is the *arr's work.
 */
export const JobStatusBadge = ({
  status,
  progress,
  kind,
}: {
  status: JobStatus;
  progress?: number;
  kind?: TitleKind;
}) => {
  const intl = useIntl();
  if (status === 'downloading' && (progress ?? 0) >= 100) {
    return (
      <Badge badgeType="warning">
        {intl.formatMessage(messages.jobFinishing)}
      </Badge>
    );
  }
  if (status === 'importing' && kind) {
    return (
      <Badge badgeType="primary">
        {intl.formatMessage(messages.jobWaitingOn, { app: appName(kind) })}
      </Badge>
    );
  }
  const map = {
    queued: ['default', messages.jobQueued],
    downloading: ['primary', messages.jobDownloading],
    paused: ['warning', messages.jobPaused],
    importing: ['primary', messages.jobImporting],
    done: ['success', messages.jobDone],
    failed: ['danger', messages.jobFailed],
    cancelled: ['default', messages.jobCancelled],
  } as const;
  const [type, text] = map[status];
  return <Badge badgeType={type}>{intl.formatMessage(text)}</Badge>;
};

/**
 * A failed download's follow-up, linked to its replacement, the agent run, or
 * the title's offered pack.
 */
export const JobFollowUpNote = ({
  job,
  className = '',
}: {
  job: Pick<
    JobView,
    'status' | 'followUp' | 'replacedById' | 'agentRunId' | 'seriesId'
  >;
  className?: string;
}) => {
  const intl = useIntl();
  if (job.status !== 'failed' || !job.followUp) return null;
  const conversation = job.agentRunId
    ? `/backfill/agent/${job.agentRunId}`
    : undefined;
  const title = `/backfill/series/${job.seriesId}`;
  const [text, href] = (
    {
      replaced: [
        intl.formatMessage(messages.followReplaced, {
          id: job.replacedById ?? '',
        }),
        job.replacedById ? `/backfill/jobs/${job.replacedById}` : undefined,
      ],
      searching: [intl.formatMessage(messages.followSearching), title],
      agent: [intl.formatMessage(messages.followAgent), conversation],
      offered: [intl.formatMessage(messages.followOffered), title],
      offeredAgain: [intl.formatMessage(messages.followOfferedAgain), title],
      none: [intl.formatMessage(messages.followNone), conversation],
      gaveUp: [intl.formatMessage(messages.followGaveUp), conversation],
      limit: [intl.formatMessage(messages.followLimit), conversation],
    } as const
  )[job.followUp];
  return href ? (
    <Link
      href={href}
      className={`text-indigo-300 hover:text-indigo-200 hover:underline light:text-accent-text light:hover:text-accent-text ${className}`}
    >
      {text}
    </Link>
  ) : (
    <span className={`text-gray-400 ${className}`}>{text}</span>
  );
};

export const TypeBadge = ({
  kind,
  seriesType,
}: {
  kind: TitleKind;
  seriesType: string;
}) => {
  const intl = useIntl();
  if (kind === 'movie') {
    return <Badge>{intl.formatMessage(messages.movie)}</Badge>;
  }
  if (kind === 'album') {
    return <Badge>{intl.formatMessage(messages.album)}</Badge>;
  }
  return seriesType === 'anime' ? (
    <Badge badgeType="primary">{intl.formatMessage(messages.anime)}</Badge>
  ) : (
    <Badge>{intl.formatMessage(messages.series)}</Badge>
  );
};

export const ProtocolBadge = ({
  protocol,
}: {
  protocol: 'torrent' | 'usenet';
}) => {
  const intl = useIntl();
  return (
    <Badge badgeType="dark">
      {intl.formatMessage(
        protocol === 'torrent' ? messages.torrent : messages.usenet
      )}
    </Badge>
  );
};

/** "fills 80 missing · upgrades 103", or "has the movie". */
export const useCandidateLine = () => {
  const intl = useIntl();
  return (candidate: CandidateView, kind: TitleKind = 'series'): string => {
    const s = candidate.summary;
    if (!s) return '';
    if (kind === 'movie') {
      return intl.formatMessage(
        s.fill ? messages.hasMovie : messages.upgradesMovie
      );
    }
    return [
      s.fill ? intl.formatMessage(messages.fills, { count: s.fill }) : '',
      s.upgrade
        ? intl.formatMessage(messages.upgrades, { count: s.upgrade })
        : '',
    ]
      .filter(Boolean)
      .join(' · ');
  };
};

const SIZES = {
  sm: 'h-[60px] w-10',
  md: 'h-[132px] w-[88px]',
  lg: 'h-[180px] w-[120px]',
} as const;

/** Long lists scroll inside their section. */
export const SCROLL_LIST =
  'max-h-[min(60vh,40rem)] overflow-y-auto overscroll-contain';

export const SeriesPoster = ({
  src,
  title,
  size = 'sm',
}: {
  src?: string | null;
  title: string;
  size?: keyof typeof SIZES;
}) => (
  <div
    className={`relative shrink-0 overflow-hidden rounded-md bg-gray-700 shadow-sm ring-1 ring-gray-700 ${SIZES[size]}`}
  >
    {src ? (
      <CachedImage
        type="tvdb"
        src={src}
        alt=""
        fill
        sizes="120px"
        style={{ objectFit: 'cover' }}
      />
    ) : (
      <div className="flex h-full w-full items-center justify-center text-gray-500">
        <FilmIcon className="h-6 w-6" aria-label={title} />
      </div>
    )}
  </div>
);

export const ProgressBar = ({
  value,
  done = false,
  thick = false,
}: {
  value: number;
  done?: boolean;
  thick?: boolean;
}) => (
  <div
    className={`w-full overflow-hidden rounded-full bg-gray-900 ring-1 ring-gray-700 ${
      thick ? 'h-3' : 'h-2'
    }`}
    role="progressbar"
    aria-valuemin={0}
    aria-valuemax={100}
    aria-valuenow={Math.round(value)}
  >
    <div
      className={`h-full rounded-full transition-[width] duration-700 ease-out ${
        done
          ? 'bg-linear-to-r/srgb from-green-600 to-green-400'
          : 'bg-linear-to-r/srgb from-indigo-500 to-purple-400'
      }`}
      style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
    />
  </div>
);

/** Equal-size header buttons regardless of label length. */
export const HEADER_BUTTON =
  'h-full w-full whitespace-normal! px-1.5! text-center text-[13px]! leading-tight! sm:px-4! sm:text-sm! lg:w-auto';
/** Header icons are hidden on phones so labels fit. */
export const HEADER_ICON = 'hidden sm:block';
