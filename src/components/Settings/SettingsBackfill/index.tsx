import Alert from '@app/components/Common/Alert';
import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import SaveBar from '@app/components/Common/SaveBar';
import AdvancedSection from '@app/components/Settings/AdvancedSection';
import BlockedGroups from '@app/components/Settings/SettingsBackfill/BlockedGroups';
import DownloadCheck from '@app/components/Settings/SettingsBackfill/DownloadCheck';
import useSettings from '@app/hooks/useSettings';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { ArrowDownOnSquareIcon } from '@heroicons/react/24/outline';
import type { BackfillSettings } from '@server/lib/settings';
import axios from 'axios';
import { Field, Form, Formik } from 'formik';
import Link from 'next/link';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Settings.SettingsBackfill', {
  backfill: 'Backfill',
  description:
    'Searches again for titles Sonarr couldn’t find, using Prowlarr or Sonarr, Radarr and Lidarr. It checks each file and downloads only what you approve.',
  enabled: 'Enable Backfill',
  enabledTip: 'Scans run on a schedule (Settings → Jobs & Cache).',
  prowlarr: 'Prowlarr',
  prowlarrAt:
    'Searches Prowlarr at {address}. <ServicesLink>Change it in Services</ServicesLink>.',
  prowlarrMissing:
    'Prowlarr isn’t set up yet. <ServicesLink>Set it up in Settings → Services</ServicesLink>, or search with Sonarr, Radarr and Lidarr.',
  search: 'Searching',
  searchWith: 'Search with',
  searchWithTip:
    'Prowlarr searches every name a title goes by, and whole packs, so it finds more for stuck titles. Sonarr, Radarr and Lidarr search by their own IDs and know which episode, film or album each release is. Both does both, but uses more of your indexers’ searches.',
  searchArrs: 'Sonarr, Radarr and Lidarr',
  searchBoth: 'Both',
  downloads: 'Downloads',
  torrentClient: 'Torrent packs go to',
  usenetClient: 'Usenet packs go to',
  noClient: 'Not used',
  noClients: 'Add a download client under Services → Download clients first.',
  category: 'Category',
  categoryTip:
    'Keeps Backfill’s downloads apart, so Sonarr and Radarr don’t import them on their own.',
  categoryTipMusic:
    'Keeps Backfill’s downloads apart, so Sonarr, Radarr and Lidarr don’t import them on their own.',
  when: 'When a title is stuck',
  includeMovies: 'Movies too',
  includeMoviesTip: 'Also follow movies Radarr couldn’t find.',
  includeMusic: 'Music too',
  includeMusicTip: 'Also follow albums Lidarr couldn’t find.',
  stuckAfterHours: 'Hours since Sonarr’s or Radarr’s last search',
  newReleaseWaitHours:
    'Hours a new episode or film is left to Sonarr or Radarr once it’s out',
  searchAfterArr: 'Search right after Sonarr, Radarr or Lidarr finds nothing',
  searchAfterArrTip:
    'For titles requested in the last 3 days: search about 20 minutes after Sonarr, Radarr or Lidarr comes up empty, instead of waiting for the hours above and the next scan. Each title is searched this way once.',
  includeCutoffUnmet: 'Treat files below the cutoff as gaps',
  includeCutoffUnmetTip: 'Off: packs that only upgrade files aren’t offered.',
  includeSpecials: 'Include specials (season 0)',
  searchesPerScan: 'Titles searched per scan',
  researchAfterDays: 'Days before searching a title again',
  archiveOrg: 'Internet Archive',
  archiveOrgEnabled: 'Search archive.org when nothing usable is found',
  archiveOrgEnabledTip:
    'Looks for films, TV episodes and music that people uploaded to the Internet Archive (archive.org), with strict matching. Anything it finds waits for your approval, with its licence and collection shown. Nothing downloads on its own. Downloads go to the torrent client above (not rTorrent, which can’t download from archive.org’s servers).',
  archiveOrgMovies: 'Movies',
  archiveOrgSeries: 'TV episodes',
  archiveOrgMusic: 'Music',
  approval: 'Approval',
  autoApprove: 'Approve some packs automatically',
  autoApproveTip:
    'Packs that only fill gaps, within this score and size. Anything else waits for an admin.',
  replaceFailed: 'Replace failed downloads',
  replaceFailedTip:
    'When a download fails or stalls, the next pack within the score and size below replaces it.',
  minScore: 'Minimum score',
  maxSizeGb: 'Largest download (GB)',
  safety: 'Limits',
  maxActiveJobs: 'Series downloads running at once, per client',
  maxActiveJobsTip:
    'Counted for torrents and Usenet apart. A download being imported does not count.',
  maxMovieJobs: 'Movie downloads running at once, per client',
  maxMusicJobs: 'Music downloads running at once, per client',
  maxMusicJobsTip: 'Albums, and songs taken from albums.',
  stallHours: 'Give up on a torrent after this many hours without progress',
  stallHoursTip:
    'Also gives up when no one sharing it has had a complete copy for that long. Paused or queued time doesn’t count. 0 waits forever.',
  slowHours: 'Give up on a torrent that would take longer than this many hours',
  slowHoursTip:
    'Judged by its speed over the last four hours. Paused or queued time doesn’t count. 0 never gives up.',
  minFreeSpaceGb: 'Keep free on the series’ disk (GB)',
  stepDown: 'Step down a quality preset',
  stepDownTip:
    'If nothing can be downloaded for a title on one of Seerr AI’s quality presets (Settings → Quality), it moves to the next looser preset. It moves back once something downloads.',
  stepDownDays: 'Days before it steps down',
  historyDays: 'Days to keep finished downloads',
  historyDaysTip:
    'Older ones are removed nightly; packs you turned down are kept. 0 keeps everything.',
  saved: 'Backfill settings saved.',
  saveFailed: 'Backfill settings could not be saved.',
  loadFailed: 'Backfill settings could not be loaded.',
  openBackfill: 'Open Backfill',
  agent: 'Admin agent',
  agentTip:
    'An AI that keeps looking when Backfill finds nothing. Needs AI and Admin Agent on. It never replaces or deletes anything without your approval.',
  agentAutoRun: 'Step in on its own',
  agentAutoRunTip:
    'Steps in when Backfill finds nothing for a requested or reported title. Off: only when an admin asks, or for Catch New Episodes when that is on.',
  agentMaxAutoRunsPerDay: 'Times it may start on its own in a day',
  agentMaxGrabsPerDay: 'Downloads it may start in a day',
  agentMaxSizeGb: 'Largest download it may start (GB)',
  agentMaxSteps: 'Steps it may take in one go',
  agentAutoContinue: 'Times it carries on by itself',
  agentAutoContinueTip:
    'Extra tries it makes on its own after running out of steps, if the last one started a download. 0 waits for you.',
  agentKeepDays: 'Days to keep finished conversations',
  agentKeepDaysTip:
    'Older ones are deleted; 0 keeps them. Downloads are never touched.',
  agentInstructions: 'Standing instructions',
  agentInstructionsTip:
    'Standing rules in your words, such as “prefer usenet” or “nothing under 720p”.',
  agentMaxStepsTip:
    'Each decision it makes is one step. Fewer steps cost less.',
  agentFailedReplacementsPerDay:
    'Failed downloads it replaces for a title in a day',
  agentFailedReplacementsPerDayTip:
    'After that it stops for the day and tries again on a later round.',
  failedPerDay: 'Failed downloads per title in a day',
  failedPerDayTip:
    'Past this, Backfill stops replacing a title’s failed downloads until the next day.',
  catchNew: 'Catch New Episodes',
  catchNewEnabled: 'Catch New Episodes',
  catchNewTip:
    'When a new episode airs, Seerr asks Sonarr to search for it. If Sonarr refuses what it finds, or nothing has arrived after {hours} hours, the AI fetches it.',
  catchNewShows: 'Which shows',
  catchNewShowsTip:
    'A show’s own Backfill box can turn it on or off; off always wins.',
  catchNewRequested: 'Requested shows',
  catchNewAll: 'All monitored shows',
  catchNewTicked: 'Only shows ticked',
  catchNewFirstCheckHours: 'First check, hours after airing',
  catchNewRecheckHours: 'Check again if nothing is found, hours after airing',
  catchNewRecheckHoursTip: 'Separate with commas, such as 3, 6.',
  catchNewAiAfterHours: 'AI steps in after, hours',
});

interface Shown extends Omit<BackfillSettings, 'prowlarr'> {
  prowlarr: BackfillSettings['prowlarr'] & { hasApiKey: boolean };
  torrentClients: { id: number; name: string }[];
  usenetClients: { id: number; name: string }[];
}

/**
 * The chosen client, or "Not used" for none or a removed one, so the form can
 * still be saved.
 */
const chosen = (id: number | null, clients: { id: number }[]): number | '' =>
  id !== null && clients.some((c) => c.id === id) ? id : '';

const SettingsBackfill = () => {
  const intl = useIntl();
  const { currentSettings } = useSettings();
  const musicReady = !!currentSettings.musicReady;
  const { addToast } = useToasts();
  const { data, error, mutate } = useSWR<Shown>('/api/v1/settings/backfill');

  if (!data && !error) return <LoadingSpinner />;
  if (!data) {
    return (
      <Alert type="error" title={intl.formatMessage(messages.loadFailed)} />
    );
  }

  const noClients = !data.torrentClients.length && !data.usenetClients.length;
  // Prowlarr is set up in Services; here, only whether it is.
  const prowlarrReady = !!data.prowlarr.hostname && data.prowlarr.hasApiKey;
  const prowlarrAddress = `${data.prowlarr.useSsl ? 'https' : 'http'}://${
    data.prowlarr.hostname
  }:${data.prowlarr.port}${data.prowlarr.urlBase}`;

  return (
    <>
      <div className="mb-6">
        <h3 className="heading">{intl.formatMessage(messages.backfill)}</h3>
        <p className="description">
          {intl.formatMessage(messages.description)}{' '}
          <Link
            href="/backfill"
            className="text-indigo-400 hover:underline light:text-accent-text"
          >
            {intl.formatMessage(messages.openBackfill)}
          </Link>
        </p>
      </div>
      <Formik
        initialValues={{
          ...data,
          torrentClientId: chosen(data.torrentClientId, data.torrentClients),
          usenetClientId: chosen(data.usenetClientId, data.usenetClients),
          catchNewRecheck: data.catchNew.recheckHours.join(', '),
        }}
        enableReinitialize
        onSubmit={async (values) => {
          try {
            await axios.put('/api/v1/settings/backfill', {
              enabled: values.enabled,
              searchWith: values.searchWith,
              torrentClientId:
                values.torrentClientId === ''
                  ? null
                  : Number(values.torrentClientId),
              usenetClientId:
                values.usenetClientId === ''
                  ? null
                  : Number(values.usenetClientId),
              category: values.category,
              includeMovies: values.includeMovies,
              includeMusic: values.includeMusic,
              stuckAfterHours: Number(values.stuckAfterHours),
              newReleaseWaitHours: Number(values.newReleaseWaitHours),
              searchAfterArr: values.searchAfterArr,
              includeCutoffUnmet: values.includeCutoffUnmet,
              includeSpecials: values.includeSpecials,
              searchesPerScan: Number(values.searchesPerScan),
              researchAfterDays: Number(values.researchAfterDays),
              autoApprove: {
                enabled: values.autoApprove.enabled,
                minScore: Number(values.autoApprove.minScore),
                maxSizeGb: Number(values.autoApprove.maxSizeGb),
              },
              maxActiveJobs: Number(values.maxActiveJobs),
              maxMovieJobs: Number(values.maxMovieJobs),
              maxMusicJobs: Number(values.maxMusicJobs),
              minFreeSpaceGb: Number(values.minFreeSpaceGb),
              stallHours: Number(values.stallHours),
              slowHours: Number(values.slowHours),
              replaceFailed: values.replaceFailed,
              stepDown: {
                enabled: values.stepDown.enabled,
                days: Number(values.stepDown.days),
              },
              archiveOrg: {
                enabled: values.archiveOrg.enabled,
                movies: values.archiveOrg.movies,
                series: values.archiveOrg.series,
                music: values.archiveOrg.music,
              },
              historyDays: Number(values.historyDays),
              failedPerDay: Number(values.failedPerDay),
              catchNew: {
                enabled: values.catchNew.enabled,
                shows: values.catchNew.shows,
                firstCheckHours: Number(values.catchNew.firstCheckHours),
                recheckHours: values.catchNewRecheck
                  .split(/[\s,]+/)
                  .filter(Boolean)
                  .map(Number),
                aiAfterHours: Number(values.catchNew.aiAfterHours),
              },
              agent: {
                autoRun: values.agent.autoRun,
                maxAutoRunsPerDay: Number(values.agent.maxAutoRunsPerDay),
                maxGrabsPerDay: Number(values.agent.maxGrabsPerDay),
                maxSizeGb: Number(values.agent.maxSizeGb),
                maxSteps: Number(values.agent.maxSteps),
                autoContinue: Number(values.agent.autoContinue),
                instructions: values.agent.instructions ?? '',
                keepDays: Number(values.agent.keepDays),
                failedReplacementsPerDay: Number(
                  values.agent.failedReplacementsPerDay
                ),
              },
            });
            addToast(intl.formatMessage(messages.saved), {
              appearance: 'success',
              autoDismiss: true,
            });
          } catch (e) {
            addToast(
              axios.isAxiosError(e) && e.response?.data?.message
                ? String(e.response.data.message)
                : intl.formatMessage(messages.saveFailed),
              { appearance: 'error', autoDismiss: true }
            );
          } finally {
            void mutate();
          }
        }}
      >
        {({ values, setFieldValue, isSubmitting }) => {
          const checkbox = (name: string, value: boolean) => (
            <Field
              type="checkbox"
              id={name}
              name={name}
              onChange={() => setFieldValue(name, !value)}
            />
          );
          return (
            <Form className="section">
              <div className="form-row">
                <label htmlFor="enabled" className="checkbox-label">
                  {intl.formatMessage(messages.enabled)}
                  <span className="label-tip">
                    {intl.formatMessage(messages.enabledTip)}
                  </span>
                </label>
                <div className="form-input-area">
                  {checkbox('enabled', values.enabled)}
                </div>
              </div>

              <h4 className="mt-8 text-lg font-semibold text-gray-200">
                {intl.formatMessage(messages.search)}
              </h4>
              <div className="form-row">
                <label htmlFor="searchWith" className="text-label">
                  {intl.formatMessage(messages.searchWith)}
                  <span className="label-tip">
                    {intl.formatMessage(messages.searchWithTip)}
                  </span>
                </label>
                <div className="form-input-area">
                  <Field as="select" id="searchWith" name="searchWith">
                    <option value="prowlarr">
                      {intl.formatMessage(messages.prowlarr)}
                    </option>
                    <option value="arrs">
                      {intl.formatMessage(messages.searchArrs)}
                    </option>
                    <option value="both">
                      {intl.formatMessage(messages.searchBoth)}
                    </option>
                  </Field>
                </div>
              </div>
              {/* Only a choice that searches Prowlarr needs it. */}
              {values.searchWith !== 'arrs' && (
                <p
                  className={`mt-2 text-sm ${
                    prowlarrReady
                      ? 'text-gray-400'
                      : 'text-yellow-300 light:text-warning-text'
                  }`}
                >
                  {intl.formatMessage(
                    prowlarrReady
                      ? messages.prowlarrAt
                      : messages.prowlarrMissing,
                    {
                      address: prowlarrAddress,
                      ServicesLink: (msg: React.ReactNode) => (
                        <Link
                          href="/settings/services"
                          className="text-indigo-400 hover:underline light:text-accent-text"
                        >
                          {msg}
                        </Link>
                      ),
                    }
                  )}
                </p>
              )}

              <h4 className="mt-8 text-lg font-semibold text-gray-200">
                {intl.formatMessage(messages.downloads)}
              </h4>
              {noClients && (
                <div className="mt-4">
                  <Alert
                    type="warning"
                    title={intl.formatMessage(messages.noClients)}
                  />
                </div>
              )}
              <div className="form-row">
                <label htmlFor="torrentClientId" className="text-label">
                  {intl.formatMessage(messages.torrentClient)}
                </label>
                <div className="form-input-area">
                  <Field
                    as="select"
                    id="torrentClientId"
                    name="torrentClientId"
                  >
                    <option value="">
                      {intl.formatMessage(messages.noClient)}
                    </option>
                    {data.torrentClients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Field>
                </div>
              </div>
              <div className="form-row">
                <label htmlFor="usenetClientId" className="text-label">
                  {intl.formatMessage(messages.usenetClient)}
                </label>
                <div className="form-input-area">
                  <Field as="select" id="usenetClientId" name="usenetClientId">
                    <option value="">
                      {intl.formatMessage(messages.noClient)}
                    </option>
                    {data.usenetClients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Field>
                </div>
              </div>
              <div className="form-row">
                <label htmlFor="category" className="text-label">
                  {intl.formatMessage(messages.category)}
                  <span className="label-tip">
                    {intl.formatMessage(
                      musicReady
                        ? messages.categoryTipMusic
                        : messages.categoryTip
                    )}
                  </span>
                </label>
                <div className="form-input-area">
                  <div className="form-input-field">
                    <Field id="category" name="category" type="text" />
                  </div>
                </div>
              </div>

              <h4 className="mt-8 text-lg font-semibold text-gray-200">
                {intl.formatMessage(messages.when)}
              </h4>
              {(
                [
                  ['stuckAfterHours', messages.stuckAfterHours],
                  ['newReleaseWaitHours', messages.newReleaseWaitHours],
                ] as const
              ).map(([name, label]) => (
                <div className="form-row" key={name}>
                  <label htmlFor={name} className="text-label">
                    {intl.formatMessage(label)}
                  </label>
                  <div className="form-input-area">
                    <Field
                      id={name}
                      name={name}
                      type="text"
                      inputMode="numeric"
                      className="short"
                    />
                  </div>
                </div>
              ))}
              <div className="form-row">
                <label htmlFor="searchAfterArr" className="checkbox-label">
                  {intl.formatMessage(messages.searchAfterArr)}
                  <span className="label-tip">
                    {intl.formatMessage(messages.searchAfterArrTip)}
                  </span>
                </label>
                <div className="form-input-area">
                  {checkbox('searchAfterArr', values.searchAfterArr)}
                </div>
              </div>
              <div className="form-row">
                <label htmlFor="includeMovies" className="checkbox-label">
                  {intl.formatMessage(messages.includeMovies)}
                  <span className="label-tip">
                    {intl.formatMessage(messages.includeMoviesTip)}
                  </span>
                </label>
                <div className="form-input-area">
                  {checkbox('includeMovies', values.includeMovies)}
                </div>
              </div>
              {musicReady && (
                <div className="form-row">
                  <label htmlFor="includeMusic" className="checkbox-label">
                    {intl.formatMessage(messages.includeMusic)}
                    <span className="label-tip">
                      {intl.formatMessage(messages.includeMusicTip)}
                    </span>
                  </label>
                  <div className="form-input-area">
                    {checkbox('includeMusic', values.includeMusic)}
                  </div>
                </div>
              )}
              <div className="form-row">
                <label htmlFor="includeCutoffUnmet" className="checkbox-label">
                  {intl.formatMessage(messages.includeCutoffUnmet)}
                  <span className="label-tip">
                    {intl.formatMessage(messages.includeCutoffUnmetTip)}
                  </span>
                </label>
                <div className="form-input-area">
                  {checkbox('includeCutoffUnmet', values.includeCutoffUnmet)}
                </div>
              </div>

              <h4 className="mt-8 text-lg font-semibold text-gray-200">
                {intl.formatMessage(messages.archiveOrg)}
              </h4>
              <div className="form-row">
                <label htmlFor="archiveOrg.enabled" className="checkbox-label">
                  {intl.formatMessage(messages.archiveOrgEnabled)}
                  <span className="label-tip">
                    {intl.formatMessage(messages.archiveOrgEnabledTip)}
                  </span>
                </label>
                <div className="form-input-area">
                  {checkbox('archiveOrg.enabled', values.archiveOrg.enabled)}
                </div>
              </div>
              {values.archiveOrg.enabled &&
                (
                  [
                    ['movies', messages.archiveOrgMovies],
                    ['series', messages.archiveOrgSeries],
                    ...(musicReady
                      ? ([['music', messages.archiveOrgMusic]] as const)
                      : []),
                  ] as const
                ).map(([kind, label]) => (
                  <div className="form-row" key={kind}>
                    <label
                      htmlFor={`archiveOrg.${kind}`}
                      className="checkbox-label"
                    >
                      {intl.formatMessage(label)}
                    </label>
                    <div className="form-input-area">
                      {checkbox(`archiveOrg.${kind}`, values.archiveOrg[kind])}
                    </div>
                  </div>
                ))}

              <h4 className="mt-8 text-lg font-semibold text-gray-200">
                {intl.formatMessage(messages.approval)}
              </h4>
              <div className="form-row">
                <label htmlFor="autoApprove.enabled" className="checkbox-label">
                  {intl.formatMessage(messages.autoApprove)}
                  <span className="label-tip">
                    {intl.formatMessage(messages.autoApproveTip)}
                  </span>
                </label>
                <div className="form-input-area">
                  {checkbox('autoApprove.enabled', values.autoApprove.enabled)}
                </div>
              </div>
              <div className="form-row">
                <label htmlFor="replaceFailed" className="checkbox-label">
                  {intl.formatMessage(messages.replaceFailed)}
                  <span className="label-tip">
                    {intl.formatMessage(messages.replaceFailedTip)}
                  </span>
                </label>
                <div className="form-input-area">
                  {checkbox('replaceFailed', values.replaceFailed)}
                </div>
              </div>
              <div className="form-row">
                <label htmlFor="stepDown.enabled" className="checkbox-label">
                  {intl.formatMessage(messages.stepDown)}
                  <span className="label-tip">
                    {intl.formatMessage(messages.stepDownTip)}
                  </span>
                </label>
                <div className="form-input-area">
                  {checkbox('stepDown.enabled', values.stepDown.enabled)}
                </div>
              </div>
              {values.stepDown.enabled && (
                <div className="form-row">
                  <label htmlFor="stepDown.days" className="text-label">
                    {intl.formatMessage(messages.stepDownDays)}
                  </label>
                  <div className="form-input-area">
                    <Field
                      id="stepDown.days"
                      name="stepDown.days"
                      type="text"
                      inputMode="numeric"
                      className="short"
                    />
                  </div>
                </div>
              )}
              {(values.autoApprove.enabled || values.replaceFailed) && (
                <>
                  <div className="form-row">
                    <label
                      htmlFor="autoApprove.minScore"
                      className="text-label"
                    >
                      {intl.formatMessage(messages.minScore)}
                    </label>
                    <div className="form-input-area">
                      <Field
                        id="autoApprove.minScore"
                        name="autoApprove.minScore"
                        type="text"
                        inputMode="numeric"
                        className="short"
                      />
                    </div>
                  </div>
                  <div className="form-row">
                    <label
                      htmlFor="autoApprove.maxSizeGb"
                      className="text-label"
                    >
                      {intl.formatMessage(messages.maxSizeGb)}
                    </label>
                    <div className="form-input-area">
                      <Field
                        id="autoApprove.maxSizeGb"
                        name="autoApprove.maxSizeGb"
                        type="text"
                        inputMode="numeric"
                        className="short"
                      />
                    </div>
                  </div>
                </>
              )}

              <h4 className="mt-8 text-lg font-semibold text-gray-200">
                {intl.formatMessage(messages.agent)}
              </h4>
              <p className="description">
                {intl.formatMessage(messages.agentTip)}
              </p>
              <div className="form-row">
                <label htmlFor="agent.autoRun" className="checkbox-label">
                  {intl.formatMessage(messages.agentAutoRun)}
                  <span className="label-tip">
                    {intl.formatMessage(messages.agentAutoRunTip)}
                  </span>
                </label>
                <div className="form-input-area">
                  {checkbox('agent.autoRun', values.agent.autoRun)}
                </div>
              </div>
              <div className="form-row">
                <label htmlFor="agent.instructions" className="text-label">
                  {intl.formatMessage(messages.agentInstructions)}
                  <span className="label-tip">
                    {intl.formatMessage(messages.agentInstructionsTip)}
                  </span>
                </label>
                <div className="form-input-area">
                  <Field
                    as="textarea"
                    id="agent.instructions"
                    name="agent.instructions"
                    rows={4}
                    maxLength={2000}
                  />
                </div>
              </div>

              <h4 className="mt-8 text-lg font-semibold text-gray-200">
                {intl.formatMessage(messages.catchNew)}
              </h4>
              <div className="form-row">
                <label htmlFor="catchNew.enabled" className="checkbox-label">
                  {intl.formatMessage(messages.catchNewEnabled)}
                  <span className="label-tip">
                    {intl.formatMessage(messages.catchNewTip, {
                      hours: values.catchNew.aiAfterHours,
                    })}
                  </span>
                </label>
                <div className="form-input-area">
                  {checkbox('catchNew.enabled', values.catchNew.enabled)}
                </div>
              </div>
              {values.catchNew.enabled && (
                <div className="form-row">
                  <label htmlFor="catchNew.shows" className="text-label">
                    {intl.formatMessage(messages.catchNewShows)}
                    <span className="label-tip">
                      {intl.formatMessage(messages.catchNewShowsTip)}
                    </span>
                  </label>
                  <div className="form-input-area">
                    <Field
                      as="select"
                      id="catchNew.shows"
                      name="catchNew.shows"
                    >
                      <option value="requested">
                        {intl.formatMessage(messages.catchNewRequested)}
                      </option>
                      <option value="all">
                        {intl.formatMessage(messages.catchNewAll)}
                      </option>
                      <option value="ticked">
                        {intl.formatMessage(messages.catchNewTicked)}
                      </option>
                    </Field>
                  </div>
                </div>
              )}

              <AdvancedSection>
                <h4 className="mt-6 text-base font-semibold text-gray-300">
                  {intl.formatMessage(messages.catchNew)}
                </h4>
                {(
                  [
                    [
                      'catchNew.firstCheckHours',
                      messages.catchNewFirstCheckHours,
                      undefined,
                    ],
                    [
                      'catchNewRecheck',
                      messages.catchNewRecheckHours,
                      messages.catchNewRecheckHoursTip,
                    ],
                    [
                      'catchNew.aiAfterHours',
                      messages.catchNewAiAfterHours,
                      undefined,
                    ],
                  ] as const
                ).map(([name, label, tip]) => (
                  <div className="form-row" key={name}>
                    <label htmlFor={name} className="text-label">
                      {intl.formatMessage(label)}
                      {tip && (
                        <span className="label-tip">
                          {intl.formatMessage(tip)}
                        </span>
                      )}
                    </label>
                    <div className="form-input-area">
                      <Field
                        id={name}
                        name={name}
                        type="text"
                        inputMode={
                          name === 'catchNewRecheck' ? 'text' : 'numeric'
                        }
                        className="short"
                      />
                    </div>
                  </div>
                ))}
                <h4 className="mt-6 text-base font-semibold text-gray-300">
                  {intl.formatMessage(messages.when)}
                </h4>
                {(
                  [
                    ['searchesPerScan', messages.searchesPerScan],
                    ['researchAfterDays', messages.researchAfterDays],
                  ] as const
                ).map(([name, label]) => (
                  <div className="form-row" key={name}>
                    <label htmlFor={name} className="text-label">
                      {intl.formatMessage(label)}
                    </label>
                    <div className="form-input-area">
                      <Field
                        id={name}
                        name={name}
                        type="text"
                        inputMode="numeric"
                        className="short"
                      />
                    </div>
                  </div>
                ))}
                <div className="form-row">
                  <label htmlFor="includeSpecials" className="checkbox-label">
                    {intl.formatMessage(messages.includeSpecials)}
                  </label>
                  <div className="form-input-area">
                    {checkbox('includeSpecials', values.includeSpecials)}
                  </div>
                </div>
                <h4 className="mt-6 text-base font-semibold text-gray-300">
                  {intl.formatMessage(messages.safety)}
                </h4>
                {(
                  [
                    [
                      'maxActiveJobs',
                      messages.maxActiveJobs,
                      messages.maxActiveJobsTip,
                    ],
                    ['maxMovieJobs', messages.maxMovieJobs, undefined],
                    ...(musicReady
                      ? ([
                          [
                            'maxMusicJobs',
                            messages.maxMusicJobs,
                            messages.maxMusicJobsTip,
                          ],
                        ] as const)
                      : []),
                    ['minFreeSpaceGb', messages.minFreeSpaceGb, undefined],
                    ['stallHours', messages.stallHours, messages.stallHoursTip],
                    ['slowHours', messages.slowHours, messages.slowHoursTip],
                    [
                      'failedPerDay',
                      messages.failedPerDay,
                      messages.failedPerDayTip,
                    ],
                    [
                      'historyDays',
                      messages.historyDays,
                      messages.historyDaysTip,
                    ],
                  ] as const
                ).map(([name, label, tip]) => (
                  <div className="form-row" key={name}>
                    <label htmlFor={name} className="text-label">
                      {intl.formatMessage(label)}
                      {tip && (
                        <span className="label-tip">
                          {intl.formatMessage(tip)}
                        </span>
                      )}
                    </label>
                    <div className="form-input-area">
                      <Field
                        id={name}
                        name={name}
                        type="text"
                        inputMode="numeric"
                        className="short"
                      />
                    </div>
                  </div>
                ))}
                <h4 className="mt-6 text-base font-semibold text-gray-300">
                  {intl.formatMessage(messages.agent)}
                </h4>
                {(
                  [
                    [
                      'agent.maxAutoRunsPerDay',
                      messages.agentMaxAutoRunsPerDay,
                      undefined,
                    ],
                    [
                      'agent.maxGrabsPerDay',
                      messages.agentMaxGrabsPerDay,
                      undefined,
                    ],
                    ['agent.maxSizeGb', messages.agentMaxSizeGb, undefined],
                    [
                      'agent.maxSteps',
                      messages.agentMaxSteps,
                      messages.agentMaxStepsTip,
                    ],
                    [
                      'agent.autoContinue',
                      messages.agentAutoContinue,
                      messages.agentAutoContinueTip,
                    ],
                    [
                      'agent.failedReplacementsPerDay',
                      messages.agentFailedReplacementsPerDay,
                      messages.agentFailedReplacementsPerDayTip,
                    ],
                    [
                      'agent.keepDays',
                      messages.agentKeepDays,
                      messages.agentKeepDaysTip,
                    ],
                  ] as const
                ).map(([name, label, tip]) => (
                  <div className="form-row" key={name}>
                    <label htmlFor={name} className="text-label">
                      {intl.formatMessage(label)}
                      {tip && (
                        <span className="label-tip">
                          {intl.formatMessage(tip)}
                        </span>
                      )}
                    </label>
                    <div className="form-input-area">
                      <Field
                        id={name}
                        name={name}
                        type="text"
                        inputMode="numeric"
                        className="short"
                      />
                    </div>
                  </div>
                ))}
              </AdvancedSection>

              <SaveBar>
                <div className="flex justify-end">
                  <span className="ml-3 inline-flex rounded-md shadow-xs">
                    <Button
                      buttonType="primary"
                      type="submit"
                      disabled={isSubmitting}
                    >
                      <ArrowDownOnSquareIcon />
                      <span>
                        {intl.formatMessage(
                          isSubmitting
                            ? globalMessages.saving
                            : globalMessages.save
                        )}
                      </span>
                    </Button>
                  </span>
                </div>
              </SaveBar>
            </Form>
          );
        }}
      </Formik>
      <DownloadCheck initial={data.downloadCheck?.mode ?? 'off'} />
      <BlockedGroups initial={data.blockedGroups ?? []} />
    </>
  );
};

export default SettingsBackfill;
