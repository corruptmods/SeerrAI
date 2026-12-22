import RadarrLogo from '@app/assets/services/radarr.svg';
import SonarrLogo from '@app/assets/services/sonarr.svg';
import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import PageTitle from '@app/components/Common/PageTitle';
import SaveBar from '@app/components/Common/SaveBar';
import {
  SettingsGroup,
  SettingsLinkRow,
  SettingsMore,
  SettingsRow,
  SettingsState,
  SettingsSwitcher,
} from '@app/components/Common/SettingsCards';
import PresetSizeChoice from '@app/components/Settings/SettingsQuality/PresetSizeChoice';
import PreviewModal from '@app/components/Settings/SettingsQuality/PreviewModal';
import WhatItDoes from '@app/components/Settings/SettingsQuality/WhatItDoes';
import { postAndFollow } from '@app/components/Settings/SettingsQuality/jobs';
import { keepEdits } from '@app/components/Settings/SettingsQuality/keepEdits';
import {
  formatLabel,
  presetLabel,
  profileLabel,
} from '@app/components/Settings/SettingsQuality/labels';
import { errorOf } from '@app/components/Settings/errorOf';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import ErrorPage from '@app/pages/_error';
import defineMessages from '@app/utils/defineMessages';
import {
  ArrowDownOnSquareIcon,
  ArrowUturnLeftIcon,
  ChevronRightIcon,
} from '@heroicons/react/24/outline';
import type { ServerFormat } from '@server/lib/quality/describe';
import type { ServerState } from '@server/lib/quality/engine';
import type {
  ArrKind,
  BandStep,
  Nudge,
  PresetKey,
  PresetSize,
  PresetSource,
  QualityAdjustments,
  QualityServerSettings,
} from '@server/lib/quality/types';
import {
  BAND_STEPS,
  PRESET_KEYS,
  requestPresetsOf,
} from '@server/lib/quality/types';
import axios from 'axios';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { MessageDescriptor } from 'react-intl';
import { FormattedRelativeTime, useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Settings.SettingsQuality', {
  quality: 'Quality',
  about:
    'Sets up quality profiles in Radarr and Sonarr. Your own profiles are never touched.',
  trash: 'TRaSH Guides',
  trashFor: 'For every managed server.',
  lastChecked: 'Last checked {when}',
  neverChecked: 'Not checked yet',
  neverCheckedTip: 'Fetched the first time a preset uses it.',
  autoApplyNote: 'You can undo any update',
  fillGapsNote: 'For what TRaSH Guides doesn’t have, like 720p',
  serverPresets:
    '{count, plural, =0 {No presets} one {# preset} other {# presets}}',
  serverApplied: 'applied {when}',
  serverGuides: 'TRaSH Guides changed',
  updateWaiting: 'Update ready',
  manageShort: 'Manage',
  manageServer: 'Manage {server}',
  unmanagedText: 'Not managed: nothing on this server has been changed.',
  preferences: 'Preferences',
  preferEqualShort: 'Usenet at equal quality',
  preferAlwaysShort: 'Usenet whenever it has it',
  preferNoneShort: 'No protocol preference',
  langEnglishOriginalShort: 'English or original language',
  langOriginalShort: 'original language',
  langAnyShort: 'any language',
  avoid: 'What to avoid',
  avoidBoth: 'AV1 and burned-in subtitles only as a last resort',
  avoidAv1: 'AV1 only as a last resort',
  avoidBurnedIn: 'Burned-in subtitles only as a last resort',
  avoidNothing: 'Nothing',
  animeUses: 'anime uses {preset}',
  animeOnly: 'Anime requests use {preset}',
  requestsKept: 'Left as it is',
  animeKept: 'anime left as it is',
  sizes: 'File sizes',
  sizesFixed:
    'Sonarr v4 keeps sizes for the whole server, so they stay as Sonarr has them.',
  sizesMixed: 'Different for each preset',
  sizeSmall: 'Smaller files',
  sizeBalanced: 'Balanced',
  sizeBest: 'Best quality, no limit',
  sizeOwn: 'Your own limit',
  copyFromTip: 'Its preferences, what to avoid and advanced choices.',
  chooseServer: 'Choose a server',
  advancedNote: 'Scores and single formats',
  lowerPreset: 'When nothing is found for a long time',
  lowerPresetTip:
    'A title can drop to a lower preset for a while. Off unless you turn it on in Backfill.',
  trashFailed: 'The last check failed: {error}',
  checkNow: 'Check now',
  checked: 'TRaSH Guides checked.',
  credit: 'TRaSH Guides is used under its MIT licence, copyright TRaSH.',
  autoApply: 'Apply updates automatically',
  fillGaps: 'Fill gaps with Seerr AI',
  servers: 'Servers',
  noServers: 'Add a Radarr or Sonarr server in Services first.',
  notManaged: 'Not managed',
  ready: 'Ready to apply',
  inSync: 'In sync',
  changed: 'Changed in {app}',
  kept: 'Kept as edited',
  unreachable: 'Can’t be reached',
  unsupported: 'Needs Sonarr v4',
  manageTip:
    'Pick its presets and adjustments, then preview. Nothing is sent until you press Apply, and your own profiles stay as they are.',
  readyText: 'Your choices aren’t on the server yet.',
  updateText: 'TRaSH Guides has changed since it was last applied.',
  changedText: 'Someone changed {names} in {app}.',
  removedText:
    '{names} {count, plural, one {was} other {were}} removed in {app}.',
  keptText: 'Kept as someone edited it in {app}: {names}.',
  clashText:
    'TRaSH Guides changed {names}, which you moved; your choice stays.',
  unsupportedText: 'Sonarr v4 or later is needed for custom formats.',
  stopManaging: 'Stop managing',
  stopManagingTip:
    'Its profiles stay in {app} and keep working. Seerr AI stops changing them.',
  previewApply: 'Preview & apply',
  putBack: 'Put it back',
  keepChange: 'Keep their change',
  keptChange: '{count, plural, one {Kept # change} other {Kept # changes}}.',
  sourceSeerr: 'Seerr AI',
  sourceTrash: 'TRaSH Guides',
  sourceOff: 'Off',
  filledIn: 'Filled in by Seerr AI',
  noTrash: 'TRaSH Guides has none; Fill gaps is off',
  offText: 'Not created',
  whatItDoes: 'What it does',
  copyFrom: 'Copy from another server',
  requestsUse: 'New requests use',
  requestsUseTip:
    'The quality profile new requests to this server get (the one in Settings → Services). It is set when you apply.',
  animeRequestsUse: 'New anime requests use',
  requestsKeep: 'Leave it as it is',
  copied: 'Copied from {server}.',
  preferUsenet: 'Prefer usenet',
  preferEqualTip: 'When two releases are equal quality, usenet wins.',
  preferAlwaysTip:
    'Torrents wait, so usenet gets the first chance. This is set in the delay profile, which the preview shows.',
  preferNoneTip: 'Scores exactly as the preset sets them.',
  preferEqual: 'At equal quality (recommended)',
  preferAlways: 'Whenever usenet has it',
  preferNone: 'No preference',
  torrentsWait: 'Torrents wait',
  hours: 'hours',
  languages: 'Languages',
  languagesTip: 'Audio the release must have.',
  langEnglishOriginal: 'English, or the original language',
  langOriginal: 'The original language',
  langAny: 'Any',
  hdr: 'HDR and Dolby Vision',
  hdrTip: 'On 2160p presets only.',
  x265: 'Allow x265 at 1080p',
  x265Tip: 'Smaller files; some older TVs can’t play them.',
  dualAudio: 'Dual audio for anime',
  dualAudioTip: 'The English dub with the original audio comes first.',
  singleEpisodes: 'Single episodes first',
  singleEpisodesTip: 'Files with more than one episode only as a last resort.',
  burnedIn: 'Burned-in subtitles as a last resort',
  burnedInTip: 'Only when nothing else is out.',
  av1: 'AV1 as a last resort',
  av1Tip:
    'Many TVs and streaming boxes can’t play AV1, so Plex converts it as you watch. Off: taken like any other.',
  advanced: 'Advanced',
  bandStep: 'Band step',
  bandStepTip:
    'Scores are rounded to this, so near-equal releases tie and usenet wins. A bigger step means more ties.',
  asSet: 'As set',
  up: 'Up a band',
  down: 'Down a band',
  never: 'Never',
  history: 'History',
  historyNote: 'Every change, with undo',
  noHistory: 'Nothing applied yet.',
  historyLine:
    '{created, plural, one {# created} other {# created}}, {updated, plural, one {# updated} other {# updated}}',
  historyMoved: '{count, plural, one {# title moved} other {# titles moved}}',
  historyTrash: 'TRaSH Guides update, applied automatically',
  historyBy: 'by {name}',
  undo: 'Undo',
  undone: 'Undone',
  undoDone: 'Undone: {restored} put back, {removed} removed.',
  undoKept:
    '{names} stayed, because titles or request settings use {count, plural, one {it} other {them}}.',
  undoFailed: 'Could not undo: {detail}',
  saved: 'Quality settings saved.',
  saveFailed: 'Could not save: {detail}',
  unsaved: 'You have changes that aren’t saved.',
});

type ServerView = ServerState & {
  managed: boolean;
  presets: Partial<Record<PresetKey, PresetSource>>;
  adjustments: QualityAdjustments;
  sizes: Partial<Record<PresetKey, PresetSize>>;
  nudges: Record<string, Nudge>;
  bandStep: BandStep;
  requestPreset?: QualityServerSettings['requestPreset'];
  animeRequestPreset?: QualityServerSettings['animeRequestPreset'];
};

interface HistoryEntry {
  id: number;
  kind: ArrKind;
  serverId: number;
  serverName: string;
  created: number;
  updated: number;
  trash: boolean;
  moved: number;
  by: string | null;
  createdAt: string;
  undoneAt: string | null;
  canUndo: boolean;
}

interface QualityView {
  trash: {
    autoApply: boolean;
    fillGaps: boolean;
    commit?: string;
    checkedAt?: string;
    failedAt?: string;
    error?: string;
  };
  servers: ServerView[];
  history: HistoryEntry[];
}

type Draft = Pick<
  ServerView,
  | 'kind'
  | 'serverId'
  | 'managed'
  | 'presets'
  | 'adjustments'
  | 'sizes'
  | 'nudges'
  | 'bandStep'
  | 'requestPreset'
  | 'animeRequestPreset'
>;

const keyOf = (s: { kind: ArrKind; serverId: number }) =>
  `${s.kind}:${s.serverId}`;

const draftOf = (s: ServerView): Draft => ({
  kind: s.kind,
  serverId: s.serverId,
  managed: s.managed,
  presets: { ...s.presets },
  adjustments: { ...s.adjustments },
  sizes: { ...s.sizes },
  nudges: { ...s.nudges },
  bandStep: s.bandStep,
  requestPreset: s.requestPreset,
  animeRequestPreset: s.animeRequestPreset,
});

const relative = (iso: string) => (
  <FormattedRelativeTime
    value={Math.floor((new Date(iso).getTime() - Date.now()) / 1000)}
    updateIntervalInSeconds={60}
    numeric="auto"
  />
);

const Logo = ({ kind, className }: { kind: ArrKind; className: string }) =>
  kind === 'radarr' ? (
    <RadarrLogo className={className} />
  ) : (
    <SonarrLogo className={className} />
  );

const TONE: Record<ServerState['status'], 'good' | 'warning' | 'bad' | 'off'> =
  {
    'not-managed': 'off',
    ready: 'warning',
    'in-sync': 'good',
    'update-ready': 'warning',
    changed: 'warning',
    kept: 'off',
    unreachable: 'bad',
    unsupported: 'bad',
  };

const joined = (parts: React.ReactNode[]) =>
  parts.filter(Boolean).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && ' · '}
      {part}
    </Fragment>
  ));

const Row = ({
  id,
  label,
  tip,
  children,
}: {
  id: string;
  label: string;
  tip?: string;
  children: React.ReactNode;
}) => (
  <div className="form-row">
    <label htmlFor={id} className="checkbox-label">
      {label}
      {tip && <span className="label-tip">{tip}</span>}
    </label>
    <div className="form-input-area">{children}</div>
  </div>
);

const draftsOf = (view: QualityView): Record<string, Draft> =>
  Object.fromEntries(view.servers.map((s) => [keyOf(s), draftOf(s)]));

const togglesOf = ({ trash }: QualityView) => ({
  autoApply: trash.autoApply,
  fillGaps: trash.fillGaps,
});

const SettingsQuality = () => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { data, error, mutate } = useSWR<QualityView>(
    '/api/v1/settings/quality'
  );
  const [trash, setTrash] = useState<QualityView['trash'] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [previewing, setPreviewing] = useState<{ restoreKept: boolean } | null>(
    null
  );
  const [describing, setDescribing] = useState<PresetKey | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [checking, setChecking] = useState(false);
  // The settings the edits below started from.
  const lastSaved = useRef<QualityView | undefined>(undefined);

  useEffect(() => {
    if (!data) return;
    const before = lastSaved.current;
    lastSaved.current = data;
    setTrash((mine) => ({
      ...data.trash,
      ...keepEdits(mine, before && togglesOf(before), togglesOf(data)),
    }));
    setDrafts((mine) =>
      keepEdits(mine, before && draftsOf(before), draftsOf(data))
    );
    setSelected(
      (current) =>
        current ??
        keyOf(
          data.servers.find((s) => s.managed) ??
            data.servers[0] ?? { kind: 'radarr', serverId: -1 }
        )
    );
  }, [data]);

  const saved = useMemo(
    () =>
      data
        ? JSON.stringify({
            trash: {
              autoApply: data.trash.autoApply,
              fillGaps: data.trash.fillGaps,
            },
            servers: data.servers.map(draftOf),
          })
        : '',
    [data]
  );
  const body = (nextDrafts = drafts, nextTrash = trash) => ({
    trash: {
      autoApply: !!nextTrash?.autoApply,
      fillGaps: !!nextTrash?.fillGaps,
    },
    servers: (data?.servers ?? []).map(
      (s) => nextDrafts[keyOf(s)] ?? draftOf(s)
    ),
  });
  const dirty = !!data && JSON.stringify(body()) !== saved;

  const server = data?.servers.find((s) => keyOf(s) === selected);
  const draft = server ? drafts[keyOf(server)] : undefined;
  const app = server?.kind === 'radarr' ? 'Radarr' : 'Sonarr';
  // Sonarr v4 keeps sizes for the whole server: they stay as Sonarr has them.
  const sizesApply = !(
    server?.kind === 'sonarr' && server.sizesOnProfile === false
  );

  const { data: formats } = useSWR<ServerFormat[]>(
    advanced && server?.managed
      ? `/api/v1/settings/quality/servers/${server.kind}/${server.serverId}/formats`
      : null
  );

  const save = async (nextDrafts = drafts, quiet = false) => {
    setSaving(true);
    try {
      const { data: next } = await axios.put<QualityView>(
        '/api/v1/settings/quality',
        body(nextDrafts)
      );
      // What was saved, as the server has it, takes the place of the edits.
      lastSaved.current = next;
      setTrash(next.trash);
      setDrafts(draftsOf(next));
      await mutate(next, { revalidate: false });
      if (!quiet) {
        addToast(intl.formatMessage(messages.saved), {
          appearance: 'success',
          autoDismiss: true,
        });
      }
      return true;
    } catch (e) {
      addToast(
        intl.formatMessage(messages.saveFailed, { detail: errorOf(e) }),
        {
          appearance: 'error',
          autoDismiss: true,
        }
      );
      return false;
    } finally {
      setSaving(false);
    }
  };

  const edit = (change: (d: Draft) => Draft) => {
    if (!server || !draft) return;
    setDrafts({ ...drafts, [keyOf(server)]: change(draft) });
  };
  const adjust = <K extends keyof QualityAdjustments>(
    field: K,
    value: QualityAdjustments[K]
  ) =>
    edit((d) => ({ ...d, adjustments: { ...d.adjustments, [field]: value } }));

  const select = (key: string) => {
    if (key === selected) return;
    setSelected(key);
    setAdvanced(false);
  };

  const setManaged = async (of: ServerView, managed: boolean) => {
    const mine = drafts[keyOf(of)];
    if (!mine) return;
    const next = { ...drafts, [keyOf(of)]: { ...mine, managed } };
    setDrafts(next);
    await save(next, true);
  };

  const openPreview = async (restoreKept: boolean) => {
    if (dirty && !(await save(drafts, true))) return;
    setPreviewing({ restoreKept });
  };

  const keep = async () => {
    if (!server) return;
    try {
      const { data: kept } = await axios.post<{ kept: number }>(
        `/api/v1/settings/quality/servers/${server.kind}/${server.serverId}/keep`
      );
      addToast(intl.formatMessage(messages.keptChange, { count: kept.kept }), {
        appearance: 'info',
        autoDismiss: true,
      });
      mutate();
    } catch (e) {
      addToast(errorOf(e), { appearance: 'error', autoDismiss: true });
    }
  };

  const undo = async (entry: HistoryEntry) => {
    try {
      const result = await postAndFollow<{
        restored: number;
        removed: number;
        keptInUse: string[];
      }>(`/api/v1/settings/quality/history/${entry.id}/undo`, {});
      addToast(
        <span>
          {intl.formatMessage(messages.undoDone, result)}
          {result.keptInUse.length > 0 && (
            <>
              {' '}
              {intl.formatMessage(messages.undoKept, {
                names: intl.formatList(result.keptInUse, {
                  type: 'conjunction',
                }),
                count: result.keptInUse.length,
              })}
            </>
          )}
        </span>,
        { appearance: 'success', autoDismiss: true }
      );
      mutate();
    } catch (e) {
      addToast(
        intl.formatMessage(messages.undoFailed, { detail: errorOf(e) }),
        {
          appearance: 'error',
          autoDismiss: true,
        }
      );
    }
  };

  const checkTrash = async () => {
    setChecking(true);
    try {
      await axios.post('/api/v1/settings/quality/trash/check');
      addToast(intl.formatMessage(messages.checked), {
        appearance: 'info',
        autoDismiss: true,
      });
      mutate();
    } catch (e) {
      addToast(errorOf(e), { appearance: 'error', autoDismiss: true });
    } finally {
      setChecking(false);
    }
  };

  if (!data && !error) return <LoadingSpinner />;
  if (!data) return <ErrorPage statusCode={500} />;
  if (!trash) return null;

  const statusText = (s: ServerView) =>
    ({
      'not-managed': intl.formatMessage(messages.notManaged),
      ready: intl.formatMessage(messages.ready),
      'in-sync': intl.formatMessage(messages.inSync),
      'update-ready': intl.formatMessage(messages.updateWaiting),
      changed: intl.formatMessage(messages.changed, {
        app: s.kind === 'radarr' ? 'Radarr' : 'Sonarr',
      }),
      kept: intl.formatMessage(messages.kept),
      unreachable: intl.formatMessage(messages.unreachable),
      unsupported: intl.formatMessage(messages.unsupported),
    })[s.status];

  const cardText = (s: ServerView) => {
    const lines: string[] = [];
    const list = (names: string[]) =>
      intl.formatList(names, { type: 'conjunction' });
    const changed = s.changed.filter((c) => !c.removed).map((c) => c.name);
    const removed = s.changed.filter((c) => c.removed).map((c) => c.name);
    if (s.status === 'not-managed')
      lines.push(intl.formatMessage(messages.unmanagedText));
    if (s.status === 'unsupported')
      lines.push(intl.formatMessage(messages.unsupportedText));
    if (s.status === 'unreachable' && s.error) lines.push(s.error);
    if (s.status === 'ready')
      lines.push(intl.formatMessage(messages.readyText));
    if (s.status === 'update-ready')
      lines.push(intl.formatMessage(messages.updateText));
    if (changed.length) {
      lines.push(
        intl.formatMessage(messages.changedText, { names: list(changed), app })
      );
    }
    if (removed.length) {
      lines.push(
        intl.formatMessage(messages.removedText, {
          names: list(removed),
          count: removed.length,
          app,
        })
      );
    }
    if (s.kept.length) {
      lines.push(
        intl.formatMessage(messages.keptText, { names: list(s.kept), app })
      );
    }
    if (s.clashes.length) {
      lines.push(
        intl.formatMessage(messages.clashText, {
          names: list(s.clashes.map((n) => formatLabel(intl, '', n))),
        })
      );
    }
    return lines;
  };

  const noTrashPreset = (preset: PresetKey) =>
    preset === 'sd' || preset === '720p';
  const otherManaged = data.servers.filter(
    (s) => s.managed && server && keyOf(s) !== keyOf(server)
  );

  const checks = (
    fields: readonly (readonly [
      (
        | 'hdr'
        | 'x265At1080p'
        | 'dualAudioAnime'
        | 'singleEpisodes'
        | 'burnedInLastResort'
        | 'av1LastResort'
      ),
      MessageDescriptor,
      MessageDescriptor,
    ])[]
  ) =>
    fields.map(([field, label, tip]) => (
      <Row
        key={field}
        id={field}
        label={intl.formatMessage(label)}
        tip={intl.formatMessage(tip)}
      >
        <input
          id={field}
          type="checkbox"
          checked={!!draft?.adjustments[field]}
          onChange={(e) => adjust(field, e.target.checked)}
        />
      </Row>
    ));

  // The presets this server will have, with where each comes from.
  const isMade = (preset: PresetKey) => {
    const source = draft?.presets[preset] ?? 'off';
    return (
      source !== 'off' &&
      !(source === 'trash' && noTrashPreset(preset) && !trash.fillGaps)
    );
  };
  const made = PRESET_KEYS.filter(isMade);
  const on = PRESET_KEYS.filter(
    (preset) =>
      preset !== 'anime' && (draft?.presets[preset] ?? 'off') !== 'off'
  );
  const animeOn = (draft?.presets.anime ?? 'off') !== 'off';
  const usual =
    draft && server
      ? requestPresetsOf(draft as QualityServerSettings, server.is4k)
      : undefined;

  const sizeName = (size: PresetSize) =>
    intl.formatMessage(
      typeof size === 'number'
        ? messages.sizeOwn
        : {
            small: messages.sizeSmall,
            balanced: messages.sizeBalanced,
            best: messages.sizeBest,
          }[size]
    );
  const sizesUsed = draft
    ? [
        ...new Set(
          made.map((p) => draft.sizes[p] ?? draft.adjustments.fileSize)
        ),
      ]
    : [];

  const serverActions = (s: ServerView) => {
    if (!s.managed || s.status === 'unsupported' || s.status === 'unreachable')
      return null;
    if (s.status === 'changed' || s.status === 'kept') {
      return (
        <div className="flex flex-none flex-wrap justify-end gap-2">
          {s.status === 'changed' && (
            <Button buttonSize="sm" onClick={keep}>
              <span>{intl.formatMessage(messages.keepChange)}</span>
            </Button>
          )}
          <Button
            buttonSize="sm"
            buttonType="primary"
            onClick={() => openPreview(true)}
          >
            <span>{intl.formatMessage(messages.putBack)}</span>
          </Button>
        </div>
      );
    }
    return (
      <Button
        buttonSize="sm"
        buttonType={s.status === 'in-sync' && !dirty ? 'default' : 'primary'}
        className="flex-none"
        disabled={saving}
        onClick={() => openPreview(false)}
      >
        <span>{intl.formatMessage(messages.previewApply)}</span>
      </Button>
    );
  };

  return (
    <>
      <PageTitle
        title={[
          intl.formatMessage(messages.quality),
          intl.formatMessage(globalMessages.settings),
        ]}
      />
      <div>
        <h3 className="heading">{intl.formatMessage(messages.quality)}</h3>
        <p className="description">{intl.formatMessage(messages.about)}</p>
      </div>

      <SettingsGroup title={intl.formatMessage(messages.servers)}>
        {!data.servers.length && (
          <SettingsLinkRow
            href="/settings/services"
            title={intl.formatMessage(messages.noServers)}
          />
        )}
        {data.servers.map((s) => {
          const chosen = keyOf(s) === selected;
          const presets = PRESET_KEYS.filter(
            (p) => (s.presets[p] ?? 'off') !== 'off'
          ).length;
          return (
            <div
              key={keyOf(s)}
              className={`flex items-center overflow-hidden ${
                chosen ? 'bg-surface-raised/50' : ''
              }`}
            >
              <button
                type="button"
                className="settings-row settings-row-open"
                aria-pressed={chosen}
                onClick={() => select(keyOf(s))}
              >
                <Logo kind={s.kind} className="service-logo settings-logo" />
                <span className="settings-row-text">
                  <span className="settings-row-title">{s.name}</span>
                  {s.managed && (
                    <span className="settings-row-description">
                      {joined([
                        intl.formatMessage(messages.serverPresets, {
                          count: presets,
                        }),
                        s.status === 'update-ready'
                          ? intl.formatMessage(messages.serverGuides)
                          : s.appliedAt &&
                            intl.formatMessage(messages.serverApplied, {
                              when: relative(s.appliedAt),
                            }),
                      ])}
                    </span>
                  )}
                </span>
                <span className="settings-row-end">
                  <SettingsState tone={TONE[s.status]}>
                    {statusText(s)}
                  </SettingsState>
                  {(s.managed || s.status === 'unsupported') && (
                    <ChevronRightIcon
                      className="settings-row-chevron"
                      aria-hidden="true"
                    />
                  )}
                </span>
              </button>
              {!s.managed && s.status !== 'unsupported' && (
                <div className="flex-none pr-4">
                  <Button
                    buttonSize="sm"
                    disabled={saving}
                    aria-label={intl.formatMessage(messages.manageServer, {
                      server: s.name,
                    })}
                    onClick={() => {
                      select(keyOf(s));
                      void setManaged(s, true);
                    }}
                  >
                    <span>{intl.formatMessage(messages.manageShort)}</span>
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </SettingsGroup>

      {server && draft && !server.managed && (
        <SettingsGroup title={server.name}>
          <SettingsRow
            title={cardText(server).join(' ')}
            description={
              server.status !== 'unsupported' &&
              intl.formatMessage(messages.manageTip)
            }
          />
        </SettingsGroup>
      )}

      {server && draft && server.managed && (
        // A server's own rows: another server starts with them closed.
        <Fragment key={keyOf(server)}>
          <SettingsGroup
            title={server.name}
            description={cardText(server).map((line) => (
              <span key={line} className="block">
                {line}
              </span>
            ))}
            action={serverActions(server)}
          >
            {PRESET_KEYS.map((preset) => {
              const source = draft.presets[preset] ?? 'off';
              const trashless = source === 'trash' && noTrashPreset(preset);
              return (
                <div
                  key={preset}
                  className="settings-row flex-wrap gap-y-2 sm:flex-nowrap"
                >
                  <div className="min-w-[6.5rem] flex-1">
                    <span className="settings-row-title">
                      {presetLabel(intl, preset)}
                    </span>
                    <span className="settings-row-description">
                      {joined([
                        source === 'off' &&
                          intl.formatMessage(messages.offText),
                        isMade(preset) && (
                          <button
                            type="button"
                            className="hover:text-strong hover:underline"
                            onClick={() => setDescribing(preset)}
                          >
                            {intl.formatMessage(messages.whatItDoes)}
                            <span aria-hidden="true"> ›</span>
                          </button>
                        ),
                        trashless &&
                          intl.formatMessage(
                            trash.fillGaps
                              ? messages.filledIn
                              : messages.noTrash
                          ),
                      ])}
                    </span>
                  </div>
                  <SettingsSwitcher
                    label={presetLabel(intl, preset)}
                    value={source}
                    choices={[
                      {
                        value: 'seerr',
                        label: intl.formatMessage(messages.sourceSeerr),
                      },
                      {
                        value: 'trash',
                        label: intl.formatMessage(messages.sourceTrash),
                      },
                      {
                        value: 'off',
                        label: intl.formatMessage(messages.sourceOff),
                      },
                    ]}
                    onChange={(next: PresetSource) =>
                      edit((d) => ({
                        ...d,
                        presets: { ...d.presets, [preset]: next },
                      }))
                    }
                  />
                </div>
              );
            })}
          </SettingsGroup>

          <SettingsGroup>
            {(on.length > 0 || animeOn) && usual && (
              <SettingsMore
                title={intl.formatMessage(messages.requestsUse)}
                description={joined([
                  on.length > 0 &&
                    (usual.main
                      ? presetLabel(intl, usual.main)
                      : intl.formatMessage(messages.requestsKept)),
                  animeOn &&
                    (usual.anime
                      ? intl.formatMessage(
                          on.length > 0
                            ? messages.animeUses
                            : messages.animeOnly,
                          {
                            preset: presetLabel(intl, 'anime'),
                          }
                        )
                      : intl.formatMessage(
                          on.length > 0
                            ? messages.animeKept
                            : messages.requestsKept
                        )),
                ])}
              >
                {on.length > 0 && (
                  <Row
                    id="requestPreset"
                    label={intl.formatMessage(messages.requestsUse)}
                    tip={intl.formatMessage(messages.requestsUseTip)}
                  >
                    <select
                      id="requestPreset"
                      value={usual.main ?? 'keep'}
                      onChange={(e) =>
                        edit((d) => ({
                          ...d,
                          requestPreset: e.target
                            .value as Draft['requestPreset'],
                        }))
                      }
                    >
                      {on.map((preset) => (
                        <option key={preset} value={preset}>
                          {profileLabel(intl, preset, '')}
                        </option>
                      ))}
                      <option value="keep">
                        {intl.formatMessage(messages.requestsKeep)}
                      </option>
                    </select>
                  </Row>
                )}
                {animeOn && (
                  <Row
                    id="animeRequestPreset"
                    label={intl.formatMessage(messages.animeRequestsUse)}
                  >
                    <select
                      id="animeRequestPreset"
                      value={usual.anime ? 'anime' : 'keep'}
                      onChange={(e) =>
                        edit((d) => ({
                          ...d,
                          animeRequestPreset: e.target
                            .value as Draft['animeRequestPreset'],
                        }))
                      }
                    >
                      <option value="anime">
                        {profileLabel(intl, 'anime', '')}
                      </option>
                      <option value="keep">
                        {intl.formatMessage(messages.requestsKeep)}
                      </option>
                    </select>
                  </Row>
                )}
              </SettingsMore>
            )}
            {!sizesApply ? (
              <SettingsRow
                title={intl.formatMessage(messages.sizes)}
                description={intl.formatMessage(messages.sizesFixed)}
              />
            ) : (
              made.length > 0 && (
                <SettingsMore
                  title={intl.formatMessage(messages.sizes)}
                  description={
                    sizesUsed.length === 1
                      ? sizeName(sizesUsed[0])
                      : intl.formatMessage(messages.sizesMixed)
                  }
                >
                  {made.map((preset) => (
                    <PresetSizeChoice
                      key={preset}
                      kind={server.kind}
                      preset={preset}
                      value={draft.sizes[preset]}
                      fallback={draft.adjustments.fileSize}
                      onChange={(size) =>
                        edit((d) => ({
                          ...d,
                          sizes: { ...d.sizes, [preset]: size },
                        }))
                      }
                    />
                  ))}
                </SettingsMore>
              )
            )}
            <SettingsMore
              title={intl.formatMessage(messages.preferences)}
              description={joined([
                intl.formatMessage(
                  {
                    equal: messages.preferEqualShort,
                    always: messages.preferAlwaysShort,
                    none: messages.preferNoneShort,
                  }[draft.adjustments.preferUsenet]
                ),
                intl.formatMessage(
                  {
                    'english-or-original': messages.langEnglishOriginalShort,
                    original: messages.langOriginalShort,
                    any: messages.langAnyShort,
                  }[draft.adjustments.languages]
                ),
              ])}
            >
              <div className="form-row">
                <label htmlFor="preferUsenet" className="text-label">
                  {intl.formatMessage(messages.preferUsenet)}
                  <span className="label-tip">
                    {intl.formatMessage(
                      draft.adjustments.preferUsenet === 'always'
                        ? messages.preferAlwaysTip
                        : draft.adjustments.preferUsenet === 'none'
                          ? messages.preferNoneTip
                          : messages.preferEqualTip
                    )}
                  </span>
                </label>
                <div className="form-input-area">
                  <select
                    id="preferUsenet"
                    value={draft.adjustments.preferUsenet}
                    onChange={(e) =>
                      adjust(
                        'preferUsenet',
                        e.target.value as QualityAdjustments['preferUsenet']
                      )
                    }
                  >
                    <option value="equal">
                      {intl.formatMessage(messages.preferEqual)}
                    </option>
                    <option value="always">
                      {intl.formatMessage(messages.preferAlways)}
                    </option>
                    <option value="none">
                      {intl.formatMessage(messages.preferNone)}
                    </option>
                  </select>
                  {draft.adjustments.preferUsenet === 'always' && (
                    <div className="mt-2 flex items-center gap-2">
                      <label htmlFor="torrentWait" className="text-gray-300">
                        {intl.formatMessage(messages.torrentsWait)}
                      </label>
                      <input
                        id="torrentWait"
                        type="number"
                        min={0}
                        max={168}
                        step={0.5}
                        style={{ flex: '0 0 5rem', width: '5rem' }}
                        value={draft.adjustments.torrentWaitHours}
                        onChange={(e) =>
                          adjust(
                            'torrentWaitHours',
                            Math.max(
                              0,
                              Math.min(168, Number(e.target.value) || 0)
                            )
                          )
                        }
                      />
                      <span className="text-gray-300">
                        {intl.formatMessage(messages.hours)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
              <div className="form-row">
                <label htmlFor="languages" className="text-label">
                  {intl.formatMessage(messages.languages)}
                  <span className="label-tip">
                    {intl.formatMessage(messages.languagesTip)}
                  </span>
                </label>
                <div className="form-input-area">
                  <select
                    id="languages"
                    value={draft.adjustments.languages}
                    onChange={(e) =>
                      adjust(
                        'languages',
                        e.target.value as QualityAdjustments['languages']
                      )
                    }
                  >
                    <option value="english-or-original">
                      {intl.formatMessage(messages.langEnglishOriginal)}
                    </option>
                    <option value="original">
                      {intl.formatMessage(messages.langOriginal)}
                    </option>
                    <option value="any">
                      {intl.formatMessage(messages.langAny)}
                    </option>
                  </select>
                </div>
              </div>
              {checks([
                ['hdr', messages.hdr, messages.hdrTip],
                ['x265At1080p', messages.x265, messages.x265Tip],
                ['dualAudioAnime', messages.dualAudio, messages.dualAudioTip],
                ...(server.kind === 'sonarr'
                  ? ([
                      [
                        'singleEpisodes',
                        messages.singleEpisodes,
                        messages.singleEpisodesTip,
                      ],
                    ] as const)
                  : []),
              ])}
            </SettingsMore>
            <SettingsMore
              title={intl.formatMessage(messages.avoid)}
              description={intl.formatMessage(
                draft.adjustments.av1LastResort
                  ? draft.adjustments.burnedInLastResort
                    ? messages.avoidBoth
                    : messages.avoidAv1
                  : draft.adjustments.burnedInLastResort
                    ? messages.avoidBurnedIn
                    : messages.avoidNothing
              )}
            >
              {checks([
                ['burnedInLastResort', messages.burnedIn, messages.burnedInTip],
                ['av1LastResort', messages.av1, messages.av1Tip],
              ])}
            </SettingsMore>
            {/* The formats are only fetched once it has been opened. */}
            <div onClickCapture={() => setAdvanced(true)}>
              <SettingsMore
                title={intl.formatMessage(messages.advanced)}
                description={intl.formatMessage(messages.advancedNote)}
              >
                <Row
                  id="bandStep"
                  label={intl.formatMessage(messages.bandStep)}
                  tip={intl.formatMessage(messages.bandStepTip)}
                >
                  <select
                    id="bandStep"
                    className="short"
                    value={draft.bandStep}
                    onChange={(e) =>
                      edit((d) => ({
                        ...d,
                        bandStep: Number(e.target.value) as BandStep,
                      }))
                    }
                  >
                    {BAND_STEPS.map((step) => (
                      <option key={step} value={step}>
                        {step}
                      </option>
                    ))}
                  </select>
                </Row>
                {!formats ? (
                  <div className="px-4 py-3">
                    <LoadingSpinner />
                  </div>
                ) : (
                  formats.map((format) => (
                    <Row
                      key={format.key}
                      id={`format-${format.key}`}
                      label={formatLabel(intl, format.key, format.name)}
                      tip={intl.formatList(
                        [
                          format.origin === 'trash'
                            ? 'TRaSH Guides'
                            : 'Seerr AI',
                          ...format.presets.map((p) => presetLabel(intl, p)),
                        ],
                        { type: 'unit' }
                      )}
                    >
                      <select
                        id={`format-${format.key}`}
                        value={draft.nudges[format.key] ?? ''}
                        onChange={(e) =>
                          edit((d) => {
                            const nudges = { ...d.nudges };
                            if (e.target.value)
                              nudges[format.key] = e.target.value as Nudge;
                            else delete nudges[format.key];
                            return { ...d, nudges };
                          })
                        }
                      >
                        <option value="">
                          {intl.formatMessage(messages.asSet)}
                        </option>
                        <option value="up">
                          {intl.formatMessage(messages.up)}
                        </option>
                        <option value="down">
                          {intl.formatMessage(messages.down)}
                        </option>
                        <option value="never">
                          {intl.formatMessage(messages.never)}
                        </option>
                      </select>
                    </Row>
                  ))
                )}
              </SettingsMore>
            </div>
            {otherManaged.length > 0 && (
              <Row
                id="copyFrom"
                label={intl.formatMessage(messages.copyFrom)}
                tip={intl.formatMessage(messages.copyFromTip)}
              >
                <select
                  id="copyFrom"
                  value=""
                  onChange={(e) => {
                    const from = drafts[e.target.value];
                    const fromServer = data.servers.find(
                      (s) => keyOf(s) === e.target.value
                    );
                    if (!from) return;
                    edit((d) => ({
                      ...d,
                      adjustments: { ...from.adjustments },
                      nudges: { ...from.nudges },
                      bandStep: from.bandStep,
                    }));
                    addToast(
                      intl.formatMessage(messages.copied, {
                        server: fromServer?.name,
                      }),
                      { appearance: 'info', autoDismiss: true }
                    );
                  }}
                >
                  <option value="">
                    {intl.formatMessage(messages.chooseServer)}
                  </option>
                  {otherManaged.map((s) => (
                    <option key={keyOf(s)} value={keyOf(s)}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Row>
            )}
            <SettingsLinkRow
              href="/settings/backfill"
              title={intl.formatMessage(messages.lowerPreset)}
              description={intl.formatMessage(messages.lowerPresetTip)}
            />
            <SettingsRow
              title={intl.formatMessage(messages.stopManaging)}
              description={intl.formatMessage(messages.stopManagingTip, {
                app,
              })}
            >
              <Button
                buttonSize="sm"
                disabled={saving}
                onClick={() => setManaged(server, false)}
              >
                <span>{intl.formatMessage(messages.stopManaging)}</span>
              </Button>
            </SettingsRow>
          </SettingsGroup>
        </Fragment>
      )}

      <SettingsGroup
        title={intl.formatMessage(messages.trash)}
        description={intl.formatMessage(messages.trashFor)}
      >
        <Row
          id="autoApply"
          label={intl.formatMessage(messages.autoApply)}
          tip={intl.formatMessage(messages.autoApplyNote)}
        >
          <input
            id="autoApply"
            type="checkbox"
            checked={trash.autoApply}
            onChange={(e) =>
              setTrash({ ...trash, autoApply: e.target.checked })
            }
          />
        </Row>
        <Row
          id="fillGaps"
          label={intl.formatMessage(messages.fillGaps)}
          tip={intl.formatMessage(messages.fillGapsNote)}
        >
          <input
            id="fillGaps"
            type="checkbox"
            checked={trash.fillGaps}
            onChange={(e) => setTrash({ ...trash, fillGaps: e.target.checked })}
          />
        </Row>
        <SettingsRow
          title={
            trash.checkedAt
              ? intl.formatMessage(messages.lastChecked, {
                  when: relative(trash.checkedAt),
                })
              : intl.formatMessage(messages.neverChecked)
          }
          description={
            <>
              {!trash.checkedAt && (
                <span className="block">
                  {intl.formatMessage(messages.neverCheckedTip)}
                </span>
              )}
              {trash.error && trash.failedAt && (
                <span className="block text-warning-text">
                  {intl.formatMessage(messages.trashFailed, {
                    error: trash.error,
                  })}
                </span>
              )}
              <a
                href="https://trash-guides.info"
                target="_blank"
                rel="noreferrer"
                className="hover:underline"
              >
                {intl.formatMessage(messages.credit)}
              </a>
            </>
          }
        >
          <Button buttonSize="sm" onClick={checkTrash} disabled={checking}>
            <span>{intl.formatMessage(messages.checkNow)}</span>
          </Button>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup>
        {!data.history.length ? (
          <SettingsRow
            title={intl.formatMessage(messages.history)}
            description={intl.formatMessage(messages.noHistory)}
          />
        ) : (
          <SettingsMore
            title={intl.formatMessage(messages.history)}
            description={intl.formatMessage(messages.historyNote)}
          >
            {data.history.map((entry) => (
              <div key={entry.id} className="settings-row">
                <div className="min-w-0 flex-1">
                  <div className="text-strong">
                    {entry.serverName} ·{' '}
                    {entry.trash
                      ? intl.formatMessage(messages.historyTrash)
                      : intl.formatMessage(messages.historyLine, {
                          created: entry.created,
                          updated: entry.updated,
                        })}
                    {entry.moved > 0 &&
                      ` · ${intl.formatMessage(messages.historyMoved, { count: entry.moved })}`}
                  </div>
                  <div className="text-[0.8125rem] text-muted">
                    {relative(entry.createdAt)}
                    {entry.by &&
                      ` · ${intl.formatMessage(messages.historyBy, { name: entry.by })}`}
                  </div>
                </div>
                {entry.undoneAt ? (
                  <Badge badgeType="dark">
                    {intl.formatMessage(messages.undone)}
                  </Badge>
                ) : (
                  entry.canUndo && (
                    <Button buttonSize="sm" onClick={() => undo(entry)}>
                      <ArrowUturnLeftIcon />
                      <span>{intl.formatMessage(messages.undo)}</span>
                    </Button>
                  )
                )}
              </div>
            ))}
          </SettingsMore>
        )}
      </SettingsGroup>

      <SaveBar dirty={dirty}>
        <div className="flex flex-wrap items-center justify-end gap-3">
          {dirty && (
            <span className="text-sm text-yellow-300 light:text-warning-text">
              {intl.formatMessage(messages.unsaved)}
            </span>
          )}
          <Button
            buttonType="primary"
            disabled={saving || !dirty}
            onClick={() => save()}
          >
            <ArrowDownOnSquareIcon />
            <span>{intl.formatMessage(globalMessages.save)}</span>
          </Button>
        </div>
      </SaveBar>

      {previewing && server && (
        <PreviewModal
          kind={server.kind}
          serverId={server.serverId}
          serverName={server.name}
          restoreKept={previewing.restoreKept}
          onClose={() => setPreviewing(null)}
          onApplied={() => {
            setPreviewing(null);
            mutate();
          }}
        />
      )}
      {server && (
        <WhatItDoes
          kind={server.kind}
          serverId={server.serverId}
          serverName={server.name}
          preset={describing}
          choices={{
            presets: draft?.presets,
            adjustments: draft?.adjustments,
            sizes: draft?.sizes,
            nudges: draft?.nudges,
            bandStep: draft?.bandStep,
          }}
          onClose={() => setDescribing(null)}
        />
      )}
    </>
  );
};

export default SettingsQuality;
