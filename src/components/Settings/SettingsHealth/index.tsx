import Button from '@app/components/Common/Button';
import ConfirmButton from '@app/components/Common/ConfirmButton';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import PageTitle from '@app/components/Common/PageTitle';
import ContainerResources from '@app/components/Settings/SettingsHealth/ContainerResources';
import { itemKeys } from '@app/components/Settings/SettingsHealth/itemKeys';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import {
  Disclosure,
  DisclosureButton,
  DisclosurePanel,
} from '@headlessui/react';
import {
  ArrowPathIcon,
  ArrowUturnLeftIcon,
  ChevronDownIcon,
  MagnifyingGlassIcon,
  TrashIcon,
  WrenchIcon,
} from '@heroicons/react/24/outline';
import { PROJECT_BRANCH, PROJECT_URL } from '@server/constants/project';
import type { HealthCheck, HealthItem, HealthStatus } from '@server/lib/health';
import type { HealthActivity } from '@server/lib/healthActivity';
import type { FixOutcome, MatchFix } from '@server/lib/plexFixMatch';
import axios from 'axios';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR, { useSWRConfig } from 'swr';

const messages = defineMessages('components.Settings.SettingsHealth', {
  health: 'Health',
  healthDescription:
    'Whether connected services answer, and what has quietly gone wrong.',
  checkAgain: 'Check Again',
  checking: 'Checking',
  checkedAt: 'Checked {time}',
  allClear: 'All clear',
  problems:
    '{count, plural, one {# thing needs} other {# things need}} attention',
  services: 'Services',
  noServices: 'No services are connected yet.',
  requests: 'Requests',
  media: 'Titles',
  users: 'Users',
  none: 'None',
  failedRequests: 'Failed requests',
  neverSent: 'Approved but never sent to Radarr or Sonarr',
  unlinkedRequests: 'Requests no longer linked to a title',
  removeUnlinked:
    'Remove {count, plural, one {this request} other {these # requests}}',
  removedUnlinked:
    'Removed {count, plural, one {# request} other {# requests}} no longer linked to a title.',
  removeFailed: 'Could not remove the requests.',
  searchNow: 'Search now',
  searching: 'Searching',
  searchDone: 'Search started',
  searchStarted:
    '{count, plural, one {Searching for # missing episode} other {Searching for # missing episodes}} in {service}.',
  searchStartedMovie: 'Searching for it in {service}.',
  searchStartedAlbums:
    '{count, plural, one {Searching for # missing album} other {Searching for # missing albums}} in {service}.',
  searchFailed: 'Could not start the search.',
  pageOf: 'Page {page} of {pages}',
  previous: 'Prev',
  next: 'Next',
  searchAll: 'Search all',
  searchAllConfirm: 'Search all now',
  searchAllExplain:
    'Searches every stuck title Radarr or Sonarr can act on, not just those shown. Many indexers cap daily searches.',
  searchAllStarted:
    'Searching for {titles, plural, one {# title} other {# titles}} ({episodes, plural, one {# episode or film} other {# episodes and films}}).',
  searchAllStartedWithFailures:
    'Searching for {titles, plural, one {# title} other {# titles}}; {failed, plural, one {# could not be started} other {# could not be started}}.',
  awaitingApproval: 'Waiting on approval for over a week',
  stuckProcessing: 'Processing for over a week',
  musicNotOnServer: 'Albums in Lidarr, not on your media server after a day',
  musicNoRelease: 'Requested albums with no release found after a week',
  musicImportBlocked: 'Downloads Lidarr won’t import',
  missingTvdb: 'Requested series with no TVDB id',
  collectionGaps: 'Collections partly in your library',
  plexMatches: 'Folders matched to another title',
  recentRequests: 'Recent requests',
  nightlyCheck: 'Nightly check',
  foundAt: 'Found {time}',
  checkOnImport: 'Check new requests as they’re imported',
  checkOnImportTip:
    'Looks a few minutes after each import and tells admins once (Wrong Match notification).',
  settingFailed: 'Could not save the setting.',
  fixMatches: 'Fix matches from here',
  fixMatchesTip:
    'Adds a Fix Match button wherever Seerr AI can correct a match. It finds the title in Plex using the ID from Radarr or Sonarr, then checks that Plex accepted it.',
  fixAuto: 'Fix automatically',
  fixAutoTip:
    'Fixes new matches as they’re found, and up to 20 a night from the nightly check, without asking. Admins are told, and you can undo each fix below.',
  fixMatch: 'Fix match',
  fixing: 'Fixing',
  fixed: 'Fixed: Plex now has {title}.',
  fixRight: 'Plex has it right already.',
  fixGone: 'It’s no longer on Plex.',
  fixNotFound: 'Plex found nothing by {searched}.',
  fixPutBack: 'Plex took it as {title}, so its old match was put back.',
  fixUnchanged: 'Plex hasn’t shown the new match yet. Check again in a minute.',
  fixFailed: 'Could not fix it.',
  fixedLately: 'Fixed lately',
  fixedFromTo: '{from} → {to}',
  fixedBy: '{name} · {time}',
  fixedByItself: 'By itself · {time}',
  fixUnconfirmed: 'Plex hadn’t shown its IDs yet',
  undo: 'Undo',
  undone: 'Undone',
  undoDone: 'Put back as Plex had it.',
  undoFailed: 'Could not undo it.',
  plexSignIn: 'Expired Plex sign-ins',
  security: 'Security',
  storedSecrets: 'Stored passwords and keys',
  secretsEncrypted: 'Encrypted',
  secretsPlain: 'Not encrypted',
  secretsUnreadable: 'Unreadable',
  secretsEncryptedTip:
    'Passwords, API keys and tokens are stored encrypted, with key {keyId}.',
  secretsPlainTip:
    'Passwords, API keys and tokens are stored as plain text. Encrypting them is optional.',
  secretsUnreadableTip:
    'Some are encrypted with a key Seerr AI doesn’t have, so they count as unset. Nothing is deleted. Provide the key and restart.',
  secretsGuide: 'How to encrypt them',
  secretsFix: 'What to do',
  qualityProfiles: 'Quality profiles',
  backfill: 'Backfill',
  backfillSearchErrors: 'Titles Backfill could not search',
  backfillAwaiting: 'Packs waiting for approval',
  backfillFailed: 'Downloads that failed this week',
  downloadCheckWaiting: 'Download Check findings waiting for you',
  agentWaiting: 'Admin agent conversations waiting for you',
  thisWeek: 'This week',
  weekDownloadCheck:
    'Download Check: {rejected} rejected, {imported} imported, {cleared} cleared',
  weekDownloadCheckReport:
    'Download Check (Report only): would have acted on {count, plural, one {# download} other {# downloads}}',
  weekFailed: '{count} could not be done',
  weekAgent:
    'Admin agent: {conversations, plural, one {# conversation} other {# conversations}}, {downloads, plural, one {# download} other {# downloads}} started ({imported} imported, {failed} failed)',
  weekAgentChanges: '{count, plural, one {# change} other {# changes}} made',
  unreachable: 'Not answering',
  issues: '{count, plural, one {# issue} other {# issues}}',
  statusOk: 'OK',
  statusWarning: 'Needs attention',
  statusError: 'Problem',
});

const SECRETS_GUIDE_URL = `${PROJECT_URL}/blob/${PROJECT_BRANCH}/docs/seerr-ai/install.md#encrypting-stored-secrets`;

const SECRETS_SUMMARY = {
  encrypted: messages.secretsEncrypted,
  plain: messages.secretsPlain,
  unreadable: messages.secretsUnreadable,
} as const;

const SECRETS_TIP = {
  encrypted: messages.secretsEncryptedTip,
  plain: messages.secretsPlainTip,
  unreadable: messages.secretsUnreadableTip,
} as const;

/** How stored secrets are kept, and a link to the guide. */
const SecretsNote = ({
  secrets,
  detail,
}: {
  secrets: NonNullable<HealthCheck['secrets']>;
  detail?: string;
}) => {
  const intl = useIntl();
  return (
    <div className="space-y-1 py-1 text-sm text-gray-400">
      <p>
        {intl.formatMessage(SECRETS_TIP[secrets.state], {
          keyId: secrets.keyId ?? '',
        })}
      </p>
      {detail && <p>{detail}</p>}
      <p>
        <a
          href={SECRETS_GUIDE_URL}
          target="_blank"
          rel="noreferrer"
          className="text-indigo-400 hover:underline light:text-accent-text"
        >
          {intl.formatMessage(
            secrets.state === 'unreadable'
              ? messages.secretsFix
              : messages.secretsGuide
          )}
        </a>
      </p>
    </div>
  );
};

interface HealthResponse {
  checkedAt: string;
  checks: HealthCheck[];
  activity?: HealthActivity;
}

const PAGE_SIZE = 10;

const DOT: Record<HealthStatus, string> = {
  ok: 'bg-green-500',
  warning: 'bg-yellow-500',
  error: 'bg-red-500',
};

const StatusDot = ({ status }: { status: HealthStatus }) => {
  const intl = useIntl();
  const label = {
    ok: messages.statusOk,
    warning: messages.statusWarning,
    error: messages.statusError,
  }[status];

  return (
    <span
      className={`h-2.5 w-2.5 flex-none rounded-full ${DOT[status]}`}
      role="img"
      aria-label={intl.formatMessage(label)}
    />
  );
};

/**
 * Asks Radarr, Sonarr or Lidarr to search for what the title is missing.
 * Stays done after one press, so a second tap doesn't resend it.
 */
const SearchButton = ({
  mediaId,
  is4k,
  mediaType,
}: {
  mediaId: number;
  is4k: boolean;
  mediaType: string;
}) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');

  return (
    <Button
      buttonType="ghost"
      buttonSize="sm"
      className="mt-2"
      disabled={state !== 'idle'}
      onClick={async () => {
        setState('busy');
        try {
          const { data } = await axios.post<{
            service: string;
            searched: number;
          }>(`/api/v1/media/${mediaId}/search-missing`, { is4k });
          setState('done');
          addToast(
            mediaType === 'movie'
              ? intl.formatMessage(messages.searchStartedMovie, {
                  service: data.service,
                })
              : intl.formatMessage(
                  mediaType === 'music'
                    ? messages.searchStartedAlbums
                    : messages.searchStarted,
                  { count: data.searched, service: data.service }
                ),
            { appearance: 'success', autoDismiss: true }
          );
        } catch (e) {
          setState('idle');
          addToast(
            e?.response?.data?.message ??
              intl.formatMessage(messages.searchFailed),
            { appearance: 'error', autoDismiss: true }
          );
        }
      }}
    >
      <MagnifyingGlassIcon />
      <span>
        {intl.formatMessage(
          state === 'done'
            ? messages.searchDone
            : state === 'busy'
              ? messages.searching
              : messages.searchNow
        )}
      </span>
    </Button>
  );
};

/**
 * Searches for every stuck title Radarr or Sonarr can act on, not only those on
 * screen. Confirms first with the cost: each search queries the indexers,
 * which often cap queries a day.
 */
const SearchAll = ({ onDone }: { onDone: () => void }) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const [state, setState] = useState<'idle' | 'confirming' | 'busy'>('idle');

  if (state === 'idle') {
    return (
      <div className="py-2">
        <Button
          buttonType="primary"
          buttonSize="sm"
          className="w-full sm:w-auto"
          onClick={() => setState('confirming')}
        >
          <MagnifyingGlassIcon />
          <span>{intl.formatMessage(messages.searchAll)}</span>
        </Button>
      </div>
    );
  }

  return (
    <div className="my-2 rounded-md border border-gray-700 bg-gray-800 p-3">
      <p className="text-sm text-gray-300">
        {intl.formatMessage(messages.searchAllExplain)}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          buttonType="primary"
          buttonSize="sm"
          disabled={state === 'busy'}
          onClick={async () => {
            setState('busy');
            try {
              const { data } = await axios.post<{
                titles: number;
                episodes: number;
                failed: number;
              }>('/api/v1/settings/health/search-all-missing');
              addToast(
                intl.formatMessage(
                  data.failed
                    ? messages.searchAllStartedWithFailures
                    : messages.searchAllStarted,
                  {
                    titles: data.titles,
                    episodes: data.episodes,
                    failed: data.failed,
                  }
                ),
                {
                  appearance: data.failed ? 'warning' : 'success',
                  autoDismiss: true,
                }
              );
              onDone();
            } catch {
              addToast(intl.formatMessage(messages.searchFailed), {
                appearance: 'error',
                autoDismiss: true,
              });
            } finally {
              setState('idle');
            }
          }}
        >
          <MagnifyingGlassIcon />
          <span>
            {intl.formatMessage(
              state === 'busy' ? messages.searching : messages.searchAllConfirm
            )}
          </span>
        </Button>
        <Button
          buttonType="ghost"
          buttonSize="sm"
          disabled={state === 'busy'}
          onClick={() => setState('idle')}
        >
          {intl.formatMessage(globalMessages.cancel)}
        </Button>
      </div>
    </div>
  );
};

interface MatchSettingsData {
  matchCheckOnImport?: boolean;
  matchFix?: boolean;
  matchFixAuto?: boolean;
}

/** One of Match Check's settings, saved as it's ticked. */
const MatchSetting = ({
  id,
  label,
  tip,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  tip: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) => (
  <div className="flex items-start gap-3 py-2">
    <input
      type="checkbox"
      id={id}
      className="mt-0.5 flex-none"
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
    />
    <label htmlFor={id} className="min-w-0 text-sm">
      <span className="text-gray-100">{label}</span>
      <span className="block text-xs text-gray-400">{tip}</span>
    </label>
  </div>
);

/**
 * Match Check's settings: also check new imports as they arrive (not only
 * nightly), offer Fix for wrong Plex matches, and fix them without asking.
 */
const MatchSettings = ({ onChanged }: { onChanged: () => void }) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { data, mutate } = useSWR<MatchSettingsData>('/api/v1/settings/main', {
    revalidateOnFocus: false,
  });
  const [saving, setSaving] = useState(false);
  const onImport = data?.matchCheckOnImport !== false;
  const fix = data?.matchFix !== false;
  const auto = fix && data?.matchFixAuto === true;

  const save = async (change: MatchSettingsData) => {
    setSaving(true);
    try {
      await axios.post('/api/v1/settings/main', change);
      await mutate({ ...data, ...change }, false);
      // Fix buttons come and go with the setting.
      if (change.matchFix !== undefined) onChanged();
    } catch {
      addToast(intl.formatMessage(messages.settingFailed), {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="border-b border-gray-700 py-1">
      <MatchSetting
        id="matchCheckOnImport"
        label={intl.formatMessage(messages.checkOnImport)}
        tip={intl.formatMessage(messages.checkOnImportTip)}
        checked={onImport}
        disabled={!data || saving}
        onChange={(matchCheckOnImport) => save({ matchCheckOnImport })}
      />
      <MatchSetting
        id="matchFix"
        label={intl.formatMessage(messages.fixMatches)}
        tip={intl.formatMessage(messages.fixMatchesTip)}
        checked={fix}
        disabled={!data || saving}
        onChange={(matchFix) => save({ matchFix })}
      />
      <div className="pl-6">
        <MatchSetting
          id="matchFixAuto"
          label={intl.formatMessage(messages.fixAuto)}
          tip={intl.formatMessage(messages.fixAutoTip)}
          checked={auto}
          disabled={!data || saving || !fix}
          onChange={(matchFixAuto) => save({ matchFixAuto })}
        />
      </div>
    </div>
  );
};

const FIXES_URL = '/api/v1/settings/health/match-fixes';

const titled = (t: { title: string; year?: number }) =>
  t.year ? `${t.title} (${t.year})` : t.title;

/** Fixes one wrong Plex match, and says how it went. */
const FixButton = ({
  fixKey,
  onFixed,
}: {
  fixKey: string;
  onFixed: () => void;
}) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { mutate } = useSWRConfig();
  const [busy, setBusy] = useState(false);

  const said = (outcome: FixOutcome): [string, 'success' | 'warning'] => {
    switch (outcome.state) {
      case 'fixed':
        return [
          intl.formatMessage(messages.fixed, {
            title: titled(outcome.fix.to),
          }),
          'success',
        ];
      case 'right':
        return [intl.formatMessage(messages.fixRight), 'success'];
      case 'gone':
        return [intl.formatMessage(messages.fixGone), 'warning'];
      case 'notFound':
        return [
          intl.formatMessage(messages.fixNotFound, {
            searched: outcome.searched.join(', '),
          }),
          'warning',
        ];
      case 'putBack':
        return [
          intl.formatMessage(messages.fixPutBack, {
            title: titled(outcome.to),
          }),
          'warning',
        ];
      default:
        return [intl.formatMessage(messages.fixUnchanged), 'warning'];
    }
  };

  return (
    <Button
      buttonType="ghost"
      buttonSize="sm"
      className="mt-2"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const { data } = await axios.post<FixOutcome>(
            '/api/v1/settings/health/fix-match',
            { key: fixKey }
          );
          const [text, appearance] = said(data);
          addToast(text, { appearance, autoDismiss: true });
          if (data.state === 'fixed' || data.state === 'right') {
            await mutate(FIXES_URL);
            onFixed();
          }
        } catch (e) {
          addToast(
            e?.response?.data?.message ??
              intl.formatMessage(messages.fixFailed),
            { appearance: 'error', autoDismiss: true }
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      <WrenchIcon />
      <span>
        {intl.formatMessage(busy ? messages.fixing : messages.fixMatch)}
      </span>
    </Button>
  );
};

type ListedFix = MatchFix & {
  byName?: string | null;
  undoneByName?: string | null;
};

/** Matches fixed lately, each with Undo. Nothing when there are none. */
const FixedLately = ({ onChanged }: { onChanged: () => void }) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { data, mutate } = useSWR<{ fixes: ListedFix[] }>(FIXES_URL, {
    revalidateOnFocus: false,
  });
  const [busy, setBusy] = useState<string>();
  if (!data?.fixes.length) return null;

  const when = (iso: string) =>
    intl.formatDate(iso, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });

  return (
    <div className="border-b border-gray-700 py-2">
      <h5 className="text-xs font-semibold tracking-wider text-gray-400 uppercase">
        {intl.formatMessage(messages.fixedLately)}
      </h5>
      <ul>
        {data.fixes.map((fix) => (
          <li key={fix.id} className="py-1.5 text-sm">
            <span className="wrap-break-word text-gray-100">{fix.folder}</span>
            <span className="mt-0.5 block text-xs wrap-break-word text-gray-400">
              {intl.formatMessage(messages.fixedFromTo, {
                from: titled(fix.from),
                to: titled(fix.to),
              })}
              {!fix.confirmed &&
                ` · ${intl.formatMessage(messages.fixUnconfirmed)}`}
            </span>
            <span className="mt-0.5 block text-xs text-gray-500">
              {fix.by === 'auto'
                ? intl.formatMessage(messages.fixedByItself, {
                    time: when(fix.at),
                  })
                : intl.formatMessage(messages.fixedBy, {
                    name: fix.byName ?? '',
                    time: when(fix.at),
                  })}
            </span>
            {fix.undoneAt ? (
              <span className="mt-1 block text-xs text-gray-500">
                {intl.formatMessage(messages.undone)}
              </span>
            ) : (
              <Button
                buttonType="ghost"
                buttonSize="sm"
                className="mt-2"
                disabled={busy !== undefined}
                onClick={async () => {
                  setBusy(fix.id);
                  try {
                    await axios.post(`${FIXES_URL}/${fix.id}/undo`);
                    addToast(intl.formatMessage(messages.undoDone), {
                      appearance: 'success',
                      autoDismiss: true,
                    });
                    await mutate();
                    onChanged();
                  } catch (e) {
                    addToast(
                      e?.response?.data?.message ??
                        intl.formatMessage(messages.undoFailed),
                      { appearance: 'error', autoDismiss: true }
                    );
                  } finally {
                    setBusy(undefined);
                  }
                }}
              >
                <ArrowUturnLeftIcon />
                <span>{intl.formatMessage(messages.undo)}</span>
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
};

/** One finding: its title (a link when it has a page) and its detail. */
const ItemText = ({ item }: { item: HealthItem }) => (
  <>
    {item.href ? (
      <Link
        href={item.href}
        className="wrap-break-word text-gray-100 hover:text-strong hover:underline sm:line-clamp-2"
      >
        {item.title}
      </Link>
    ) : (
      <span className="wrap-break-word text-gray-100">{item.title}</span>
    )}
    {item.detail && (
      <span className="mt-0.5 block text-xs wrap-break-word text-gray-400">
        {item.detail}
      </span>
    )}
  </>
);

const CheckRow = ({
  check,
  checkedAt,
  onChanged,
}: {
  check: HealthCheck;
  /** When the checks were last run; a new time means a fresh answer. */
  checkedAt: string;
  onChanged: () => void;
}) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  // Ten per page. Page one comes with the check; others load when stepped to,
  // keeping the current page shown meanwhile.
  const [chosenPage, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(check.count / PAGE_SIZE));
  // A list that shrank since a later page was opened shows its last page.
  const page = Math.min(chosenPage, pages);
  const {
    data: paged,
    isValidating: pageLoading,
    mutate: refreshPage,
  } = useSWR<HealthCheck>(
    page > 1 ? `/api/v1/settings/health/checks/${check.id}?page=${page}` : null,
    { revalidateOnFocus: false, keepPreviousData: true }
  );
  // After Check Again, refetch a later page too.
  useEffect(() => {
    void refreshPage();
  }, [checkedAt, refreshPage]);
  const items = page > 1 && paged ? paged.items : check.items;
  const keys = itemKeys(items);

  const removeUnlinked = async () => {
    try {
      const { data } = await axios.delete<{ removed: number }>(
        '/api/v1/settings/health/unlinked-requests'
      );
      addToast(
        intl.formatMessage(messages.removedUnlinked, { count: data.removed }),
        { appearance: 'success', autoDismiss: true }
      );
      setPage(1);
      onChanged();
    } catch {
      addToast(intl.formatMessage(messages.removeFailed), {
        appearance: 'error',
        autoDismiss: true,
      });
    }
  };
  const name =
    check.name ??
    intl.formatMessage(
      messages[check.id as keyof typeof messages] ?? messages.none
    );
  const summary = check.secrets
    ? intl.formatMessage(SECRETS_SUMMARY[check.secrets.state])
    : check.group === 'services'
      ? check.status === 'ok'
        ? check.detail
        : check.reachable
          ? intl.formatMessage(messages.issues, { count: check.count })
          : intl.formatMessage(messages.unreachable)
      : check.count + (check.recentCount ?? 0) > 0
        ? String(check.count + (check.recentCount ?? 0))
        : intl.formatMessage(messages.none);
  const matchCheck = check.id === 'plexMatches';
  const recent = check.recent ?? [];
  // Match Check always opens: its setting is inside.
  const expandable =
    matchCheck ||
    !!check.secrets ||
    check.items.length > 0 ||
    (check.status !== 'ok' && !!check.detail);

  const row = (open?: boolean) => (
    <div className="space-x-3 flex w-full items-center px-4 py-3 text-left">
      <StatusDot status={check.status} />
      <span className="min-w-0 flex-1 text-sm font-medium wrap-break-word text-gray-100">
        {name}
      </span>
      <span
        className={`flex-none text-sm ${
          check.status === 'ok' ? 'text-gray-400' : 'text-gray-200'
        }`}
      >
        {summary}
      </span>
      {expandable && (
        <ChevronDownIcon
          className={`h-4 w-4 flex-none text-gray-400 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      )}
    </div>
  );

  if (!expandable) {
    return (
      <li className="border-b border-gray-700 last:border-b-0">{row()}</li>
    );
  }

  return (
    <li className="border-b border-gray-700 last:border-b-0">
      <Disclosure>
        {({ open }) => (
          <>
            <DisclosureButton className="w-full hover:bg-gray-700/40 focus:outline-hidden focus-visible:bg-gray-700/40">
              {row(open)}
            </DisclosureButton>
            <DisclosurePanel className="border-t border-gray-700 bg-gray-900/40 px-4 py-2">
              {check.secrets && (
                <SecretsNote secrets={check.secrets} detail={check.detail} />
              )}
              {matchCheck && <MatchSettings onChanged={onChanged} />}
              {matchCheck && <FixedLately onChanged={onChanged} />}
              {recent.length > 0 && (
                <div className="border-b border-gray-700 py-2">
                  <h5 className="text-xs font-semibold tracking-wider text-gray-400 uppercase">
                    {intl.formatMessage(messages.recentRequests)}
                  </h5>
                  <ul>
                    {recent.map((item, index) => (
                      <li
                        key={`${item.at}-${index}`}
                        className="py-1.5 text-sm"
                      >
                        <ItemText item={item} />
                        {item.at && (
                          <span className="mt-0.5 block text-xs text-gray-500">
                            {intl.formatMessage(messages.foundAt, {
                              time: intl.formatDate(item.at, {
                                month: 'short',
                                day: 'numeric',
                                hour: 'numeric',
                                minute: '2-digit',
                              }),
                            })}
                          </span>
                        )}
                        {item.fix && (
                          <FixButton fixKey={item.fix} onFixed={onChanged} />
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {matchCheck && recent.length > 0 && (
                <h5 className="pt-2 text-xs font-semibold tracking-wider text-gray-400 uppercase">
                  {intl.formatMessage(messages.nightlyCheck)}
                </h5>
              )}
              {(check.group === 'services' || matchCheck) && check.detail && (
                <p
                  className={`py-1 text-sm ${
                    check.reachable || check.group !== 'services'
                      ? 'text-gray-400'
                      : 'text-red-300'
                  }`}
                >
                  {check.detail}
                </p>
              )}
              <ul className={pageLoading ? 'opacity-60' : undefined}>
                {items.map((item, index) => (
                  <li
                    key={keys[index]}
                    // Stacked, so a long detail can't squeeze the title to a few letters on
                    // a phone.
                    className="py-1.5 text-sm"
                  >
                    <ItemText item={item} />
                    {item.searchable && (
                      <SearchButton
                        mediaId={item.searchable.mediaId}
                        is4k={item.searchable.is4k}
                        mediaType={item.searchable.mediaType}
                      />
                    )}
                    {item.fix && (
                      <FixButton
                        fixKey={item.fix}
                        onFixed={() => {
                          void refreshPage();
                          onChanged();
                        }}
                      />
                    )}
                  </li>
                ))}
              </ul>
              {check.group !== 'services' &&
                check.group !== 'security' &&
                pages > 1 && (
                  <nav
                    className="mt-1 flex items-center justify-between py-1 text-xs"
                    aria-label={intl.formatMessage(messages.pageOf, {
                      page,
                      pages,
                    })}
                  >
                    <button
                      type="button"
                      className="py-1 pr-3 text-indigo-400 hover:text-indigo-300 disabled:text-gray-600 light:text-accent-text light:hover:text-accent-text"
                      disabled={page === 1}
                      onClick={() => setPage(page - 1)}
                    >
                      ‹ {intl.formatMessage(messages.previous)}
                    </button>
                    <span className="text-gray-400">
                      {intl.formatMessage(messages.pageOf, { page, pages })}
                    </span>
                    <button
                      type="button"
                      className="py-1 pl-3 text-indigo-400 hover:text-indigo-300 disabled:text-gray-600 light:text-accent-text light:hover:text-accent-text"
                      disabled={page >= pages}
                      onClick={() => setPage(page + 1)}
                    >
                      {intl.formatMessage(messages.next)} ›
                    </button>
                  </nav>
                )}
              {check.id === 'stuckProcessing' &&
                check.items.some((item) => item.searchable) && (
                  <SearchAll
                    onDone={() => {
                      setPage(1);
                      onChanged();
                    }}
                  />
                )}
              {check.id === 'unlinkedRequests' && check.count > 0 && (
                <div className="py-2">
                  <ConfirmButton
                    onClick={() => removeUnlinked()}
                    confirmText={intl.formatMessage(globalMessages.areyousure)}
                    className="w-full sm:w-auto"
                  >
                    <TrashIcon />
                    <span>
                      {intl.formatMessage(messages.removeUnlinked, {
                        count: check.count,
                      })}
                    </span>
                  </ConfirmButton>
                </div>
              )}
            </DisclosurePanel>
          </>
        )}
      </Disclosure>
    </li>
  );
};

/** What Download Check and the admin agent did this week, in a line each. */
const WeekActivity = ({ activity }: { activity: HealthActivity }) => {
  const intl = useIntl();
  const lines: string[] = [];
  const check = activity.downloadCheck;
  if (check) {
    const done =
      check.mode === 'report'
        ? intl.formatMessage(messages.weekDownloadCheckReport, {
            count: check.wouldHave,
          })
        : intl.formatMessage(messages.weekDownloadCheck, {
            rejected: check.rejected,
            imported: check.imported,
            cleared: check.cleared,
          });
    lines.push(
      check.failed
        ? `${done}, ${intl.formatMessage(messages.weekFailed, {
            count: check.failed,
          })}`
        : done
    );
  }
  const agent = activity.agent;
  if (agent) {
    const did = intl.formatMessage(messages.weekAgent, {
      conversations: agent.conversations,
      downloads: agent.downloads,
      imported: agent.imported,
      failed: agent.failed,
    });
    lines.push(
      agent.changes
        ? `${did}, ${intl.formatMessage(messages.weekAgentChanges, {
            count: agent.changes,
          })}`
        : did
    );
  }
  if (!lines.length) return null;
  return (
    <div className="mt-3 rounded-md border border-gray-700 bg-gray-800 px-4 py-3 text-sm shadow-sm">
      <div className="mb-1 font-medium text-strong">
        {intl.formatMessage(messages.thisWeek)}
      </div>
      {lines.map((line) => (
        <p key={line} className="text-gray-400">
          {line}
        </p>
      ))}
    </div>
  );
};

const GROUPS: { id: HealthCheck['group']; label: keyof typeof messages }[] = [
  { id: 'services', label: 'services' },
  { id: 'backfill', label: 'backfill' },
  { id: 'requests', label: 'requests' },
  { id: 'media', label: 'media' },
  { id: 'users', label: 'users' },
  { id: 'security', label: 'security' },
];

/**
 * One screen for what is quietly wrong. Checked on open and on demand, not in
 * the background: service checks make real calls.
 */
const SettingsHealth = () => {
  const intl = useIntl();
  const { data, error, isValidating, mutate } = useSWR<HealthResponse>(
    '/api/v1/settings/health',
    { revalidateOnFocus: false }
  );

  const problems =
    data?.checks.filter((check) => check.status !== 'ok').length ?? 0;

  return (
    <>
      <PageTitle
        title={[
          intl.formatMessage(messages.health),
          intl.formatMessage(globalMessages.settings),
        ]}
      />
      <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h3 className="heading">{intl.formatMessage(messages.health)}</h3>
          <p className="description">
            {intl.formatMessage(messages.healthDescription)}
          </p>
        </div>
        <Button
          buttonType="ghost"
          className="flex-none"
          disabled={isValidating}
          onClick={() => mutate()}
        >
          <ArrowPathIcon className={isValidating ? 'animate-spin' : ''} />
          <span>
            {intl.formatMessage(
              isValidating ? messages.checking : messages.checkAgain
            )}
          </span>
        </Button>
      </div>

      <ContainerResources />

      {!data && !error && <LoadingSpinner />}
      {error && !data && (
        <p className="text-sm text-red-300 light:text-danger-text">
          {error?.response?.data?.message ?? error.message}
        </p>
      )}

      {data && (
        <div className="section space-y-8 max-w-3xl xl:max-w-none">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <StatusDot
              status={
                data.checks.some((check) => check.status === 'error')
                  ? 'error'
                  : problems > 0
                    ? 'warning'
                    : 'ok'
              }
            />
            <span className="text-lg font-semibold text-strong">
              {problems === 0
                ? intl.formatMessage(messages.allClear)
                : intl.formatMessage(messages.problems, { count: problems })}
            </span>
            <span className="basis-full text-sm text-gray-400 sm:basis-auto">
              {intl.formatMessage(messages.checkedAt, {
                time: intl.formatTime(data.checkedAt, {
                  hour: 'numeric',
                  minute: '2-digit',
                }),
              })}
            </span>
          </div>

          {/* One column on a phone; groups side by side on wide screens. */}
          <div className="space-y-8 xl:space-y-0 xl:grid xl:grid-cols-2 xl:items-start xl:gap-x-6 xl:gap-y-8">
            {GROUPS.map((group) => {
              const checks = data.checks.filter((c) => c.group === group.id);
              // Backfill's group only shows while Backfill is on.
              if (!checks.length && group.id === 'backfill') {
                return null;
              }

              return (
                <div key={group.id}>
                  <h4 className="mb-2 text-sm font-semibold tracking-wider text-gray-400 uppercase">
                    {intl.formatMessage(messages[group.label])}
                  </h4>
                  {checks.length === 0 ? (
                    group.id === 'services' && (
                      <p className="text-sm text-gray-400">
                        {intl.formatMessage(messages.noServices)}
                      </p>
                    )
                  ) : (
                    <ul className="overflow-hidden rounded-md border border-gray-700 bg-gray-800 shadow-sm">
                      {checks.map((check) => (
                        <CheckRow
                          key={check.id}
                          check={check}
                          checkedAt={data.checkedAt}
                          onChanged={() => mutate()}
                        />
                      ))}
                    </ul>
                  )}
                  {group.id === 'backfill' && data.activity && (
                    <WeekActivity activity={data.activity} />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
};

export default SettingsHealth;
