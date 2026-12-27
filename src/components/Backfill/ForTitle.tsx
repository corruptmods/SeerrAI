import CancelJob from '@app/components/Backfill/CancelJob';
import {
  AiSearchingBadge,
  JobStatusBadge,
  ProgressBar,
  SeriesStatusBadge,
  formatBytes,
  formatDuration,
  jobStage,
} from '@app/components/Backfill/shared';
import type { TitleKind, TitleLookup } from '@app/components/Backfill/types';
import Button from '@app/components/Common/Button';
import defineMessages from '@app/utils/defineMessages';
import { DocumentMagnifyingGlassIcon } from '@heroicons/react/24/outline';
import Link from 'next/link';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Backfill.ForTitle', {
  backfill: 'Backfill',
  open: 'Open in Backfill',
  review: 'Review the pack',
  missingCount: '{count} missing',
  belowCutoff: '{count} below cutoff',
  movieMissing: 'The movie is missing',
  movieBelowCutoff: 'The file is below the cutoff',
  nothingMissing: 'Nothing missing',
  waiting:
    '{count, plural, one {A pack waits} other {# packs wait}} for approval',
  downloads: '{count, plural, one {# download} other {# downloads}}',
  left: '{size} left · {speed}/s',
  eta: '{time} left',
});

export interface ForTitleTarget {
  kind: TitleKind;
  serverId: number;
  arrId: number;
}

/**
 * Backfill's record for a title, or undefined when not followed. SWR shares
 * the request between the button and the box; polls while downloading.
 */
export const useBackfillForTitle = (
  /** TMDB id, or MusicBrainz id for an album. */
  id: number | string,
  target: ForTitleTarget | undefined
): TitleLookup | undefined => {
  const { data } = useSWR<TitleLookup[]>(
    target
      ? `/api/v1/backfill/lookup?${
          target.kind === 'album' ? 'mbIds' : 'tmdbIds'
        }=${encodeURIComponent(id)}&all=true`
      : null,
    {
      refreshInterval: (latest) =>
        latest?.some((row) =>
          (row.jobs ?? []).some((j) => j.status === 'downloading')
        )
          ? 3000
          : latest?.some(
                (row) =>
                  row.jobs?.length ||
                  row.status === 'searching' ||
                  row.workingRunId
              )
            ? 8000
            : 0,
    }
  );
  if (!target) {
    return undefined;
  }
  const rows = (data ?? []).filter((row) => row.kind === target.kind);
  return (
    rows.find(
      (row) => row.serverId === target.serverId && row.arrId === target.arrId
    ) ?? rows[0]
  );
};

/**
 * Admin box on a title's page: Backfill status, running downloads and a link
 * to its Backfill page. Hidden when not followed, or done with nothing running.
 */
const BackfillForTitle = ({
  id,
  target,
}: {
  /** TMDB id, or MusicBrainz id for an album. */
  id: number | string;
  target: ForTitleTarget;
}) => {
  const intl = useIntl();
  const tracked = useBackfillForTitle(id, target);
  const jobs = tracked?.jobs ?? [];
  if (
    !tracked ||
    (tracked.status === 'done' && !jobs.length && !tracked.workingRunId)
  ) {
    return null;
  }

  const gap =
    tracked.kind === 'movie'
      ? tracked.missing
        ? intl.formatMessage(messages.movieMissing)
        : tracked.belowCutoff
          ? intl.formatMessage(messages.movieBelowCutoff)
          : intl.formatMessage(messages.nothingMissing)
      : [
          tracked.missing
            ? intl.formatMessage(messages.missingCount, {
                count: tracked.missing,
              })
            : '',
          tracked.belowCutoff
            ? intl.formatMessage(messages.belowCutoff, {
                count: tracked.belowCutoff,
              })
            : '',
        ]
          .filter(Boolean)
          .join(' · ') || intl.formatMessage(messages.nothingMissing);

  return (
    <section className="mb-6 overflow-hidden rounded-lg border border-subtle bg-page shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b border-gray-700 px-4 py-3">
        <h3 className="flex items-center gap-2 font-semibold text-strong">
          <DocumentMagnifyingGlassIcon className="h-5 w-5 text-gray-400" />
          {intl.formatMessage(messages.backfill)}
        </h3>
        {/* A running agent overrides Backfill's last search result. */}
        {tracked.workingRunId ? (
          <AiSearchingBadge runId={tracked.workingRunId} />
        ) : (
          <SeriesStatusBadge status={tracked.status} />
        )}
      </div>
      <div className="space-y-3 p-4">
        <div className="text-sm text-gray-300">
          {gap}
          {jobs.length > 0 &&
            ` · ${intl.formatMessage(messages.downloads, {
              count: jobs.length,
            })}`}
        </div>
        {tracked.readyCount > 0 && (
          <div className="text-sm text-yellow-300 light:text-warning-text">
            {intl.formatMessage(messages.waiting, {
              count: tracked.readyCount,
            })}
          </div>
        )}
        {jobs.length > 0 && (
          <ul className="-mx-2 space-y-1 max-h-96 overflow-y-auto overscroll-contain">
            {jobs.map((job) => (
              <li key={job.id}>
                <Link
                  href={`/backfill/jobs/${job.id}`}
                  className="block rounded-md px-2 py-2 hover:bg-gray-700/40"
                >
                  <div className="flex items-start justify-between gap-2">
                    {/* Two lines so the episode shows when narrow. */}
                    <div className="min-w-0 text-sm [overflow-wrap:anywhere] text-strong sm:line-clamp-2">
                      {job.title}
                    </div>
                    <span className="shrink-0">
                      <JobStatusBadge
                        status={job.status}
                        progress={job.progress}
                        kind={tracked.kind}
                      />
                    </span>
                  </div>
                  <div className="mt-1.5">
                    <ProgressBar value={job.progress} />
                  </div>
                  <div className="mt-1 flex justify-between gap-2 text-xs text-gray-400">
                    <span className="min-w-0">
                      {job.status === 'downloading' && job.progress < 100
                        ? intl.formatMessage(messages.left, {
                            size: formatBytes(job.sizeLeft),
                            speed: formatBytes(job.speed),
                          })
                        : jobStage(intl, job)}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {job.secondsLeft
                        ? intl.formatMessage(messages.eta, {
                            time: formatDuration(intl, job.secondsLeft),
                          })
                        : `${job.progress}%`}
                    </span>
                  </div>
                </Link>
                <div className="px-2 pb-1 text-right">
                  <CancelJob
                    job={job}
                    series={tracked.kind === 'series'}
                    small
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
        <Link href={`/backfill/series/${tracked.id}`} passHref legacyBehavior>
          <Button
            as="a"
            buttonSize="sm"
            buttonType={tracked.readyCount ? 'primary' : 'default'}
            className="w-full"
          >
            <span>
              {intl.formatMessage(
                tracked.readyCount ? messages.review : messages.open
              )}
            </span>
          </Button>
        </Link>
      </div>
    </section>
  );
};

export default BackfillForTitle;
