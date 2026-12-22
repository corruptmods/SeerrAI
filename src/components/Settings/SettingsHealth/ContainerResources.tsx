import AreaChart from '@app/components/Common/AreaChart';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSwitcher,
} from '@app/components/Common/SettingsCards';
import defineMessages from '@app/utils/defineMessages';
import type {
  ResourceHistory,
  ResourcePoint,
} from '@server/lib/containerResources';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages(
  'components.Settings.SettingsHealth.ContainerResources',
  {
    title: 'Seerr AI container',
    cpu: 'CPU',
    memory: 'Memory',
    ofCores: 'of {cores, plural, one {# CPU} other {# CPUs}}',
    ofLimit: 'of {limit} limit',
    noLimit: 'no limit set · {total} on this machine',
    measuring: 'measuring',
    processes: 'Processes',
    nodeMemory: 'Node.js',
    uptime: 'Up for',
    upDays: '{days}d {hours}h',
    upHours: '{hours}h {minutes}m',
    upMinutes: '{minutes}m',
    lastHour: 'Last hour',
    lastDay: 'Last 24 hours',
    notContainer:
      'Not running in a container, so only Seerr AI’s own process is shown.',
    cpuChart: 'CPU use over time',
    memoryChart: 'Memory use over time',
    limit: 'limit',
    range: 'Time shown',
  }
);

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;

/** A round top for the memory scale: the limit, or room above the peak. */
const memoryScale = (points: ResourcePoint[], limit: number | null) => {
  if (limit) {
    return limit;
  }
  const peak = Math.max(0, ...points.map((p) => p.memory ?? 0));
  const target = Math.max(256 * MiB, peak * 1.25);
  const step = target > 2 * GiB ? GiB : 256 * MiB;
  return Math.ceil(target / step) * step;
};

const ContainerResources = () => {
  const intl = useIntl();
  const [range, setRange] = useState<'hour' | 'day'>('hour');
  const { data } = useSWR<ResourceHistory>(
    '/api/v1/settings/health/resources',
    { refreshInterval: 15 * 1000, revalidateOnFocus: true }
  );

  if (!data) {
    return null;
  }

  // Units in the reader's own language, as the browser writes them.
  const bytes = (value: number) =>
    value >= GiB
      ? intl.formatNumber(value / GiB, {
          style: 'unit',
          unit: 'gigabyte',
          maximumFractionDigits: 1,
        })
      : intl.formatNumber(value / MiB, {
          style: 'unit',
          unit: 'megabyte',
          maximumFractionDigits: 0,
        });
  const percent = (value: number) =>
    intl.formatNumber(value, {
      style: 'unit',
      unit: 'percent',
      maximumFractionDigits: value < 10 ? 1 : 0,
    });
  const time = (t: number) =>
    range === 'hour'
      ? intl.formatTime(t, { hour: 'numeric', minute: '2-digit' })
      : intl.formatDate(t, {
          weekday: 'short',
          hour: 'numeric',
          minute: '2-digit',
        });
  const duration = (seconds: number) => {
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return days
      ? intl.formatMessage(messages.upDays, { days, hours })
      : hours
        ? intl.formatMessage(messages.upHours, { hours, minutes })
        : intl.formatMessage(messages.upMinutes, { minutes });
  };

  const { current } = data;
  const points = range === 'hour' ? data.recent : data.day;
  const memoryMax = memoryScale(points, current.memory?.limit ?? null);

  return (
    <SettingsGroup
      title={intl.formatMessage(messages.title)}
      description={
        current.inContainer
          ? undefined
          : intl.formatMessage(messages.notContainer)
      }
      action={
        current.inContainer && (
          <SettingsSwitcher
            label={intl.formatMessage(messages.range)}
            choices={[
              { value: 'hour', label: intl.formatMessage(messages.lastHour) },
              { value: 'day', label: intl.formatMessage(messages.lastDay) },
            ]}
            value={range}
            onChange={setRange}
          />
        )
      }
    >
      {current.inContainer && (
        <div className="grid md:grid-cols-2">
          <div className="min-w-0 p-4 sm:px-[1.125rem]">
            <div className="text-[0.8125rem] text-muted">
              {intl.formatMessage(messages.cpu)}
            </div>
            <div className="mb-3 flex flex-wrap items-baseline gap-x-2">
              <span className="text-2xl font-semibold text-strong">
                {current.cpu?.percent == null
                  ? intl.formatMessage(messages.measuring)
                  : percent(current.cpu.percent)}
              </span>
              <span className="text-[0.8125rem] text-muted">
                {intl.formatMessage(messages.ofCores, {
                  cores: current.cpu?.cores ?? 0,
                })}
              </span>
            </div>
            <AreaChart
              label={intl.formatMessage(messages.cpuChart)}
              points={points.map((p) => ({ t: p.t, v: p.cpu }))}
              max={100}
              formatValue={percent}
              formatTime={time}
            />
          </div>

          <div className="min-w-0 border-subtle/70 p-4 max-md:border-t sm:px-[1.125rem] md:border-l">
            <div className="text-[0.8125rem] text-muted">
              {intl.formatMessage(messages.memory)}
            </div>
            <div className="mb-3 flex flex-wrap items-baseline gap-x-2">
              <span className="text-2xl font-semibold text-strong">
                {current.memory ? bytes(current.memory.used) : '–'}
              </span>
              {current.memory && (
                <span className="text-[0.8125rem] text-muted">
                  {current.memory.limit
                    ? intl.formatMessage(messages.ofLimit, {
                        limit: bytes(current.memory.limit),
                      })
                    : intl.formatMessage(messages.noLimit, {
                        total: bytes(current.memory.hostTotal),
                      })}
                </span>
              )}
            </div>
            <AreaChart
              label={intl.formatMessage(messages.memoryChart)}
              points={points.map((p) => ({ t: p.t, v: p.memory }))}
              max={memoryMax}
              reference={
                current.memory?.limit
                  ? {
                      value: current.memory.limit,
                      label: intl.formatMessage(messages.limit),
                    }
                  : undefined
              }
              formatValue={bytes}
              formatTime={time}
            />
          </div>
        </div>
      )}

      {(
        [
          [
            messages.processes,
            current.processes && intl.formatNumber(current.processes.current),
          ],
          [messages.nodeMemory, bytes(current.node.rss)],
          [messages.uptime, duration(current.uptimeSeconds)],
        ] as const
      ).map(
        ([name, value]) =>
          value && (
            <SettingsRow key={name.id} title={intl.formatMessage(name)}>
              <span className="text-[0.8125rem] text-muted">{value}</span>
            </SettingsRow>
          )
      )}
    </SettingsGroup>
  );
};

export default ContainerResources;
