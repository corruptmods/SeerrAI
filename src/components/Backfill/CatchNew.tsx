import { AiSearchingBadge } from '@app/components/Backfill/shared';
import defineMessages from '@app/utils/defineMessages';
import { BoltIcon } from '@heroicons/react/24/outline';
import axios from 'axios';
import Link from 'next/link';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Backfill.CatchNew', {
  catchNew: 'Catch new episodes',
  followSettings: 'Follow Settings',
  on: 'On',
  off: 'Off',
  turnedOff:
    'Catch New Episodes is off in <SettingsLink>Settings → Backfill</SettingsLink>.',
  saveFailed: 'Could not be changed.',
  stageWaiting: 'Waiting',
  stageDownloading: 'Downloading',
  stageAgent: 'AI fetching',
  stageDone: 'In the library',
  stageStopped: 'Stopped',
});

interface CatchNewState {
  enabled: boolean;
  mode: 'on' | 'off' | null;
  on: boolean;
  why: string;
  episodes: {
    episodeId: number;
    label: string;
    airedAt: string;
    stage: 'waiting' | 'downloading' | 'agent' | 'done' | 'stopped';
    note: string;
    nextAt: string | null;
    runId: number | null;
  }[];
}

const stageClass: Record<CatchNewState['episodes'][number]['stage'], string> = {
  waiting: 'text-gray-400',
  downloading: 'text-indigo-300 light:text-accent-text',
  agent: 'text-indigo-300 light:text-accent-text',
  done: 'text-green-400 light:text-success-text',
  stopped: 'text-yellow-300 light:text-warning-text',
};

/**
 * Admin box on a show's page: whether Catch New Episodes covers it, a
 * choice of on, off or following Settings, and each new episode it follows.
 */
const CatchNewForShow = ({
  serverId,
  seriesId,
  tmdbId,
  title,
}: {
  serverId: number;
  seriesId: number;
  tmdbId: number;
  title: string;
}) => {
  const intl = useIntl();
  const url = `/api/v1/backfill/catch-new/${serverId}/${seriesId}?tmdbId=${tmdbId}`;
  const { data, mutate } = useSWR<CatchNewState>(url, {
    refreshInterval: (latest) =>
      latest?.episodes.some((e) => !['done', 'stopped'].includes(e.stage))
        ? 60_000
        : 0,
  });
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!data) return null;

  const choose = async (value: string) => {
    setSaving(true);
    setFailed(false);
    try {
      const next = await axios.put<CatchNewState>(
        `/api/v1/backfill/catch-new/${serverId}/${seriesId}`,
        { mode: value === '' ? null : value, title, tmdbId }
      );
      await mutate(next.data, { revalidate: false });
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  const stageLabel = {
    waiting: messages.stageWaiting,
    downloading: messages.stageDownloading,
    agent: messages.stageAgent,
    done: messages.stageDone,
    stopped: messages.stageStopped,
  } as const;

  return (
    <section className="mb-6 overflow-hidden rounded-lg bg-gray-800 ring-1 ring-gray-700">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <label
          htmlFor="catch-new-mode"
          className="flex items-center gap-2 font-semibold text-strong"
        >
          <BoltIcon className="h-5 w-5 text-gray-400" />
          {intl.formatMessage(messages.catchNew)}
        </label>
        <select
          id="catch-new-mode"
          className="short w-auto! flex-none"
          value={data.mode ?? ''}
          disabled={saving}
          onChange={(e) => void choose(e.target.value)}
        >
          <option value="">
            {intl.formatMessage(messages.followSettings)}
          </option>
          <option value="on">{intl.formatMessage(messages.on)}</option>
          <option value="off">{intl.formatMessage(messages.off)}</option>
        </select>
      </div>
      <div className="space-y-2 border-t border-gray-700 px-4 py-3 text-sm">
        {data.enabled ? (
          <div className={data.on ? 'text-gray-300' : 'text-gray-400'}>
            {data.why}
          </div>
        ) : (
          <div className="text-yellow-300 light:text-warning-text">
            {intl.formatMessage(messages.turnedOff, {
              SettingsLink: (msg: React.ReactNode) => (
                <Link
                  href="/settings/backfill"
                  className="text-indigo-400 hover:underline light:text-accent-text"
                >
                  {msg}
                </Link>
              ),
            })}
          </div>
        )}
        {failed && (
          <div className="text-red-400 light:text-danger-text">
            {intl.formatMessage(messages.saveFailed)}
          </div>
        )}
        {data.episodes.length > 0 && (
          <ul className="space-y-1">
            {[...data.episodes].reverse().map((episode) => (
              <li
                key={episode.episodeId}
                className="flex flex-wrap items-center gap-x-2 gap-y-1"
              >
                <span className="font-medium text-strong tabular-nums">
                  {episode.label}:
                </span>
                <span className="min-w-0 [overflow-wrap:anywhere] text-gray-300">
                  {episode.note}
                </span>
                {episode.stage === 'agent' && episode.runId ? (
                  <AiSearchingBadge runId={episode.runId} />
                ) : (
                  <span className={`text-xs ${stageClass[episode.stage]}`}>
                    {intl.formatMessage(stageLabel[episode.stage])}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};

export default CatchNewForShow;
