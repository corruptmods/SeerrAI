import { shownFeatures } from '@app/components/Common/FeatureSwitches/shown';
import { SettingsGroup } from '@app/components/Common/SettingsCards';
import defineMessages from '@app/utils/defineMessages';
import type { Feature } from '@server/constants/features';
import { FEATURES, isAiFeature } from '@server/constants/features';
import type { ReactNode } from 'react';
import type { MessageDescriptor } from 'react-intl';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Common.FeatureSwitches', {
  suggestedForYou: 'Suggested for You',
  suggestedForYouTip: 'A Discover row and page picked from what you’ve watched',
  hideWatched: 'Hide What You’ve Watched',
  hideWatchedTip:
    'Leaves titles you’ve already watched out of Suggested for You, Pick for the Room and AI Search suggestions',
  deletingSoon: 'Deleting Soon',
  deletingSoonTip:
    'The row, poster badges and Keep button for titles Maintainerr is about to remove',
  releaseCalendar: 'Release Calendar',
  releaseCalendarTip: 'The calendar of upcoming releases, in the menu',
  arrivalEstimates: 'Arrival Estimates',
  arrivalEstimatesTip:
    'When a request should arrive, on requests and title pages',
  whoWatched: 'Who Watched',
  whoWatchedTip: 'Who has watched a title, on its page (admins only)',
  newSeasons: 'Get New Seasons',
  newSeasonsTip:
    'A series page button that requests each new season as soon as it’s announced. Off pauses followed series',
  watchSuggestions: 'Finished Watching?',
  watchSuggestionsTip:
    'Offers to remove titles from a watch list once everyone on it has watched them',
  listRequests: 'Request What’s Added to Lists',
  listRequestsTip:
    'Adding a title to a list requests it for you, unless it’s already here or requested',
  passkeyPrompt: 'Passkey Reminder',
  passkeyPromptTip:
    'The banner asking to add a passkey. Signing in with passkeys is unaffected',
  subtitles: 'Subtitles',
  subtitlesTip: 'Subtitles on title pages and episodes, from Bazarr',
  autoFix: 'Fix Reported Problems',
  autoFixTip:
    'Fixes reported problems right away: subtitles, missing episodes, broken or wrong files. It comments with what it did',
  siri: 'Siri Reports',
  siriTip:
    'Say “Fix this show” to Siri to report what’s playing, with the shortcut on the Siri page',
  music: 'Music',
  musicTip:
    'Music in search, Discover and its own pages, and requesting albums through Lidarr',
  offForEveryone: 'Turned off for everyone by an admin',
  groupDiscover: 'Finding something to watch',
  groupRequests: 'Requests',
  groupTitles: 'Title pages and problems',
  groupOther: 'Other',
  ai: 'AI',
  aiDescription:
    'Use the AI model from Settings → AI. Each sends only what it needs.',
  aiNotSetUp: 'Set up a model in Settings → AI to use these.',
  aiChat: 'AI Search',
  aiChatTip:
    'The AI button by the search box: describe what you want. Sends your message and recently watched titles',
  aiReasons: 'Why These Suggestions',
  aiReasonsTip:
    'Says why each title is on Suggested for You. Sends your recent watches and the suggestions',
  aiPicker: 'Pick for the Room',
  aiPickerTip:
    'Picks three titles for a group. Off leaves you out of others’ picks. Sends recent watches, never names',
  aiRecap: 'Catch Me Up',
  aiRecapTip:
    'A spoiler-free recap on series pages, up to where you are. Sends episode summaries',
  aiDeletionReview: 'Review Deletions',
  aiDeletionReviewTip:
    'Flags Maintainerr deletions that may be a mistake (request managers). Sends titles and view counts, never names',
  aiIssueTriage: 'Suggest Issue Fixes',
  aiIssueTriageTip:
    'Likely cause and fix on each issue (issue managers). Sends the issue and comments',
  aiReports: 'Understand Reports',
  aiReportsTip:
    'Works out what a report asks for when simple matching can’t. Sends only the report’s text',
  aiLogs: 'Explain Logs',
  aiLogsTip:
    'Explains log entries in plain English (admins). Keys, tokens and emails are removed first',
  aiBackfill: 'Backfill Second Opinion',
  aiBackfillTip:
    'Matches pack files with unclear names, for an admin to check, and suggests releases that may hold a song nothing else finds. Sends series and song titles, episode titles, and release and file names',
  aiAgent: 'Admin Agent',
  aiAgentTip:
    'Finds what Backfill can’t, on its own or when an admin asks. Sends titles, episode lists and release names',
});

/** The features by what they are for; one named nowhere goes under Other. */
const NAMED: { title: MessageDescriptor; features: Feature[] }[] = [
  {
    title: messages.groupDiscover,
    features: ['suggestedForYou', 'hideWatched', 'releaseCalendar', 'music'],
  },
  {
    title: messages.groupRequests,
    features: [
      'arrivalEstimates',
      'newSeasons',
      'listRequests',
      'watchSuggestions',
      'deletingSoon',
    ],
  },
  {
    title: messages.groupTitles,
    features: ['whoWatched', 'subtitles', 'autoFix', 'siri'],
  },
];
const GROUPS = [
  ...NAMED,
  {
    title: messages.groupOther,
    features: FEATURES.filter(
      (feature) =>
        !isAiFeature(feature) &&
        !NAMED.some(({ features }) => features.includes(feature))
    ),
  },
];

interface FeatureSwitchesProps {
  /** Turned off here. */
  disabled: readonly string[];
  /** Turned off for everyone; not the viewer's to change. */
  lockedOff?: readonly string[];
  /** A save is in flight; one change at a time. */
  saving?: boolean;
  /** Whether an admin has set up a model for the AI features. */
  aiReady: boolean;
  /** Whether Lidarr is set up; the music switch is left out until then. */
  musicReady: boolean;
  /**
   * A person's own page: leaves out the AI section until a model is set up,
   * and tools they cannot use. The admin page lists every feature.
   */
  forPerson?: boolean;
  /** Features this person has no use for, such as admin tools. */
  hidden?: readonly Feature[];
  /** A row in place of a hidden feature's switch, such as where it moved. */
  instead?: Partial<Record<Feature, ReactNode>>;
  onChange: (feature: Feature, on: boolean) => void;
}

/** A switch per optional feature, in titled cards. */
const FeatureSwitches = ({
  disabled,
  lockedOff = [],
  saving,
  aiReady,
  musicReady,
  forPerson = false,
  hidden = [],
  instead = {},
  onChange,
}: FeatureSwitchesProps) => {
  const intl = useIntl();

  const row = (feature: Feature, unavailable = false) => {
    const locked = lockedOff.includes(feature);
    const id = `feature-${feature}`;
    return (
      <div className="form-row" key={feature}>
        <label htmlFor={id} className="checkbox-label">
          {intl.formatMessage(messages[feature])}
          <span className="label-tip">
            {intl.formatMessage(
              locked ? messages.offForEveryone : messages[`${feature}Tip`]
            )}
          </span>
        </label>
        <div className="form-input-area">
          <input
            type="checkbox"
            id={id}
            name={id}
            checked={!locked && !disabled.includes(feature)}
            disabled={locked || saving || unavailable}
            onChange={(e) => onChange(feature, e.target.checked)}
          />
        </div>
      </div>
    );
  };

  const visible = shownFeatures(hidden, musicReady);
  const ai = visible.filter(isAiFeature);
  const showAi = ai.length > 0 && (aiReady || !forPerson);

  return (
    <>
      {GROUPS.map(({ title, features }) => {
        // One switch on its own needs no title.
        if (visible.length === 1 && features.includes(visible[0])) {
          return row(visible[0]);
        }
        const rows = features.map((feature) =>
          visible.includes(feature) ? row(feature) : instead[feature]
        );
        return rows.some(Boolean) ? (
          <SettingsGroup key={title.id} title={intl.formatMessage(title)}>
            {rows}
          </SettingsGroup>
        ) : null;
      })}
      {showAi && (
        <SettingsGroup
          title={intl.formatMessage(messages.ai)}
          description={intl.formatMessage(
            aiReady ? messages.aiDescription : messages.aiNotSetUp
          )}
        >
          {ai.map((feature) => row(feature, !aiReady))}
        </SettingsGroup>
      )}
    </>
  );
};

/** The list with one feature switched on or off. */
export const withFeature = (
  disabled: readonly string[],
  feature: Feature,
  on: boolean
): Feature[] =>
  FEATURES.filter((f) => (f === feature ? !on : disabled.includes(f)));

export default FeatureSwitches;
