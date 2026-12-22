import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import SaveBar from '@app/components/Common/SaveBar';
import {
  SettingsGroup,
  SettingsMore,
  SettingsRow,
} from '@app/components/Common/SettingsCards';
import {
  formatDates,
  formatDay,
  seasonName,
} from '@app/components/Seasonal/messages';
import OpenRowEnd from '@app/components/Settings/OpenRowEnd';
import { useTheme } from '@app/context/ThemeContext';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { SEASON_LOOKS } from '@app/utils/theme/seasons';
import {
  ArrowDownOnSquareIcon,
  ArrowPathIcon,
} from '@heroicons/react/24/outline';
import type { SeasonId, SeasonsSettings } from '@server/lib/seasons';
import {
  SEASON_DEFAULTS,
  SEASON_IDS,
  isMovingSeason,
  upcomingDates,
} from '@server/lib/seasons';
import axios from 'axios';
import { useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR, { useSWRConfig } from 'swr';

const messages = defineMessages('components.Seasonal.SettingsSeasons', {
  seasons: 'Seasonal themes',
  description:
    'Choose which seasonal themes run, and when. Anyone can turn them off for themselves.',
  onByDefault: 'On by default',
  offByDefault: 'Off by default',
  movingDates: 'Dates worked out each year',
  showingNow: 'On now, until {date}',
  next: 'Next: {dates}',
  noDates:
    'Its dates aren’t known for later years. Set them yourself to keep it running.',
  from: 'Starts',
  to: 'Ends',
  dates: 'Dates',
  starts: '{season} starts',
  ends: '{season} ends',
  day: 'Day',
  month: 'Month',
  setDates: 'Set the Dates',
  workOut: 'Work Them Out Each Year',
  saved: 'Seasonal themes saved.',
  failed: 'Something went wrong while saving.',
  loadFailed: 'The seasonal themes could not be loaded.',
});

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Day and month pickers for an 'MM-DD' value. */
const DayPicker = ({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) => {
  const intl = useIntl();
  const month = Number(value.slice(0, 2));
  const day = Number(value.slice(3));
  const set = (newMonth: number, newDay: number) =>
    onChange(
      `${String(newMonth).padStart(2, '0')}-${String(
        // Clamp to the month's last day.
        Math.min(newDay, DAYS_IN_MONTH[newMonth - 1])
      ).padStart(2, '0')}`
    );
  return (
    <fieldset className="flex items-center gap-1.5">
      <legend className="sr-only">{label}</legend>
      <select
        aria-label={`${label}: ${intl.formatMessage(messages.day)}`}
        value={day}
        onChange={(e) => set(month, Number(e.target.value))}
        className="w-auto! py-1.5! pl-2.5! text-sm"
      >
        {Array.from({ length: DAYS_IN_MONTH[month - 1] }, (_, i) => (
          <option key={i + 1} value={i + 1}>
            {i + 1}
          </option>
        ))}
      </select>
      <select
        aria-label={`${label}: ${intl.formatMessage(messages.month)}`}
        value={month}
        onChange={(e) => set(Number(e.target.value), day)}
        className="w-auto! min-w-[5.5rem] py-1.5! pl-2.5! text-sm"
      >
        {DAYS_IN_MONTH.map((_, i) => (
          <option key={i + 1} value={i + 1}>
            {intl.formatDate(new Date(2000, i, 1), { month: 'short' })}
          </option>
        ))}
      </select>
    </fieldset>
  );
};

/** One season's toggle and dates. */
const SeasonRow = ({
  id,
  setting,
  today,
  showingUntil,
  onChange,
}: {
  id: SeasonId;
  setting: SeasonsSettings[SeasonId];
  today: string;
  showingUntil?: string;
  onChange: (setting: SeasonsSettings[SeasonId]) => void;
}) => {
  const intl = useIntl();
  const name = seasonName(intl, id);
  const moving = isMovingSeason(id);
  const byHand = !!(setting.start && setting.end);
  const dates = upcomingDates({ id, ...setting }, today);

  const note = showingUntil
    ? intl.formatMessage(messages.showingNow, {
        date: formatDay(intl, showingUntil),
      })
    : dates
      ? intl.formatMessage(messages.next, { dates: formatDates(intl, dates) })
      : intl.formatMessage(messages.noDates);

  return (
    <SettingsMore
      title={name}
      icon={
        <span
          aria-hidden="true"
          className="h-3 w-3 flex-none rounded-full"
          style={{ backgroundColor: SEASON_LOOKS[id].accent.fill }}
        />
      }
      description={`${
        moving && !byHand
          ? intl.formatMessage(messages.movingDates)
          : intl.formatMessage(
              SEASON_DEFAULTS[id].enabled
                ? messages.onByDefault
                : messages.offByDefault
            )
      } · ${note}`}
      end={
        <>
          <input
            type="checkbox"
            aria-label={name}
            checked={setting.enabled}
            onChange={(e) =>
              onChange({ ...setting, enabled: e.target.checked })
            }
          />
          <OpenRowEnd />
        </>
      }
    >
      {byHand ? (
        <>
          <SettingsRow title={intl.formatMessage(messages.from)}>
            <DayPicker
              label={intl.formatMessage(messages.starts, { season: name })}
              value={setting.start as string}
              onChange={(start) => onChange({ ...setting, start })}
            />
          </SettingsRow>
          <SettingsRow title={intl.formatMessage(messages.to)}>
            <DayPicker
              label={intl.formatMessage(messages.ends, { season: name })}
              value={setting.end as string}
              onChange={(end) => onChange({ ...setting, end })}
            />
          </SettingsRow>
          {moving && (
            <SettingsRow title={intl.formatMessage(messages.dates)}>
              <Button
                type="button"
                buttonSize="sm"
                buttonType="ghost"
                onClick={() => onChange({ enabled: setting.enabled })}
              >
                {intl.formatMessage(messages.workOut)}
              </Button>
            </SettingsRow>
          )}
        </>
      ) : (
        <SettingsRow
          title={intl.formatMessage(messages.dates)}
          description={intl.formatMessage(messages.movingDates)}
        >
          <Button
            type="button"
            buttonSize="sm"
            buttonType="ghost"
            onClick={() => {
              // Start from its next known dates.
              onChange({
                enabled: setting.enabled,
                start: dates?.start.slice(5) ?? '01-01',
                end: dates?.end.slice(5) ?? '01-07',
              });
            }}
          >
            {intl.formatMessage(messages.setDates)}
          </Button>
        </SettingsRow>
      )}
    </SettingsMore>
  );
};

/**
 * Settings → Appearance → Seasonal themes: which seasons run and when. Lunar
 * New Year's dates come from a table (server/lib/seasons) unless set by hand.
 */
const SettingsSeasons = () => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { mutate: globalMutate } = useSWRConfig();
  const { today, current } = useTheme();
  const { data, error, mutate } = useSWR<{ seasons: SeasonsSettings }>(
    '/api/v1/settings/appearance/seasons'
  );
  const [seasons, setSeasons] = useState<SeasonsSettings>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) {
      setSeasons(data.seasons);
    }
  }, [data]);

  const save = async () => {
    if (!seasons) {
      return;
    }
    setSaving(true);
    try {
      const response = await axios.post<{ seasons: SeasonsSettings }>(
        '/api/v1/settings/appearance/seasons',
        { seasons }
      );
      await mutate(response.data, { revalidate: false });
      // Pages read seasons from the public settings.
      await globalMutate('/api/v1/settings/public');
      addToast(intl.formatMessage(messages.saved), {
        appearance: 'success',
        autoDismiss: true,
      });
    } catch {
      addToast(intl.formatMessage(messages.failed), {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="settings-seasons" className="mt-10">
      <SettingsGroup
        title={
          <span id="settings-seasons">
            {intl.formatMessage(messages.seasons)}
          </span>
        }
        description={intl.formatMessage(messages.description)}
      >
        {seasons ? (
          SEASON_IDS.map((id) => (
            <SeasonRow
              key={id}
              id={id}
              setting={seasons[id]}
              today={today}
              showingUntil={current?.id === id ? current.end : undefined}
              onChange={(setting) => setSeasons({ ...seasons, [id]: setting })}
            />
          ))
        ) : error ? (
          <SettingsRow title={intl.formatMessage(messages.loadFailed)}>
            <Button buttonSize="sm" onClick={() => mutate()}>
              <ArrowPathIcon />
              <span>{intl.formatMessage(globalMessages.retry)}</span>
            </Button>
          </SettingsRow>
        ) : (
          <LoadingSpinner />
        )}
      </SettingsGroup>
      {seasons && (
        <SaveBar
          dirty={JSON.stringify(seasons) !== JSON.stringify(data?.seasons)}
        >
          <div className="flex justify-end">
            <Button
              buttonType="primary"
              type="button"
              disabled={saving}
              onClick={save}
            >
              <ArrowDownOnSquareIcon />
              <span>
                {saving
                  ? intl.formatMessage(globalMessages.saving)
                  : intl.formatMessage(globalMessages.save)}
              </span>
            </Button>
          </div>
        </SaveBar>
      )}
    </section>
  );
};

export default SettingsSeasons;
