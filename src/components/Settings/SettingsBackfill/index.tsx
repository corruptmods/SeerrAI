import Alert from '@app/components/Common/Alert';
import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import SaveBar from '@app/components/Common/SaveBar';
import {
  SettingsGroup,
  SettingsMore,
} from '@app/components/Common/SettingsCards';
import BlockedGroups from '@app/components/Settings/SettingsBackfill/BlockedGroups';
import DownloadCheck from '@app/components/Settings/SettingsBackfill/DownloadCheck';
import {
  backfillFormValues,
  backfillProblems,
  recheckHours,
  type BackfillFormValues,
  type BackfillProblem,
  type ShownBackfillSettings,
} from '@app/components/Settings/SettingsBackfill/formValues';
import useSettings from '@app/hooks/useSettings';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { ArrowDownOnSquareIcon } from '@heroicons/react/24/outline';
import axios from 'axios';
import { Field, Form, Formik, getIn, setIn, useFormikContext } from 'formik';
import Link from 'next/link';
import type { MessageDescriptor } from 'react-intl';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Settings.SettingsBackfill', {
  backfill: 'Backfill',
  about: 'Finds titles Sonarr, Radarr and Lidarr couldn’t.',
  enabledTip: 'Searches for stuck titles on a schedule',
  howItWorks: 'How it works for you',
  nothingSet: 'None',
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
  searchProwlarrMissing: 'Prowlarr isn’t set up yet',
  archiveOn: 'Internet Archive on',
  archiveOff: 'Internet Archive off',
  downloadClients: 'Download clients',
  torrentsTo: '{client} for torrents',
  usenetTo: '{client} for Usenet',
  torrentClient: 'Torrent packs go to',
  usenetClient: 'Usenet packs go to',
  noClient: 'Not used',
  noClients: 'Add a download client under Services → Download clients first.',
  category: 'Category',
  categoryTip:
    'Keeps Backfill’s downloads apart, so Sonarr and Radarr don’t import them on their own.',
  categoryTipMusic:
    'Keeps Backfill’s downloads apart, so Sonarr, Radarr and Lidarr don’t import them on their own.',
  whenStuck: 'When a title counts as stuck',
  whenStuckSummary:
    '{hours, plural, one {# hour} other {# hours}} after the last search · new releases wait {wait}',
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
  searchesPerScanTip: 'Scans run on a schedule (Settings → Jobs & Cache).',
  researchAfterDays: 'Days before searching a title again',
  archiveOrgEnabled: 'Search archive.org when nothing usable is found',
  archiveOrgExplain:
    'Looks for films, TV episodes and music people uploaded to the Internet Archive, with strict matching. Finds always wait for your approval, with their licence and collection shown. Downloads go to your torrent client (not rTorrent, which can’t download from archive.org’s servers).',
  archiveOrgMovies: 'Movies',
  archiveOrgSeries: 'TV episodes',
  archiveOrgMusic: 'Music',
  approval: 'Approval',
  approveAll: 'You approve every pack',
  approveSome: 'Some packs are approved automatically',
  failedReplaced: 'failed downloads are replaced',
  failedLeft: 'failed downloads aren’t replaced',
  autoApprove: 'Approve some packs automatically',
  autoApproveTip:
    'Packs that only fill gaps, within this score and size. Anything else waits for an admin.',
  replaceFailed: 'Replace failed downloads',
  replaceFailedTip:
    'When a download fails or stalls, the next pack within the score and size below replaces it.',
  minScore: 'Minimum score',
  maxSizeGb: 'Largest download (GB)',
  advanced: 'Advanced',
  advancedSummary: 'Limits and timings; the defaults suit most servers',
  scans: 'Scans',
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
  letAiStepIn: 'Let the AI step in',
  letAiStepInTip: 'When Backfill finds nothing',
  lowerQuality: 'Let it take lower quality for older titles',
  lowerQualityTip:
    'When nothing meets the quality profile, missing episodes and films that came out over a year ago are downloaded in lower quality. Files you have are never replaced, and Sonarr and Radarr can still upgrade them. Off, you’re asked first.',
  agentAbout:
    'The Admin Agent looks further for requested and reported titles. It needs AI and Admin Agent on, and never replaces or deletes anything without your approval. With “Let the AI step in” off, it runs only when an admin asks, or for Catch New Episodes.',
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
  aiInstructions: 'Instructions for the AI',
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
  catchNewShort: 'If Sonarr can’t get a new episode, the AI does',
  newEpisodes: 'New episodes',
  newEpisodesOff: 'Catch New Episodes is off',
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
  wholeNumber: 'Enter a whole number from {min} to {max}.',
  anyNumber: 'Enter a number from {min} to {max}.',
  badCategory:
    'Use letters, numbers, dots, dashes or underscores, up to 60 characters.',
  badRecheck: 'Enter up to 6 numbers from 0 to 168.',
  checkFields: 'Some fields need another look.',
});

const problemText = (
  intl: ReturnType<typeof useIntl>,
  problem: BackfillProblem
) =>
  problem.kind === 'number'
    ? intl.formatMessage(
        problem.whole ? messages.wholeNumber : messages.anyNumber,
        { min: problem.min, max: problem.max }
      )
    : intl.formatMessage(
        problem.kind === 'category' ? messages.badCategory : messages.badRecheck
      );

interface RowProps {
  name: string;
  label: MessageDescriptor;
  tip?: MessageDescriptor;
}

const RowLabel = ({ name, label, tip }: RowProps) => {
  const intl = useIntl();
  return (
    <label htmlFor={name} className="text-label">
      {intl.formatMessage(label)}
      {tip && <span className="label-tip">{intl.formatMessage(tip)}</span>}
    </label>
  );
};

const SwitchRow = (props: RowProps) => {
  const { values, setFieldValue } = useFormikContext<BackfillFormValues>();
  return (
    <div className="form-row">
      <RowLabel {...props} />
      <div className="form-input-area">
        <Field
          type="checkbox"
          id={props.name}
          name={props.name}
          onChange={() => setFieldValue(props.name, !getIn(values, props.name))}
        />
      </div>
    </div>
  );
};

const TextRow = ({
  inputMode = 'numeric',
  short = true,
  ...props
}: RowProps & { inputMode?: 'numeric' | 'text'; short?: boolean }) => {
  const { errors, touched } = useFormikContext<BackfillFormValues>();
  const error = getIn(touched, props.name) && getIn(errors, props.name);
  return (
    <div className="form-row">
      <RowLabel {...props} />
      <div className="form-input-area">
        <Field
          id={props.name}
          name={props.name}
          type="text"
          inputMode={inputMode}
          className={short ? 'short' : undefined}
          aria-invalid={!!error}
          aria-describedby={error ? `${props.name}-error` : undefined}
        />
        {error && (
          <div
            id={`${props.name}-error`}
            className={`error ${short ? 'sm:text-right' : ''}`}
          >
            {error}
          </div>
        )}
      </div>
    </div>
  );
};

const SelectRow = ({
  children,
  ...props
}: RowProps & { children: React.ReactNode }) => (
  <div className="form-row">
    <RowLabel {...props} />
    <div className="form-input-area">
      <Field as="select" id={props.name} name={props.name}>
        {children}
      </Field>
    </div>
  </div>
);

/** A heading or a note between the rows inside an opened row. */
const RowNote = ({
  heading,
  children,
}: {
  heading?: boolean;
  children: React.ReactNode;
}) =>
  heading ? (
    <h5 className="px-4 pt-5 pb-2 text-[0.8125rem] font-semibold text-muted sm:px-[1.125rem]">
      {children}
    </h5>
  ) : (
    <p className="px-4 py-3 text-[0.8125rem] text-muted sm:px-[1.125rem]">
      {children}
    </p>
  );

const SettingsBackfill = () => {
  const intl = useIntl();
  const { currentSettings } = useSettings();
  const musicReady = !!currentSettings.musicReady;
  const { addToast } = useToasts();
  const { data, error, mutate } = useSWR<ShownBackfillSettings>(
    '/api/v1/settings/backfill'
  );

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
      <div>
        <h3 className="heading">{intl.formatMessage(messages.backfill)}</h3>
        <p className="description">
          {intl.formatMessage(messages.about)}{' '}
          <Link
            href="/backfill"
            className="text-indigo-400 hover:underline light:text-accent-text"
          >
            {intl.formatMessage(messages.openBackfill)}
          </Link>
        </p>
      </div>
      <Formik
        initialValues={backfillFormValues(data)}
        enableReinitialize
        validate={(values) =>
          Object.entries(backfillProblems(values)).reduce(
            (errors, [name, problem]) =>
              setIn(errors, name, problemText(intl, problem)),
            {}
          )
        }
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
                recheckHours: recheckHours(values.catchNewRecheck),
                aiAfterHours: Number(values.catchNew.aiAfterHours),
              },
              agent: {
                autoRun: values.agent.autoRun,
                lowerQuality: !!values.agent.lowerQuality,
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
        {({ values, errors, touched, isSubmitting, submitCount, isValid }) => {
          // Closed while submitting, so each failed Save opens the row again.
          const invalid = (...names: string[]) =>
            !isSubmitting &&
            names.some((n) => getIn(touched, n) && getIn(errors, n));
          const torrentClient = data.torrentClients.find(
            (c) => c.id === Number(values.torrentClientId || NaN)
          );
          const usenetClient = data.usenetClients.find(
            (c) => c.id === Number(values.usenetClientId || NaN)
          );
          const needsProwlarr = values.searchWith !== 'arrs' && !prowlarrReady;
          const showLimits =
            values.autoApprove.enabled ||
            values.replaceFailed ||
            !!getIn(errors, 'autoApprove');
          const instructions = values.agent.instructions?.trim();
          const warning = (text: string) => (
            <span className="text-warning-text">{text}</span>
          );
          return (
            <Form>
              <SettingsGroup>
                <SwitchRow
                  name="enabled"
                  label={messages.backfill}
                  tip={messages.enabledTip}
                />
                <SwitchRow
                  name="catchNew.enabled"
                  label={messages.catchNew}
                  tip={messages.catchNewShort}
                />
                <SwitchRow
                  name="agent.autoRun"
                  label={messages.letAiStepIn}
                  tip={messages.letAiStepInTip}
                />
                {values.agent.autoRun && (
                  <SwitchRow
                    name="agent.lowerQuality"
                    label={messages.lowerQuality}
                    tip={messages.lowerQualityTip}
                  />
                )}
                <DownloadCheck
                  initial={data.downloadCheck?.mode ?? 'off'}
                  hasTorrentClient={data.torrentClients.length > 0}
                />
              </SettingsGroup>

              <SettingsGroup title={intl.formatMessage(messages.howItWorks)}>
                <SettingsMore
                  title={intl.formatMessage(messages.search)}
                  description={
                    <>
                      {needsProwlarr
                        ? warning(
                            intl.formatMessage(messages.searchProwlarrMissing)
                          )
                        : intl.formatMessage(
                            {
                              prowlarr: messages.prowlarr,
                              arrs: messages.searchArrs,
                              both: messages.searchBoth,
                            }[values.searchWith]
                          )}
                      {' · '}
                      {intl.formatMessage(
                        values.archiveOrg.enabled
                          ? messages.archiveOn
                          : messages.archiveOff
                      )}
                    </>
                  }
                >
                  <SelectRow
                    name="searchWith"
                    label={messages.searchWith}
                    tip={messages.searchWithTip}
                  >
                    <option value="prowlarr">
                      {intl.formatMessage(messages.prowlarr)}
                    </option>
                    <option value="arrs">
                      {intl.formatMessage(messages.searchArrs)}
                    </option>
                    <option value="both">
                      {intl.formatMessage(messages.searchBoth)}
                    </option>
                  </SelectRow>
                  {/* Only a choice that searches Prowlarr needs it. */}
                  {values.searchWith !== 'arrs' && (
                    <p
                      className={`px-4 py-3 text-[0.8125rem] sm:px-[1.125rem] ${
                        prowlarrReady ? 'text-muted' : 'text-warning-text'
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
                              key="services"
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
                  <SwitchRow
                    name="archiveOrg.enabled"
                    label={messages.archiveOrgEnabled}
                    tip={messages.archiveOrgExplain}
                  />
                  {values.archiveOrg.enabled && (
                    <>
                      <SwitchRow
                        name="archiveOrg.movies"
                        label={messages.archiveOrgMovies}
                      />
                      <SwitchRow
                        name="archiveOrg.series"
                        label={messages.archiveOrgSeries}
                      />
                      {musicReady && (
                        <SwitchRow
                          name="archiveOrg.music"
                          label={messages.archiveOrgMusic}
                        />
                      )}
                    </>
                  )}
                </SettingsMore>

                <SettingsMore
                  title={intl.formatMessage(messages.downloadClients)}
                  description={
                    noClients
                      ? warning(intl.formatMessage(messages.noClients))
                      : [
                          torrentClient &&
                            intl.formatMessage(messages.torrentsTo, {
                              client: torrentClient.name,
                            }),
                          usenetClient &&
                            intl.formatMessage(messages.usenetTo, {
                              client: usenetClient.name,
                            }),
                        ]
                          .filter(Boolean)
                          .join(' · ') || intl.formatMessage(messages.noClient)
                  }
                  invalid={invalid('category')}
                >
                  <SelectRow
                    name="torrentClientId"
                    label={messages.torrentClient}
                  >
                    <option value="">
                      {intl.formatMessage(messages.noClient)}
                    </option>
                    {data.torrentClients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </SelectRow>
                  <SelectRow
                    name="usenetClientId"
                    label={messages.usenetClient}
                  >
                    <option value="">
                      {intl.formatMessage(messages.noClient)}
                    </option>
                    {data.usenetClients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </SelectRow>
                  <TextRow
                    name="category"
                    label={messages.category}
                    tip={
                      musicReady
                        ? messages.categoryTipMusic
                        : messages.categoryTip
                    }
                    inputMode="text"
                    short={false}
                  />
                </SettingsMore>

                <SettingsMore
                  title={intl.formatMessage(messages.whenStuck)}
                  description={intl.formatMessage(messages.whenStuckSummary, {
                    hours: Number(values.stuckAfterHours) || 0,
                    wait: Number(values.newReleaseWaitHours) || 0,
                  })}
                  invalid={invalid('stuckAfterHours', 'newReleaseWaitHours')}
                >
                  <TextRow
                    name="stuckAfterHours"
                    label={messages.stuckAfterHours}
                  />
                  <TextRow
                    name="newReleaseWaitHours"
                    label={messages.newReleaseWaitHours}
                  />
                  <SwitchRow
                    name="searchAfterArr"
                    label={messages.searchAfterArr}
                    tip={messages.searchAfterArrTip}
                  />
                  <SwitchRow
                    name="includeMovies"
                    label={messages.includeMovies}
                    tip={messages.includeMoviesTip}
                  />
                  {musicReady && (
                    <SwitchRow
                      name="includeMusic"
                      label={messages.includeMusic}
                      tip={messages.includeMusicTip}
                    />
                  )}
                  <SwitchRow
                    name="includeCutoffUnmet"
                    label={messages.includeCutoffUnmet}
                    tip={messages.includeCutoffUnmetTip}
                  />
                  <SwitchRow
                    name="includeSpecials"
                    label={messages.includeSpecials}
                  />
                </SettingsMore>

                <SettingsMore
                  title={intl.formatMessage(messages.approval)}
                  description={`${intl.formatMessage(
                    values.autoApprove.enabled
                      ? messages.approveSome
                      : messages.approveAll
                  )} · ${intl.formatMessage(
                    values.replaceFailed
                      ? messages.failedReplaced
                      : messages.failedLeft
                  )}`}
                  invalid={invalid(
                    'autoApprove.minScore',
                    'autoApprove.maxSizeGb',
                    'stepDown.days'
                  )}
                >
                  <SwitchRow
                    name="autoApprove.enabled"
                    label={messages.autoApprove}
                    tip={messages.autoApproveTip}
                  />
                  <SwitchRow
                    name="replaceFailed"
                    label={messages.replaceFailed}
                    tip={messages.replaceFailedTip}
                  />
                  {showLimits && (
                    <>
                      <TextRow
                        name="autoApprove.minScore"
                        label={messages.minScore}
                      />
                      <TextRow
                        name="autoApprove.maxSizeGb"
                        label={messages.maxSizeGb}
                      />
                    </>
                  )}
                  <SwitchRow
                    name="stepDown.enabled"
                    label={messages.stepDown}
                    tip={messages.stepDownTip}
                  />
                  {(values.stepDown.enabled ||
                    !!getIn(errors, 'stepDown.days')) && (
                    <TextRow
                      name="stepDown.days"
                      label={messages.stepDownDays}
                    />
                  )}
                </SettingsMore>

                <SettingsMore
                  title={intl.formatMessage(messages.newEpisodes)}
                  description={intl.formatMessage(
                    values.catchNew.enabled
                      ? {
                          requested: messages.catchNewRequested,
                          all: messages.catchNewAll,
                          ticked: messages.catchNewTicked,
                        }[values.catchNew.shows]
                      : messages.newEpisodesOff
                  )}
                  invalid={invalid(
                    'catchNew.firstCheckHours',
                    'catchNewRecheck',
                    'catchNew.aiAfterHours'
                  )}
                >
                  <RowNote>
                    {intl.formatMessage(messages.catchNewTip, {
                      hours: values.catchNew.aiAfterHours,
                    })}
                  </RowNote>
                  <SelectRow
                    name="catchNew.shows"
                    label={messages.catchNewShows}
                    tip={messages.catchNewShowsTip}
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
                  </SelectRow>
                  <TextRow
                    name="catchNew.firstCheckHours"
                    label={messages.catchNewFirstCheckHours}
                  />
                  <TextRow
                    name="catchNewRecheck"
                    label={messages.catchNewRecheckHours}
                    tip={messages.catchNewRecheckHoursTip}
                    inputMode="text"
                  />
                  <TextRow
                    name="catchNew.aiAfterHours"
                    label={messages.catchNewAiAfterHours}
                  />
                </SettingsMore>

                <SettingsMore
                  title={intl.formatMessage(messages.aiInstructions)}
                  description={
                    <span className="line-clamp-2">
                      {instructions || intl.formatMessage(messages.nothingSet)}
                    </span>
                  }
                >
                  <RowNote>{intl.formatMessage(messages.agentAbout)}</RowNote>
                  <div className="form-row">
                    <RowLabel
                      name="agent.instructions"
                      label={messages.agentInstructions}
                      tip={messages.agentInstructionsTip}
                    />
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
                </SettingsMore>

                <BlockedGroups initial={data.blockedGroups ?? []} />

                <SettingsMore
                  title={intl.formatMessage(messages.advanced)}
                  description={intl.formatMessage(messages.advancedSummary)}
                  invalid={invalid(
                    'searchesPerScan',
                    'researchAfterDays',
                    'maxActiveJobs',
                    'maxMovieJobs',
                    'maxMusicJobs',
                    'minFreeSpaceGb',
                    'stallHours',
                    'slowHours',
                    'failedPerDay',
                    'historyDays',
                    'agent.maxAutoRunsPerDay',
                    'agent.maxGrabsPerDay',
                    'agent.maxSizeGb',
                    'agent.maxSteps',
                    'agent.autoContinue',
                    'agent.failedReplacementsPerDay',
                    'agent.keepDays'
                  )}
                >
                  <RowNote heading>
                    {intl.formatMessage(messages.scans)}
                  </RowNote>
                  <TextRow
                    name="searchesPerScan"
                    label={messages.searchesPerScan}
                    tip={messages.searchesPerScanTip}
                  />
                  <TextRow
                    name="researchAfterDays"
                    label={messages.researchAfterDays}
                  />
                  <RowNote heading>
                    {intl.formatMessage(messages.safety)}
                  </RowNote>
                  <TextRow
                    name="maxActiveJobs"
                    label={messages.maxActiveJobs}
                    tip={messages.maxActiveJobsTip}
                  />
                  <TextRow name="maxMovieJobs" label={messages.maxMovieJobs} />
                  {(musicReady || !!getIn(errors, 'maxMusicJobs')) && (
                    <TextRow
                      name="maxMusicJobs"
                      label={messages.maxMusicJobs}
                      tip={messages.maxMusicJobsTip}
                    />
                  )}
                  <TextRow
                    name="minFreeSpaceGb"
                    label={messages.minFreeSpaceGb}
                  />
                  <TextRow
                    name="stallHours"
                    label={messages.stallHours}
                    tip={messages.stallHoursTip}
                  />
                  <TextRow
                    name="slowHours"
                    label={messages.slowHours}
                    tip={messages.slowHoursTip}
                  />
                  <TextRow
                    name="failedPerDay"
                    label={messages.failedPerDay}
                    tip={messages.failedPerDayTip}
                  />
                  <TextRow
                    name="historyDays"
                    label={messages.historyDays}
                    tip={messages.historyDaysTip}
                  />
                  <RowNote heading>
                    {intl.formatMessage(messages.agent)}
                  </RowNote>
                  <TextRow
                    name="agent.maxAutoRunsPerDay"
                    label={messages.agentMaxAutoRunsPerDay}
                  />
                  <TextRow
                    name="agent.maxGrabsPerDay"
                    label={messages.agentMaxGrabsPerDay}
                  />
                  <TextRow
                    name="agent.maxSizeGb"
                    label={messages.agentMaxSizeGb}
                  />
                  <TextRow
                    name="agent.maxSteps"
                    label={messages.agentMaxSteps}
                    tip={messages.agentMaxStepsTip}
                  />
                  <TextRow
                    name="agent.autoContinue"
                    label={messages.agentAutoContinue}
                    tip={messages.agentAutoContinueTip}
                  />
                  <TextRow
                    name="agent.failedReplacementsPerDay"
                    label={messages.agentFailedReplacementsPerDay}
                    tip={messages.agentFailedReplacementsPerDayTip}
                  />
                  <TextRow
                    name="agent.keepDays"
                    label={messages.agentKeepDays}
                    tip={messages.agentKeepDaysTip}
                  />
                </SettingsMore>
              </SettingsGroup>

              <SaveBar>
                <div className="flex flex-wrap items-center justify-end gap-y-2">
                  {submitCount > 0 && !isValid && (
                    <span className="text-sm text-danger-text" role="alert">
                      {intl.formatMessage(messages.checkFields)}
                    </span>
                  )}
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
    </>
  );
};

export default SettingsBackfill;
