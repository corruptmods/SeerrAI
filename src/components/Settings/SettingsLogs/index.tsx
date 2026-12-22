import LogExplain from '@app/components/Ai/LogExplain';
import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import Modal from '@app/components/Common/Modal';
import PageTitle from '@app/components/Common/PageTitle';
import { SettingsState } from '@app/components/Common/SettingsCards';
import Tooltip from '@app/components/Common/Tooltip';
import useDebouncedState from '@app/hooks/useDebouncedState';
import { encodeURIExtraParams } from '@app/hooks/useDiscover';
import useToasts from '@app/hooks/useToasts';
import { useUpdateQueryParams } from '@app/hooks/useUpdateQueryParams';
import globalMessages from '@app/i18n/globalMessages';
import ErrorPage from '@app/pages/_error';
import defineMessages from '@app/utils/defineMessages';
import { Transition } from '@headlessui/react';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ClipboardDocumentIcon,
  DocumentMagnifyingGlassIcon,
  MagnifyingGlassIcon,
  PauseIcon,
  PlayIcon,
} from '@heroicons/react/24/solid';
import type {
  LogMessage,
  LogsResultsResponse,
} from '@server/interfaces/api/settingsInterfaces';
import copy from 'copy-to-clipboard';
import { useRouter } from 'next/router';
import { Fragment, useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Settings.SettingsLogs', {
  pagination: 'Pagination',
  logs: 'Logs',
  viewLogs: 'What Seerr AI did, newest first.',
  logsDescription:
    'You can also view these logs directly via <code>stdout</code>, or in <code>{appDataPath}/logs/seerr.log</code>.',
  time: 'Timestamp',
  level: 'Severity',
  label: 'Label',
  message: 'Message',
  filterDebug: 'Debug',
  filterInfo: 'Info',
  filterWarn: 'Warning',
  filterError: 'Error',
  showall: 'Show All Logs',
  pauseLogs: 'Pause',
  resumeLogs: 'Resume',
  copyToClipboard: 'Copy to Clipboard',
  logDetails: 'Log Details',
  extraData: 'Additional Data',
  copiedLogMessage: 'Copied log message to clipboard.',
  viewdetails: 'View Details',
});

const LEVELS = {
  debug: { tone: 'off', name: messages.filterDebug },
  info: { tone: 'good', name: messages.filterInfo },
  warn: { tone: 'warning', name: messages.filterWarn },
  error: { tone: 'bad', name: messages.filterError },
} as const;

/** How serious an entry is, as a coloured word. */
const LogLevel = ({ level }: { level: string }) => {
  const intl = useIntl();
  const known = LEVELS[level as keyof typeof LEVELS];
  return (
    <SettingsState tone={known?.tone ?? 'off'}>
      {known ? intl.formatMessage(known.name) : level.toUpperCase()}
    </SettingsState>
  );
};

const ROW_BUTTON =
  'flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-raised/60 hover:text-strong focus:outline-hidden focus-visible:ring-2 focus-visible:ring-indigo-500';

type Filter = 'debug' | 'info' | 'warn' | 'error';

const SettingsLogs = () => {
  const router = useRouter();
  const intl = useIntl();
  const { addToast } = useToasts();
  const [currentFilter, setCurrentFilter] = useState<Filter>('debug');
  const [currentPageSize, setCurrentPageSize] = useState(25);
  const [searchFilter, debouncedSearchFilter, setSearchFilter] =
    useDebouncedState('');
  const [refreshInterval, setRefreshInterval] = useState(5000);
  const [activeLog, setActiveLog] = useState<{
    isOpen: boolean;
    log?: LogMessage;
  }>({ isOpen: false });

  const page = router.query.page ? Number(router.query.page) : 1;
  const pageIndex = page - 1;
  const updateQueryParams = useUpdateQueryParams({ page: page.toString() });

  const toggleLogs = () => {
    setRefreshInterval(refreshInterval === 5000 ? 0 : 5000);
  };

  const { data, error } = useSWR<LogsResultsResponse>(
    `/api/v1/settings/logs?take=${currentPageSize}&skip=${
      pageIndex * currentPageSize
    }&filter=${currentFilter}${
      debouncedSearchFilter
        ? `&search=${encodeURIExtraParams(debouncedSearchFilter)}`
        : ''
    }`,
    {
      refreshInterval: refreshInterval,
      revalidateOnFocus: false,
    }
  );

  const { data: appData } = useSWR('/api/v1/status/appdata');

  useEffect(() => {
    const filterString = window.localStorage.getItem('logs-display-settings');

    if (filterString) {
      const filterSettings = JSON.parse(filterString);

      setCurrentFilter(filterSettings.currentFilter);
      setCurrentPageSize(filterSettings.currentPageSize);
    }
  }, []);

  useEffect(() => {
    window.localStorage.setItem(
      'logs-display-settings',
      JSON.stringify({
        currentFilter,
        currentPageSize,
      })
    );
  }, [currentFilter, currentPageSize]);

  const copyLogString = (log: LogMessage): void => {
    copy(
      `${log.timestamp} [${log.level}]${log.label ? `[${log.label}]` : ''}: ${
        log.message
      }${log.data ? `${JSON.stringify(log.data)}` : ''}`
    );
    addToast(intl.formatMessage(messages.copiedLogMessage), {
      appearance: 'success',
      autoDismiss: true,
    });
  };

  const logTime = (timestamp?: string) =>
    intl.formatDate(timestamp, {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });

  // Error page only when nothing has loaded.
  if (!data && error) {
    return <ErrorPage statusCode={500} />;
  }

  const hasNextPage = (data?.pageInfo.pages ?? 0) > pageIndex + 1;
  const hasPrevPage = pageIndex > 0;

  return (
    <>
      <PageTitle
        title={[
          intl.formatMessage(messages.logs),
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
        appear
        show={activeLog.isOpen}
      >
        <Modal
          title={intl.formatMessage(messages.logDetails)}
          onCancel={() => setActiveLog({ log: activeLog.log, isOpen: false })}
          cancelText={intl.formatMessage(globalMessages.close)}
          onOk={() =>
            activeLog.log ? copyLogString(activeLog.log) : undefined
          }
          okText={intl.formatMessage(messages.copyToClipboard)}
          okButtonType="primary"
        >
          {activeLog && (
            <>
              <div className="form-row">
                <div className="text-label">
                  {intl.formatMessage(messages.time)}
                </div>
                <div className="mb-1 text-sm leading-5 font-medium text-gray-400 sm:mt-2">
                  <div className="flex max-w-lg items-center">
                    {logTime(activeLog.log?.timestamp)}
                  </div>
                </div>
              </div>
              <div className="form-row">
                <div className="text-label">
                  {intl.formatMessage(messages.level)}
                </div>
                <div className="mb-1 text-sm leading-5 font-medium text-gray-400 sm:mt-2">
                  <div className="flex max-w-lg items-center">
                    {activeLog.log && <LogLevel level={activeLog.log.level} />}
                  </div>
                </div>
              </div>
              <div className="form-row">
                <div className="text-label">
                  {intl.formatMessage(messages.label)}
                </div>
                <div className="mb-1 text-sm leading-5 font-medium text-gray-400 sm:mt-2">
                  <div className="flex max-w-lg items-center">
                    {activeLog.log?.label}
                  </div>
                </div>
              </div>
              <div className="form-row">
                <div className="text-label">
                  {intl.formatMessage(messages.message)}
                </div>
                <div className="col-span-2 mb-1 text-sm leading-5 font-medium text-gray-400 sm:mt-2">
                  <div className="flex max-w-lg items-center">
                    {activeLog.log?.message}
                  </div>
                </div>
              </div>
              {activeLog.log?.data && (
                <div className="form-row">
                  <div className="text-label">
                    {intl.formatMessage(messages.extraData)}
                  </div>
                  <div className="col-span-2 mb-1 text-sm leading-5 font-medium text-gray-400 sm:mt-2">
                    <code className="block max-h-64 w-full overflow-auto bg-gray-800 px-6 py-4 whitespace-pre ring-1 ring-gray-700">
                      {JSON.stringify(activeLog.log?.data, null, ' ')}
                    </code>
                  </div>
                </div>
              )}
              {activeLog.log && (
                <LogExplain
                  // A new entry gets a fresh explanation.
                  key={`${activeLog.log.timestamp}-${activeLog.log.message}`}
                  log={activeLog.log}
                />
              )}
            </>
          )}
        </Modal>
      </Transition>
      <div className="mb-2">
        <h3 className="heading">{intl.formatMessage(messages.logs)}</h3>
        <p className="description">
          {intl.formatMessage(messages.viewLogs)}{' '}
          {intl.formatMessage(messages.logsDescription, {
            code: (msg: React.ReactNode) => (
              <code className="bg-gray-800/50 wrap-break-word whitespace-normal">
                {msg}
              </code>
            ),
            appDataPath: appData ? appData.appDataPath : '/app/config',
          })}
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-0 flex-[1_1_100%] sm:flex-1">
            <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              aria-label={intl.formatMessage(globalMessages.search)}
              placeholder={intl.formatMessage(globalMessages.search)}
              className="w-full pl-9!"
              value={searchFilter}
              onChange={(e) => {
                setSearchFilter(e.target.value as string);
                if (page > 1) router.push(router.pathname);
              }}
            />
          </div>
          <select
            id="filter"
            aria-label={intl.formatMessage(globalMessages.filterBy)}
            name="filter"
            onChange={(e) => {
              setCurrentFilter(e.target.value as Filter);
              router.push(router.pathname);
            }}
            value={currentFilter}
            className="w-auto! flex-1 sm:flex-none"
          >
            <option value="debug">
              {intl.formatMessage(messages.filterDebug)}
            </option>
            <option value="info">
              {intl.formatMessage(messages.filterInfo)}
            </option>
            <option value="warn">
              {intl.formatMessage(messages.filterWarn)}
            </option>
            <option value="error">
              {intl.formatMessage(messages.filterError)}
            </option>
          </select>
          <Button
            className="flex-1 sm:flex-none"
            buttonType={refreshInterval ? 'default' : 'primary'}
            onClick={() => toggleLogs()}
          >
            {refreshInterval ? <PauseIcon /> : <PlayIcon />}
            <span>
              {intl.formatMessage(
                refreshInterval ? messages.pauseLogs : messages.resumeLogs
              )}
            </span>
          </Button>
        </div>
        <div className="settings-card mt-4">
          {!data ? (
            <LoadingSpinner />
          ) : data.results.length === 0 ? (
            <div className="flex flex-col items-center justify-center p-8">
              <span>{intl.formatMessage(globalMessages.noresults)}</span>
              {currentFilter !== 'debug' && (
                <Button
                  className="mt-4"
                  buttonSize="sm"
                  buttonType="primary"
                  onClick={() => setCurrentFilter('debug')}
                >
                  {intl.formatMessage(messages.showall)}
                </Button>
              )}
            </div>
          ) : (
            <ul>
              {data.results.map((row: LogMessage, index: number) => (
                <li
                  key={`log-list-${index}`}
                  className="flex items-start gap-3 border-subtle/70 px-4 py-2.5 not-first:border-t sm:px-[1.125rem]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[0.8125rem] text-muted">
                      <LogLevel level={row.level} />
                      {row.label && <span>{row.label}</span>}
                      <time dateTime={row.timestamp} className="sm:ml-auto">
                        {logTime(row.timestamp)}
                      </time>
                    </div>
                    <p className="mt-0.5 text-sm wrap-anywhere text-gray-200">
                      {row.message}
                    </p>
                  </div>
                  <div className="-mr-1.5 flex w-16 flex-none items-center justify-end">
                    {row.data && (
                      <Tooltip
                        content={intl.formatMessage(messages.viewdetails)}
                      >
                        <button
                          type="button"
                          className={ROW_BUTTON}
                          aria-label={intl.formatMessage(messages.viewdetails)}
                          onClick={() =>
                            setActiveLog({ log: row, isOpen: true })
                          }
                        >
                          <DocumentMagnifyingGlassIcon className="h-5 w-5" />
                        </button>
                      </Tooltip>
                    )}
                    <Tooltip
                      content={intl.formatMessage(messages.copyToClipboard)}
                    >
                      <button
                        type="button"
                        className={ROW_BUTTON}
                        aria-label={intl.formatMessage(
                          messages.copyToClipboard
                        )}
                        onClick={() => copyLogString(row)}
                      >
                        <ClipboardDocumentIcon className="h-5 w-5" />
                      </button>
                    </Tooltip>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <nav
          className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 text-sm text-muted"
          aria-label={intl.formatMessage(messages.pagination)}
        >
          <p className="hidden lg:block">
            {(data?.results.length ?? 0) > 0 &&
              intl.formatMessage(globalMessages.showingresults, {
                from: pageIndex * currentPageSize + 1,
                to: pageIndex * currentPageSize + (data?.results.length ?? 0),
                total: data?.pageInfo.results ?? 0,
                strong: (msg: React.ReactNode) => (
                  <span className="font-medium">{msg}</span>
                ),
              })}
          </p>
          <span>
            {intl.formatMessage(globalMessages.resultsperpage, {
              pageSize: (
                <select
                  key="pageSize"
                  id="pageSize"
                  aria-label={intl.formatMessage(globalMessages.pageSize)}
                  name="pageSize"
                  onChange={(e) => {
                    setCurrentPageSize(Number(e.target.value));
                    router
                      .push(router.pathname)
                      .then(() => window.scrollTo(0, 0));
                  }}
                  value={currentPageSize}
                  className="short inline"
                >
                  <option value="10">10</option>
                  <option value="25">25</option>
                  <option value="50">50</option>
                  <option value="100">100</option>
                </select>
              ),
            })}
          </span>
          <div className="flex gap-2">
            <Button
              disabled={!hasPrevPage}
              onClick={() => updateQueryParams('page', (page - 1).toString())}
            >
              <ChevronLeftIcon />
              <span>{intl.formatMessage(globalMessages.previous)}</span>
            </Button>
            <Button
              disabled={!hasNextPage}
              onClick={() => updateQueryParams('page', (page + 1).toString())}
            >
              <span>{intl.formatMessage(globalMessages.next)}</span>
              <ChevronRightIcon />
            </Button>
          </div>
        </nav>
      </div>
    </>
  );
};

export default SettingsLogs;
