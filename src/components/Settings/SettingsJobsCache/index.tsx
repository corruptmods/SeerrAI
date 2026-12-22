import Spinner from '@app/assets/spinner.svg';
import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import Modal from '@app/components/Common/Modal';
import PageTitle from '@app/components/Common/PageTitle';
import RowMenu from '@app/components/Common/RowMenu';
import {
  SettingsGroup,
  SettingsMore,
  SettingsRow,
} from '@app/components/Common/SettingsCards';
import OpenRowEnd from '@app/components/Settings/OpenRowEnd';
import type { ScheduleInterval } from '@app/components/Settings/SettingsJobsCache/schedule';
import {
  SCHEDULE_CHOICES,
  choiceFor,
  scheduleFor,
} from '@app/components/Settings/SettingsJobsCache/schedule';
import useLazyModule from '@app/hooks/useLazyModule';
import useLocale from '@app/hooks/useLocale';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { formatBytes } from '@app/utils/numberHelpers';
import { Transition } from '@headlessui/react';
import { PencilIcon } from '@heroicons/react/24/outline';
import type {
  CacheItem,
  CacheResponse,
} from '@server/interfaces/api/settingsInterfaces';
import type { JobId } from '@server/lib/settings';
import axios from 'axios';
import type { ReactNode } from 'react';
import { Fragment, useReducer, useState } from 'react';
import type { MessageDescriptor } from 'react-intl';
import { FormattedRelativeTime, useIntl } from 'react-intl';
import useSWR from 'swr';

const messages: { [messageName: string]: MessageDescriptor } = defineMessages(
  'components.Settings.SettingsJobsCache',
  {
    jobsandcache: 'Jobs & Cache',
    pageDescription: 'What runs by itself, and when it runs next.',
    groupMedia: 'Media servers',
    groupArr: 'Radarr and Sonarr',
    groupMore: 'More',
    groupBackfill: 'Backfill',
    groupChecks: 'Checks and alerts',
    groupMusic: 'Music',
    groupUsers: 'Users',
    groupUpkeep: 'Upkeep',
    jobCount: '{count, plural, one {# job} other {# jobs}}',
    nextRun: 'next {when}',
    running: 'running now',
    process: 'Process',
    command: 'Command',
    run: 'Run',
    runJob: 'Run {jobname}',
    notScheduled: 'Not scheduled',
    jobOff: 'Off',
    jobOffTip: 'Switched off in its settings, so it doesn’t run.',
    cancelJob: 'Cancel {jobname}',
    jobOptions: 'Options for {jobname}',
    editSchedule: 'Change how often',
    fixedSchedule: 'How often can’t be changed',
    jobstarted: '{jobname} started.',
    jobcancelled: '{jobname} canceled.',
    jobStartFailed: '{jobname} could not be started.',
    jobCancelFailed: '{jobname} could not be canceled.',
    cache: 'Cache',
    cacheDescription:
      'Answers and images from outside services, kept to save time and calls.',
    clear: 'Clear',
    clearAll: 'Clear all',
    clearCache: 'Clear {cachename}',
    serviceAnswers: 'Service answers',
    serviceAnswersSummary:
      '{count, plural, one {# service} other {# services}} · {size}',
    cacheStats:
      '{hits, plural, one {# hit} other {# hits}} · {misses, plural, one {# miss} other {# misses}} · {keys, plural, one {# key} other {# keys}} ({ksize}) · {vsize} of answers',
    cacheflushed: '{cachename} cache flushed.',
    allCachesFlushed: 'Every service’s answers were cleared.',
    imagesCleared: 'Image cache cleared.',
    imagesClearFailed: 'The image cache could not be cleared.',
    cacheFlushFailed: '{cachename} cache could not be flushed.',
    dnsCache: 'DNS lookups',
    dnsCacheSummary:
      '{count, plural, one {# address} other {# addresses}} · {rate} answered from the cache',
    dnsEntry:
      '{address} · {hits, plural, one {# hit} other {# hits}} · {misses, plural, one {# miss} other {# misses}} · looked up {when}',
    dnscacheflushed: '{hostname} dns cache flushed.',
    dnsCacheGlobalStats: 'All lookups together',
    dnsNoCacheEntries: 'No DNS lookups have been cached yet.',
    size: 'Size',
    hits: 'Hits',
    misses: 'Misses',
    failures: 'Failures',
    ipv4Fallbacks: 'IPv4 Fallbacks',
    hitRate: 'Hit Rate',
    unknownJob: 'Unknown Job',
    recentlyAdded: 'Recently added',
    fullLibrary: 'Full library',
    availability: 'Availability',
    watchlists: 'Watchlists',
    watchHistory: 'Watch history',
    radarr: 'Radarr',
    sonarr: 'Sonarr',
    downloads: 'Downloads',
    newEpisodes: 'New episodes',
    newSeasons: 'New seasons',
    stuckTitles: 'Stuck titles',
    backfillDownloads: 'Backfill’s downloads',
    downloadCheck: 'Download Check',
    healthAlerts: 'Health alerts',
    missedNotifications: 'Missed notifications',
    qualityProfiles: 'Quality profiles',
    matchCheck: 'Match check',
    animeCheck: 'Anime check',
    newMusic: 'New music',
    fullMusic: 'Full music library',
    playlists: 'Playlists',
    plexUsers: 'New Plex users',
    userAccess: 'Who still has access',
    plexToken: 'Plex sign-ins',
    downloadReset: 'Download list reset',
    imageCleanup: 'Old images',
    blocklistedTags: 'Blocklisted tags',
    database: 'Database',
    'plex-recently-added-scan': 'Plex Recently Added Scan',
    'plex-full-scan': 'Plex Full Library Scan',
    'plex-watchlist-sync': 'Watchlist Sync',
    'plex-refresh-token': 'Plex Refresh Token',
    'jellyfin-full-scan': 'Jellyfin Full Library Scan',
    'jellyfin-recently-added-scan': 'Jellyfin Recently Added Scan',
    'emby-full-scan': 'Emby Full Library Scan',
    'emby-recently-added-scan': 'Emby Recently Added Scan',
    'silo-full-scan': 'Silo Full Library Scan',
    'silo-recently-added-scan': 'Silo Recently Added Scan',
    'silo-history-sync': 'Silo Watch History Sync',
    'availability-sync': 'Media Availability Sync',
    'radarr-scan': 'Radarr Scan',
    'sonarr-scan': 'Sonarr Scan',
    'download-sync': 'Download Sync',
    'download-sync-reset': 'Download Sync Reset',
    'notification-reconcile': 'Notification Reconcile',
    'episode-sync': 'Episode Sync',
    'future-seasons': 'Future Season Requests',
    'plex-user-import': 'Plex User Import',
    'user-access-check': 'User Access Check',
    'image-cache-cleanup': 'Image Cache Cleanup',
    'process-blocklisted-tags': 'Process Blocklisted Tags',
    'anime-check': 'Anime Check',
    'backfill-scan': 'Backfill Scan',
    'backfill-monitor': 'Backfill Downloads',
    'download-check': 'Download Check',
    'health-watch': 'Health Alerts',
    'plex-match-check': 'Match Check',
    'music-sync': 'Music Sync',
    'music-full-scan': 'Music Full Scan',
    'playlist-sync': 'Playlist Sync',
    'quality-check': 'Quality Profiles Check',
    'database-maintenance': 'Database Maintenance',
    editJobSchedule: 'Modify Job',
    jobScheduleEditSaved: 'Job edited successfully!',
    jobScheduleEditFailed: 'Something went wrong while saving the job.',
    editJobScheduleCurrent: 'Current Frequency',
    editJobSchedulePrompt: 'New Frequency',
    editJobScheduleSelectorDays:
      'Every {jobScheduleDays, plural, one {day} other {{jobScheduleDays} days}}',
    editJobScheduleSelectorHours:
      'Every {jobScheduleHours, plural, one {hour} other {{jobScheduleHours} hours}}',
    editJobScheduleSelectorMinutes:
      'Every {jobScheduleMinutes, plural, one {minute} other {{jobScheduleMinutes} minutes}}',
    editJobScheduleSelectorSeconds:
      'Every {jobScheduleSeconds, plural, one {second} other {{jobScheduleSeconds} seconds}}',
    imagecache: 'Images',
    imagecacheDescription:
      'When on, outside images are cached in <code>{appDataPath}/cache/images</code>.',
    imageStats: '{count, plural, one {# image} other {# images}} · {size}',
    imagecachelimit: '{size} of {limit}',
    imagecacheconversion: 'AVIF and WebP copies: {state}',
    imagecacheconversionon: 'made as images are viewed',
    imagecacheconversionoff:
      'not available on this server; images are served as they come',
    usersavatars: "Users' Avatars",
    tmdbcache: 'The Movie Database (tmdb)',
    tvdbcache: 'TheTVDB (tvdb)',
    musiccache: 'Music covers and artist pictures',
  }
);

/** Each job's group and its short name there, in the order shown. */
const JOB_GROUPS = {
  groupMedia: {
    'plex-recently-added-scan': 'recentlyAdded',
    'jellyfin-recently-added-scan': 'recentlyAdded',
    'emby-recently-added-scan': 'recentlyAdded',
    'silo-recently-added-scan': 'recentlyAdded',
    'plex-full-scan': 'fullLibrary',
    'jellyfin-full-scan': 'fullLibrary',
    'emby-full-scan': 'fullLibrary',
    'silo-full-scan': 'fullLibrary',
    'silo-history-sync': 'watchHistory',
    'availability-sync': 'availability',
    'plex-watchlist-sync': 'watchlists',
  },
  groupArr: {
    'radarr-scan': 'radarr',
    'sonarr-scan': 'sonarr',
    'download-sync': 'downloads',
    'episode-sync': 'newEpisodes',
    'future-seasons': 'newSeasons',
  },
  groupBackfill: {
    'backfill-scan': 'stuckTitles',
    'backfill-monitor': 'backfillDownloads',
    'download-check': 'downloadCheck',
  },
  groupChecks: {
    'health-watch': 'healthAlerts',
    'notification-reconcile': 'missedNotifications',
    'quality-check': 'qualityProfiles',
    'plex-match-check': 'matchCheck',
    'anime-check': 'animeCheck',
  },
  groupMusic: {
    'music-sync': 'newMusic',
    'music-full-scan': 'fullMusic',
    'playlist-sync': 'playlists',
  },
  groupUsers: {
    'plex-user-import': 'plexUsers',
    'user-access-check': 'userAccess',
  },
  groupUpkeep: {
    'database-maintenance': 'database',
    'image-cache-cleanup': 'imageCleanup',
    'download-sync-reset': 'downloadReset',
    'process-blocklisted-tags': 'blocklistedTags',
    'plex-refresh-token': 'plexToken',
  },
} satisfies Record<string, Partial<Record<JobId, string>>>;

type JobGroup = keyof typeof JOB_GROUPS;

/** The groups that open in place, under More. */
const MORE_GROUPS: JobGroup[] = [
  'groupBackfill',
  'groupChecks',
  'groupMusic',
  'groupUsers',
  'groupUpkeep',
];

const SERVER_NAMES: Record<string, string> = {
  plex: 'Plex',
  jellyfin: 'Jellyfin',
  emby: 'Emby',
  silo: 'Silo',
};

/** The media server a library scan is for. */
const scannedServer = (id: JobId): string | undefined =>
  /^(plex|jellyfin|emby|silo)-(?:recently-added|full)-scan$/.exec(id)?.[1];

interface Job {
  id: JobId;
  name: string;
  type: 'process' | 'command';
  interval: 'seconds' | 'minutes' | 'hours' | 'days' | 'fixed';
  cronSchedule: string;
  /** None while the scheduler has it stopped. */
  nextExecutionTime: string | null;
  running: boolean;
  /** Switched off in its settings (e.g. Anime Check while anime is off). */
  off?: boolean;
}

type JobModalState = {
  isOpen?: boolean;
  job?: Job;
  scheduleDays: number;
  scheduleHours: number;
  scheduleMinutes: number;
  scheduleSeconds: number;
};

type JobModalAction =
  | {
      type: 'set';
      days?: number;
      hours?: number;
      minutes?: number;
      seconds?: number;
    }
  | {
      type: 'close';
    }
  | { type: 'open'; job?: Job };

const jobModalReducer = (
  state: JobModalState,
  action: JobModalAction
): JobModalState => {
  switch (action.type) {
    case 'close':
      return {
        ...state,
        isOpen: false,
      };

    case 'open': {
      // Open on the job's own schedule when it is a choice, so saving unchanged
      // keeps it.
      const saved = (interval: ScheduleInterval) =>
        action.job?.interval === interval
          ? choiceFor(interval, action.job.cronSchedule)
          : undefined;
      return {
        isOpen: true,
        job: action.job,
        scheduleDays: saved('days') ?? 1,
        scheduleHours: saved('hours') ?? 1,
        scheduleMinutes: saved('minutes') ?? 5,
        scheduleSeconds: saved('seconds') ?? 30,
      };
    }

    case 'set':
      return {
        ...state,
        scheduleDays: action.days ?? state.scheduleDays,
        scheduleHours: action.hours ?? state.scheduleHours,
        scheduleMinutes: action.minutes ?? state.scheduleMinutes,
        scheduleSeconds: action.seconds ?? state.scheduleSeconds,
      };
  }
};

/*
 * The schedule in words (every language's, 180 KB) is only shown while
 * editing one, so it loads then. Until it has, or if it can't, the schedule
 * itself shows below.
 */
const loadCronstrue = () => import('cronstrue/i18n');

const SettingsJobs = () => {
  const intl = useIntl();
  const { locale } = useLocale();
  const { addToast } = useToasts();
  const {
    data,
    error,
    mutate: revalidate,
  } = useSWR<Job[]>('/api/v1/settings/jobs', {
    refreshInterval: 5000,
  });
  const { data: appData } = useSWR('/api/v1/status/appdata');
  const { data: cacheData, mutate: cacheRevalidate } = useSWR<CacheResponse>(
    '/api/v1/settings/cache',
    {
      refreshInterval: 10000,
    }
  );

  const [jobModalState, dispatch] = useReducer(jobModalReducer, {
    isOpen: false,
    scheduleDays: 1,
    scheduleHours: 1,
    scheduleMinutes: 5,
    scheduleSeconds: 30,
  });
  const cronstrue = useLazyModule(
    loadCronstrue,
    !!jobModalState.isOpen,
    () => undefined
  )?.default;
  const [isSaving, setIsSaving] = useState(false);

  if (!data && !error) {
    return <LoadingSpinner />;
  }

  const failed = (message: string) =>
    addToast(message, { appearance: 'error', autoDismiss: true });

  const runJob = async (job: Job) => {
    const jobname = intl.formatMessage(messages[job.id] ?? messages.unknownJob);
    try {
      await axios.post(`/api/v1/settings/jobs/${job.id}/run`);
    } catch {
      return failed(intl.formatMessage(messages.jobStartFailed, { jobname }));
    }
    addToast(intl.formatMessage(messages.jobstarted, { jobname }), {
      appearance: 'success',
      autoDismiss: true,
    });
    revalidate();
  };

  const cancelJob = async (job: Job) => {
    const jobname = intl.formatMessage(messages[job.id] ?? messages.unknownJob);
    try {
      await axios.post(`/api/v1/settings/jobs/${job.id}/cancel`);
    } catch {
      return failed(intl.formatMessage(messages.jobCancelFailed, { jobname }));
    }
    addToast(intl.formatMessage(messages.jobcancelled, { jobname }), {
      appearance: 'error',
      autoDismiss: true,
    });
    revalidate();
  };

  const flushCache = async (cache: CacheItem) => {
    try {
      await axios.post(`/api/v1/settings/cache/${cache.id}/flush`);
    } catch {
      return failed(
        intl.formatMessage(messages.cacheFlushFailed, {
          cachename: cache.name,
        })
      );
    }
    addToast(
      intl.formatMessage(messages.cacheflushed, { cachename: cache.name }),
      {
        appearance: 'success',
        autoDismiss: true,
      }
    );
    cacheRevalidate();
  };

  const flushAllCaches = async () => {
    const caches = cacheData?.apiCaches ?? [];
    const results = await Promise.allSettled(
      caches.map((cache) =>
        axios.post(`/api/v1/settings/cache/${cache.id}/flush`)
      )
    );
    cacheRevalidate();
    const notCleared = caches.filter(
      (_, index) => results[index].status === 'rejected'
    );
    if (notCleared.length) {
      return failed(
        intl.formatMessage(messages.cacheFlushFailed, {
          cachename: intl.formatList(notCleared.map((cache) => cache.name)),
        })
      );
    }
    addToast(intl.formatMessage(messages.allCachesFlushed), {
      appearance: 'success',
      autoDismiss: true,
    });
  };

  const clearImages = async () => {
    try {
      await axios.post('/api/v1/settings/cache/images/flush');
    } catch {
      return failed(intl.formatMessage(messages.imagesClearFailed));
    } finally {
      cacheRevalidate();
    }
    addToast(intl.formatMessage(messages.imagesCleared), {
      appearance: 'success',
      autoDismiss: true,
    });
  };

  const flushDnsCache = async (hostname: string) => {
    try {
      await axios.post(`/api/v1/settings/cache/dns/${hostname}/flush`);
    } catch {
      return failed(
        intl.formatMessage(messages.cacheFlushFailed, { cachename: hostname })
      );
    }
    addToast(
      intl.formatMessage(messages.dnscacheflushed, { hostname: hostname }),
      {
        appearance: 'success',
        autoDismiss: true,
      }
    );
    cacheRevalidate();
  };

  const scheduleJob = async () => {
    try {
      const job = jobModalState.job;
      // Jobs with a fixed interval are not editable.
      if (!job || job.interval === 'fixed') throw new Error();
      const schedule = scheduleFor(
        job.interval,
        {
          seconds: jobModalState.scheduleSeconds,
          minutes: jobModalState.scheduleMinutes,
          hours: jobModalState.scheduleHours,
          days: jobModalState.scheduleDays,
        }[job.interval]
      );

      setIsSaving(true);
      await axios.post(`/api/v1/settings/jobs/${job.id}/schedule`, {
        schedule,
      });

      addToast(intl.formatMessage(messages.jobScheduleEditSaved), {
        appearance: 'success',
        autoDismiss: true,
      });

      dispatch({ type: 'close' });
      revalidate();
    } catch {
      addToast(intl.formatMessage(messages.jobScheduleEditFailed), {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const jobs = data ?? [];
  const jobsIn = (group: JobGroup): Job[] => {
    const known = Object.keys(JOB_GROUPS[group]);
    const inGroup = jobs
      .filter((job) => known.includes(job.id))
      .sort((a, b) => known.indexOf(a.id) - known.indexOf(b.id));
    // A job no group names is still shown.
    return group === 'groupUpkeep'
      ? [
          ...inGroup,
          ...jobs.filter(
            (job) => !Object.values(JOB_GROUPS).some((names) => job.id in names)
          ),
        ]
      : inGroup;
  };
  // Scans say whose library they read only when there are several.
  const severalServers =
    new Set(jobs.map((job) => scannedServer(job.id)).filter(Boolean)).size > 1;

  const when = (time: string | number) => (
    <FormattedRelativeTime
      value={Math.floor((new Date(time).getTime() - Date.now()) / 1000)}
      updateIntervalInSeconds={1}
      numeric="auto"
    />
  );

  const jobRow = (group: JobGroup, job: Job) => {
    const names: Partial<Record<JobId, string>> = JOB_GROUPS[group];
    const fullName = intl.formatMessage(
      messages[job.id] ?? messages.unknownJob
    );
    const short = names[job.id];
    const server = severalServers ? scannedServer(job.id) : undefined;
    const next = job.off
      ? intl.formatMessage(messages.jobOff)
      : job.nextExecutionTime
        ? when(job.nextExecutionTime)
        : intl.formatMessage(messages.notScheduled);

    return (
      <SettingsRow
        key={job.id}
        title={
          <span className="flex items-center gap-2">
            {short ? intl.formatMessage(messages[short]) : fullName}
            {job.running && <Spinner className="h-4 w-4 flex-none" />}
          </span>
        }
        description={
          <>
            {server && SERVER_NAMES[server]}
            {job.off ? (
              intl.formatMessage(messages.jobOffTip)
            ) : (
              // At the end of the row where there is room.
              <span className="sm:hidden">
                {server && ' · '}
                {next}
              </span>
            )}
          </>
        }
      >
        <span className="hidden text-[0.8125rem] text-muted sm:inline">
          {next}
        </span>
        {job.running ? (
          <Button
            buttonSize="sm"
            buttonType="danger"
            aria-label={intl.formatMessage(messages.cancelJob, {
              jobname: fullName,
            })}
            onClick={() => cancelJob(job)}
          >
            {intl.formatMessage(globalMessages.cancel)}
          </Button>
        ) : (
          <Button
            buttonSize="sm"
            buttonType="ghost"
            disabled={job.off}
            aria-label={intl.formatMessage(messages.runJob, {
              jobname: fullName,
            })}
            onClick={() => runJob(job)}
          >
            {intl.formatMessage(messages.run)}
          </Button>
        )}
        <RowMenu
          label={intl.formatMessage(messages.jobOptions, {
            jobname: fullName,
          })}
          heading={
            <>
              <div className="font-medium text-strong">{fullName}</div>
              {intl.formatMessage(
                job.type === 'process' ? messages.process : messages.command
              )}
              {' · '}
              <span className="font-mono text-xs">{job.cronSchedule}</span>
            </>
          }
          items={[
            {
              key: 'schedule',
              label: intl.formatMessage(
                job.interval === 'fixed'
                  ? messages.fixedSchedule
                  : messages.editSchedule
              ),
              icon: <PencilIcon />,
              disabled: job.interval === 'fixed',
              onClick: () => dispatch({ type: 'open', job }),
            },
          ]}
        />
      </SettingsRow>
    );
  };

  /** How many jobs a closed group holds, and when the first of them runs. */
  const groupSummary = (group: Job[]): ReactNode => {
    const nextTimes = group
      .filter((job) => !job.off && job.nextExecutionTime)
      .map((job) => new Date(job.nextExecutionTime as string).getTime());
    return (
      <>
        {intl.formatMessage(messages.jobCount, { count: group.length })}
        {group.some((job) => job.running)
          ? ` · ${intl.formatMessage(messages.running)}`
          : nextTimes.length > 0 && (
              <>
                {' · '}
                {intl.formatMessage(messages.nextRun, {
                  when: (
                    <Fragment key="when">
                      {when(Math.min(...nextTimes))}
                    </Fragment>
                  ),
                })}
              </>
            )}
      </>
    );
  };

  const apiCaches = cacheData?.apiCaches ?? [];
  const imageCache = cacheData?.imageCache;
  const dnsCache = cacheData?.dnsCache;
  const dnsEntries = Object.entries(dnsCache?.entries ?? {});

  return (
    <>
      <PageTitle
        title={[
          intl.formatMessage(messages.jobsandcache),
          intl.formatMessage(globalMessages.settings),
        ]}
      />
      <Transition
        as={Fragment}
        enter="transition-opacity duration-300"
        enterFrom="opacity-0"
        enterTo="opacity-100"
        leave="transition-opacity duration-300"
        leaveFrom="opacity-100"
        leaveTo="opacity-0"
        show={jobModalState.isOpen}
      >
        <Modal
          title={intl.formatMessage(messages.editJobSchedule)}
          okText={
            isSaving
              ? intl.formatMessage(globalMessages.saving)
              : intl.formatMessage(globalMessages.save)
          }
          onCancel={() => dispatch({ type: 'close' })}
          okDisabled={isSaving}
          onOk={() => scheduleJob()}
        >
          <div className="section">
            <form className="mb-6">
              <div className="form-row">
                <label className="text-label">
                  {intl.formatMessage(messages.editJobScheduleCurrent)}
                </label>
                <div className="form-input-area mt-2 mb-1">
                  <div>
                    {jobModalState.job &&
                      cronstrue?.toString(jobModalState.job.cronSchedule, {
                        locale,
                      })}
                  </div>
                  <div className="text-sm text-gray-500">
                    {jobModalState.job?.cronSchedule}
                  </div>
                </div>
              </div>
              <div className="form-row">
                <label htmlFor="jobSchedule" className="text-label">
                  {intl.formatMessage(messages.editJobSchedulePrompt)}
                </label>
                <div className="form-input-area">
                  {jobModalState.job?.interval === 'seconds' ? (
                    <select
                      id="jobSchedule"
                      name="jobScheduleSeconds"
                      className="inline"
                      value={jobModalState.scheduleSeconds}
                      onChange={(e) =>
                        dispatch({
                          type: 'set',
                          seconds: Number(e.target.value),
                        })
                      }
                    >
                      {SCHEDULE_CHOICES.seconds.map((v) => (
                        <option value={v} key={`jobScheduleSeconds-${v}`}>
                          {intl.formatMessage(
                            messages.editJobScheduleSelectorSeconds,
                            {
                              jobScheduleSeconds: v,
                            }
                          )}
                        </option>
                      ))}
                    </select>
                  ) : jobModalState.job?.interval === 'minutes' ? (
                    <select
                      id="jobSchedule"
                      name="jobScheduleMinutes"
                      className="inline"
                      value={jobModalState.scheduleMinutes}
                      onChange={(e) =>
                        dispatch({
                          type: 'set',
                          minutes: Number(e.target.value),
                        })
                      }
                    >
                      {SCHEDULE_CHOICES.minutes.map((v) => (
                        <option value={v} key={`jobScheduleMinutes-${v}`}>
                          {intl.formatMessage(
                            messages.editJobScheduleSelectorMinutes,
                            {
                              jobScheduleMinutes: v,
                            }
                          )}
                        </option>
                      ))}
                    </select>
                  ) : jobModalState.job?.interval === 'days' ? (
                    <select
                      id="jobSchedule"
                      name="jobScheduleDays"
                      className="inline"
                      value={jobModalState.scheduleDays}
                      onChange={(e) =>
                        dispatch({
                          type: 'set',
                          days: Number(e.target.value),
                        })
                      }
                    >
                      {SCHEDULE_CHOICES.days.map((v) => (
                        <option value={v} key={`jobScheduleDays-${v}`}>
                          {intl.formatMessage(
                            messages.editJobScheduleSelectorDays,
                            {
                              jobScheduleDays: v,
                            }
                          )}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <select
                      id="jobSchedule"
                      name="jobScheduleHours"
                      className="inline"
                      value={jobModalState.scheduleHours}
                      onChange={(e) =>
                        dispatch({
                          type: 'set',
                          hours: Number(e.target.value),
                        })
                      }
                    >
                      {SCHEDULE_CHOICES.hours.map((v) => (
                        <option value={v} key={`jobScheduleHours-${v}`}>
                          {intl.formatMessage(
                            messages.editJobScheduleSelectorHours,
                            {
                              jobScheduleHours: v,
                            }
                          )}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            </form>
          </div>
        </Modal>
      </Transition>

      <div className="mb-6">
        <h3 className="heading">{intl.formatMessage(messages.jobsandcache)}</h3>
        <p className="description">
          {intl.formatMessage(messages.pageDescription)}
        </p>
      </div>

      {(['groupMedia', 'groupArr'] as const).map((group) => {
        const inGroup = jobsIn(group);
        return (
          inGroup.length > 0 && (
            <SettingsGroup
              key={group}
              title={intl.formatMessage(messages[group])}
            >
              {inGroup.map((job) => jobRow(group, job))}
            </SettingsGroup>
          )
        );
      })}

      {jobs.length > 0 && (
        <SettingsGroup title={intl.formatMessage(messages.groupMore)}>
          {MORE_GROUPS.map((group) => {
            const inGroup = jobsIn(group);
            return (
              inGroup.length > 0 && (
                <SettingsMore
                  key={group}
                  title={intl.formatMessage(messages[group])}
                  description={groupSummary(inGroup)}
                >
                  {inGroup.map((job) => jobRow(group, job))}
                </SettingsMore>
              )
            );
          })}
        </SettingsGroup>
      )}

      {cacheData && (
        <SettingsGroup
          title={intl.formatMessage(messages.cache)}
          description={intl.formatMessage(messages.cacheDescription)}
        >
          <SettingsMore
            title={intl.formatMessage(messages.serviceAnswers)}
            description={intl.formatMessage(messages.serviceAnswersSummary, {
              count: apiCaches.length,
              size: formatBytes(
                apiCaches.reduce(
                  (sum, { stats }) => sum + stats.ksize + stats.vsize,
                  0
                )
              ),
            })}
            end={
              <>
                <Button
                  buttonSize="sm"
                  buttonType="ghost"
                  onClick={() => flushAllCaches()}
                >
                  {intl.formatMessage(messages.clearAll)}
                </Button>
                <OpenRowEnd />
              </>
            }
          >
            {apiCaches.map((cache) => (
              <SettingsRow
                key={cache.id}
                title={cache.name}
                description={intl.formatMessage(messages.cacheStats, {
                  hits: cache.stats.hits,
                  misses: cache.stats.misses,
                  keys: cache.stats.keys,
                  ksize: formatBytes(cache.stats.ksize),
                  vsize: formatBytes(cache.stats.vsize),
                })}
              >
                <Button
                  buttonSize="sm"
                  buttonType="ghost"
                  aria-label={intl.formatMessage(messages.clearCache, {
                    cachename: cache.name,
                  })}
                  onClick={() => flushCache(cache)}
                >
                  {intl.formatMessage(messages.clear)}
                </Button>
              </SettingsRow>
            ))}
          </SettingsMore>

          <SettingsMore
            title={intl.formatMessage(messages.imagecache)}
            description={
              cacheData.imageCacheTotal &&
              intl.formatMessage(messages.imagecachelimit, {
                size: formatBytes(cacheData.imageCacheTotal.size),
                limit: formatBytes(cacheData.imageCacheTotal.limit),
              })
            }
            end={
              <>
                <Button
                  buttonSize="sm"
                  buttonType="ghost"
                  aria-label={intl.formatMessage(messages.clearCache, {
                    cachename: intl.formatMessage(messages.imagecache),
                  })}
                  onClick={() => clearImages()}
                >
                  {intl.formatMessage(messages.clear)}
                </Button>
                <OpenRowEnd />
              </>
            }
          >
            {(
              [
                [messages.tmdbcache, imageCache?.tmdb],
                [messages.tvdbcache, imageCache?.tvdb],
                [messages.usersavatars, imageCache?.avatar],
                [messages.musiccache, imageCache?.music],
              ] as const
            ).map(([name, stats]) => (
              <SettingsRow key={name.id} title={intl.formatMessage(name)}>
                <span className="text-[0.8125rem] text-muted">
                  {intl.formatMessage(messages.imageStats, {
                    count: stats?.imageCount ?? 0,
                    size: formatBytes(stats?.size ?? 0),
                  })}
                </span>
              </SettingsRow>
            ))}
            <div className="space-y-1 px-4 py-3 text-[0.8125rem] wrap-break-word text-muted sm:px-[1.125rem]">
              <p>
                {intl.formatMessage(messages.imagecacheDescription, {
                  code: (msg: ReactNode) => <code key="path">{msg}</code>,
                  appDataPath: appData ? appData.appDataPath : '/app/config',
                })}
              </p>
              {cacheData.imageCacheTotal && (
                <p>
                  {intl.formatMessage(messages.imagecacheconversion, {
                    state: intl.formatMessage(
                      cacheData.imageCacheTotal.conversion
                        ? messages.imagecacheconversionon
                        : messages.imagecacheconversionoff
                    ),
                  })}
                </p>
              )}
            </div>
          </SettingsMore>

          {dnsCache && (
            <SettingsMore
              title={intl.formatMessage(messages.dnsCache)}
              description={intl.formatMessage(messages.dnsCacheSummary, {
                count: dnsEntries.length,
                rate: intl.formatNumber(dnsCache.stats.hitRate, {
                  style: 'percent',
                  maximumFractionDigits: 0,
                }),
              })}
            >
              <SettingsRow
                title={intl.formatMessage(messages.dnsCacheGlobalStats)}
                description={Object.entries(dnsCache.stats)
                  .filter(([statName]) => statName !== 'cacheMaxEntries')
                  .map(
                    ([statName, statValue]) =>
                      `${
                        messages[statName]
                          ? intl.formatMessage(messages[statName])
                          : statName
                      }: ${
                        statName === 'hitRate'
                          ? intl.formatNumber(statValue, {
                              style: 'percent',
                              maximumFractionDigits: 2,
                            })
                          : intl.formatNumber(statValue)
                      }`
                  )
                  .join(' · ')}
              />
              {dnsEntries.length === 0 && (
                <SettingsRow
                  title={intl.formatMessage(messages.dnsNoCacheEntries)}
                />
              )}
              {dnsEntries.map(([hostname, entry]) => (
                <SettingsRow
                  key={hostname}
                  title={hostname}
                  description={intl.formatMessage(messages.dnsEntry, {
                    address: entry.activeAddress,
                    hits: entry.hits,
                    misses: entry.misses,
                    when: (
                      // When it was looked up, in the reader's language.
                      <FormattedRelativeTime
                        key="when"
                        value={-Math.floor(entry.age / 1000)}
                        updateIntervalInSeconds={1}
                        numeric="auto"
                      />
                    ),
                  })}
                >
                  <Button
                    buttonSize="sm"
                    buttonType="ghost"
                    aria-label={intl.formatMessage(messages.clearCache, {
                      cachename: hostname,
                    })}
                    onClick={() => flushDnsCache(hostname)}
                  >
                    {intl.formatMessage(messages.clear)}
                  </Button>
                </SettingsRow>
              ))}
            </SettingsMore>
          )}
        </SettingsGroup>
      )}
    </>
  );
};

export default SettingsJobs;
