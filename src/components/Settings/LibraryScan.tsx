import Button from '@app/components/Common/Button';
import { SettingsGroup } from '@app/components/Common/SettingsCards';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { MagnifyingGlassIcon, XMarkIcon } from '@heroicons/react/24/solid';
import axios from 'axios';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Settings', {
  manualscan: 'Manual Library Scan',
  manualscanDescription:
    'Runs once a day; recently added items are checked more often. Do a full scan after first setup.',
  notrunning: 'Not Running',
  scanProgress: '{progress} of {total}',
  currentlibrary: 'Current Library: {name}',
  librariesRemaining: 'Libraries Remaining: {count}',
  startscan: 'Start Scan',
  cancelscan: 'Cancel Scan',
});

interface ScanStatus {
  running: boolean;
  progress: number;
  total: number;
  currentLibrary?: { id: string; name: string };
  libraries: { id: string }[];
}

interface LibraryScanProps {
  /** The server's settings, e.g. /api/v1/settings/plex. */
  endpoint: string;
  disabled?: boolean;
}

/** A media server's full scan: how far along it is, and start or stop it. */
const LibraryScan = ({ endpoint, disabled }: LibraryScanProps) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { data, mutate } = useSWR<ScanStatus>(`${endpoint}/sync`, {
    refreshInterval: (latest) => (latest?.running ? 1000 : 10000),
  });

  const change = async (body: { start?: true; cancel?: true }) => {
    try {
      await axios.post(`${endpoint}/sync`, body);
    } catch {
      addToast(intl.formatMessage(globalMessages.error), {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      void mutate();
    }
  };

  const running = !!data?.running;
  const current = data?.currentLibrary;
  const remaining = current
    ? data.libraries.length -
      1 -
      data.libraries.findIndex((library) => library.id === current.id)
    : 0;

  return (
    <SettingsGroup
      title={intl.formatMessage(messages.manualscan)}
      description={intl.formatMessage(messages.manualscanDescription)}
    >
      <div
        className={`settings-row ${running ? 'flex-wrap sm:flex-nowrap' : ''}`}
      >
        <div
          className={`min-w-0 flex-1 ${running ? 'basis-full sm:basis-0' : ''}`}
        >
          <div className="flex flex-wrap justify-between gap-x-4 text-[0.8125rem] text-muted">
            <span className="min-w-0 break-words">
              {running && current
                ? [
                    intl.formatMessage(messages.currentlibrary, {
                      name: current.name,
                    }),
                    intl.formatMessage(messages.librariesRemaining, {
                      count: remaining,
                    }),
                  ].join(' · ')
                : !running && intl.formatMessage(messages.notrunning)}
            </span>
            {running && data.total > 0 && (
              <span>
                {intl.formatMessage(messages.scanProgress, {
                  progress: data.progress,
                  total: data.total,
                })}
              </span>
            )}
          </div>
          {running && (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-field">
              <div
                className="h-full rounded-full bg-accent transition-all duration-200 ease-in-out"
                style={{
                  width: `${
                    data.total > 0
                      ? Math.min(
                          100,
                          Math.round((data.progress / data.total) * 100)
                        )
                      : 0
                  }%`,
                }}
              />
            </div>
          )}
        </div>
        {running ? (
          <Button
            buttonSize="sm"
            buttonType="danger"
            onClick={() => void change({ cancel: true })}
          >
            <XMarkIcon />
            <span>{intl.formatMessage(messages.cancelscan)}</span>
          </Button>
        ) : (
          <Button
            buttonSize="sm"
            buttonType="ghost"
            disabled={disabled}
            onClick={() => void change({ start: true })}
          >
            <MagnifyingGlassIcon />
            <span>{intl.formatMessage(messages.startscan)}</span>
          </Button>
        )}
      </div>
    </SettingsGroup>
  );
};

export default LibraryScan;
