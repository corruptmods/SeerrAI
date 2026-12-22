import Alert from '@app/components/Common/Alert';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import PageTitle from '@app/components/Common/PageTitle';
import {
  SettingsGroup,
  SettingsRow,
  SettingsState,
} from '@app/components/Common/SettingsCards';
import Releases from '@app/components/Settings/SettingsAbout/Releases';
import useSettings from '@app/hooks/useSettings';
import globalMessages from '@app/i18n/globalMessages';
import ErrorPage from '@app/pages/_error';
import defineMessages from '@app/utils/defineMessages';
import { ArrowTopRightOnSquareIcon } from '@heroicons/react/24/outline';
import {
  PROJECT_DEV_BRANCH,
  PROJECT_DOCS_URL,
  PROJECT_URL,
} from '@server/constants/project';
import type {
  SettingsAboutResponse,
  StatusResponse,
} from '@server/interfaces/api/settingsInterfaces';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Settings.SettingsAbout', {
  about: 'About',
  aboutseerr: 'About Seerr AI',
  version: 'Version',
  totalmedia: 'Total Media',
  totalrequests: 'Total Requests',
  gettingsupport: 'Getting Support',
  githubIssues: 'Problems and Ideas',
  seerrAiGuide: 'The Seerr AI guide',
  seerrDocumentation: 'Seerr Documentation',
  timezone: 'Time Zone',
  appDataPath: 'Data Directory',
  supportseerr: 'Support Seerr, which Seerr AI is built on',
  contribute: 'Make a Contribution',
  documentation: 'Documentation',
  outofdate: 'Out of Date',
  uptodate: 'Up to Date',
  versionCheckDisabled: 'Version Check Disabled',
  runningDevelop:
    'You’re on the <code>develop</code> branch, meant only for development and testing.',
});

/** A row that opens another site. */
const SiteRow = ({
  title,
  href,
  children,
}: {
  title: string;
  href: string;
  children: React.ReactNode;
}) => (
  <a
    href={href}
    target="_blank"
    rel="noreferrer"
    className="settings-row settings-row-open"
  >
    <span className="settings-row-text">
      <span className="settings-row-title">{title}</span>
      <span className="settings-row-description">{children}</span>
    </span>
    <ArrowTopRightOnSquareIcon
      className="settings-row-chevron"
      aria-hidden="true"
    />
  </a>
);

const SettingsAbout = () => {
  const settings = useSettings();
  const intl = useIntl();
  const { data, error } = useSWR<SettingsAboutResponse>(
    '/api/v1/settings/about'
  );

  const { data: status } = useSWR<StatusResponse>(
    settings.currentSettings.versionCheck ? '/api/v1/status' : null
  );

  if (!data && !error) {
    return <LoadingSpinner />;
  }

  if (!data) {
    return <ErrorPage statusCode={500} />;
  }

  const isDevelop = data.version.startsWith('develop-');
  const changes = isDevelop
    ? `${PROJECT_URL}/commits/${PROJECT_DEV_BRANCH}`
    : `${PROJECT_URL}/releases`;
  const versionState = !settings.currentSettings.versionCheck
    ? {
        tone: 'off' as const,
        text: messages.versionCheckDisabled,
        href: changes,
      }
    : !status || status.commitTag === 'local'
      ? undefined
      : status.updateAvailable
        ? {
            tone: 'warning' as const,
            text: messages.outofdate,
            href: isDevelop
              ? `${PROJECT_URL}/compare/${status.commitTag}...${PROJECT_DEV_BRANCH}`
              : changes,
          }
        : { tone: 'good' as const, text: messages.uptodate, href: changes };

  return (
    <>
      <PageTitle
        title={[
          intl.formatMessage(messages.about),
          intl.formatMessage(globalMessages.settings),
        ]}
      />
      <div className="mb-6">
        <h3 className="heading">{intl.formatMessage(messages.aboutseerr)}</h3>
      </div>
      {isDevelop && (
        <Alert
          title={intl.formatMessage(messages.runningDevelop, {
            code: (msg: React.ReactNode) => (
              <code className="bg-gray-800/50">{msg}</code>
            ),
          })}
        />
      )}
      <div className="settings-card">
        <SettingsRow title={intl.formatMessage(messages.version)}>
          {versionState && (
            <a
              href={versionState.href}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:underline"
            >
              <SettingsState tone={versionState.tone}>
                {intl.formatMessage(versionState.text)}
              </SettingsState>
            </a>
          )}
          <code className="max-w-[40vw] truncate">
            {data.version.replace('develop-', '')}
          </code>
        </SettingsRow>
        <SettingsRow title={intl.formatMessage(messages.totalmedia)}>
          {intl.formatNumber(data.totalMediaItems)}
        </SettingsRow>
        <SettingsRow title={intl.formatMessage(messages.totalrequests)}>
          {intl.formatNumber(data.totalRequests)}
        </SettingsRow>
        <SettingsRow
          title={intl.formatMessage(messages.appDataPath)}
          description={
            <span className="font-mono text-xs wrap-anywhere">
              {data.appDataPath}
            </span>
          }
        />
        {data.tz && (
          <SettingsRow title={intl.formatMessage(messages.timezone)}>
            <code>{data.tz}</code>
          </SettingsRow>
        )}
      </div>
      <SettingsGroup title={intl.formatMessage(messages.gettingsupport)}>
        <SiteRow
          title={intl.formatMessage(messages.documentation)}
          href={PROJECT_DOCS_URL}
        >
          {intl.formatMessage(messages.seerrAiGuide)}
        </SiteRow>
        <SiteRow
          title={intl.formatMessage(messages.seerrDocumentation)}
          href="https://docs.seerr.dev"
        >
          docs.seerr.dev
        </SiteRow>
        <SiteRow
          title={intl.formatMessage(messages.githubIssues)}
          href={`${PROJECT_URL}/issues`}
        >
          {`${PROJECT_URL}/issues`.replace('https://', '')}
        </SiteRow>
      </SettingsGroup>
      <SettingsGroup title={intl.formatMessage(messages.supportseerr)}>
        <SiteRow
          title={intl.formatMessage(messages.contribute)}
          href="https://opencollective.com/seerr"
        >
          opencollective.com/seerr
        </SiteRow>
      </SettingsGroup>
      <Releases currentVersion={data.version} />
    </>
  );
};

export default SettingsAbout;
