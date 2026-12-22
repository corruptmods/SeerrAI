import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import Modal from '@app/components/Common/Modal';
import {
  SettingsGroup,
  SettingsMore,
  SettingsRow,
  SettingsState,
} from '@app/components/Common/SettingsCards';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { Transition } from '@headlessui/react';
import { PROJECT_REPO } from '@server/constants/project';
import { isCurrentRelease, latestRelease } from '@server/utils/releases';
import dynamic from 'next/dynamic';
import { Fragment, useState } from 'react';
import { FormattedRelativeTime, useIntl } from 'react-intl';
import useSWR from 'swr';

// dynamic can't infer react-markdown's props; only children is used.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ReactMarkdown = dynamic<any>(() => import('react-markdown'), {
  ssr: false,
});

const messages = defineMessages('components.Settings.SettingsAbout.Releases', {
  releases: 'Releases',
  releasedataMissing: 'Release data is currently unavailable.',
  versionChangelog: '{version} Changelog',
  viewongithub: 'View on GitHub',
  latestversion: 'Latest',
  currentversion: 'Current',
  viewchangelog: 'View Changelog',
  changelogOf: 'View Changelog: {version}',
  older: 'Older releases',
  olderCount: '{count, plural, one {# release} other {# releases}}',
});

const REPO_RELEASE_API = `https://api.github.com/repos/${PROJECT_REPO}/releases?per_page=20`;

interface GitHubRelease {
  url: string;
  assets_url: string;
  upload_url: string;
  html_url: string;
  id: number;
  node_id: string;
  tag_name: string;
  target_commitish: string;
  name: string;
  draft: boolean;
  prerelease: boolean;
  created_at: string;
  published_at: string;
  tarball_url: string;
  zipball_url: string;
  body: string;
}

interface ReleaseProps {
  release: GitHubRelease;
  isLatest: boolean;
  currentVersion: string;
}

const Release = ({ currentVersion, release, isLatest }: ReleaseProps) => {
  const intl = useIntl();
  const [isModalOpen, setModalOpen] = useState(false);

  return (
    <>
      <Transition
        as={Fragment}
        enter="transition-opacity duration-300"
        enterFrom="opacity-0"
        enterTo="opacity-100"
        leave="transition-opacity duration-300"
        leaveFrom="opacity-100"
        leaveTo="opacity-0"
        show={isModalOpen}
      >
        <Modal
          onCancel={() => setModalOpen(false)}
          title={intl.formatMessage(messages.versionChangelog, {
            version: release.name,
          })}
          cancelText={intl.formatMessage(globalMessages.close)}
          okText={intl.formatMessage(messages.viewongithub)}
          onOk={() => {
            window.open(release.html_url, '_blank');
          }}
        >
          <div className="prose">
            <ReactMarkdown>{release.body}</ReactMarkdown>
          </div>
        </Modal>
      </Transition>
      <SettingsRow
        title={
          <span className="flex flex-wrap items-center gap-x-3">
            {release.name}
            {isLatest && (
              <SettingsState tone="good">
                {intl.formatMessage(messages.latestversion)}
              </SettingsState>
            )}
            {isCurrentRelease(release, currentVersion) && (
              <SettingsState tone="off">
                {intl.formatMessage(messages.currentversion)}
              </SettingsState>
            )}
          </span>
        }
        description={
          <FormattedRelativeTime
            value={Math.floor(
              (new Date(release.created_at).getTime() - Date.now()) / 1000
            )}
            updateIntervalInSeconds={1}
            numeric="auto"
          />
        }
      >
        <Button
          buttonSize="sm"
          buttonType="ghost"
          aria-label={intl.formatMessage(messages.changelogOf, {
            version: release.name,
          })}
          onClick={() => setModalOpen(true)}
        >
          {intl.formatMessage(messages.viewchangelog)}
        </Button>
      </SettingsRow>
    </>
  );
};

/** Releases shown before the older ones, which open in place. */
const SHOWN = 3;

interface ReleasesProps {
  currentVersion: string;
}

const Releases = ({ currentVersion }: ReleasesProps) => {
  const intl = useIntl();
  const { data, error } = useSWR<GitHubRelease[]>(REPO_RELEASE_API);

  if (!data && !error) {
    return <LoadingSpinner />;
  }

  if (!data) {
    return (
      <SettingsGroup title={intl.formatMessage(messages.releases)}>
        <SettingsRow title={intl.formatMessage(messages.releasedataMissing)} />
      </SettingsGroup>
    );
  }

  // The same release the update check counts as the latest.
  const latest = latestRelease(data, currentVersion);

  const rows = data.map((release) => (
    <Release
      key={`release-${release.id}`}
      release={release}
      currentVersion={currentVersion}
      isLatest={release === latest}
    />
  ));
  // The one in use stays in sight, however old.
  const current = data.findIndex((release) =>
    isCurrentRelease(release, currentVersion)
  );
  const shown = rows.filter((_, i) => i < SHOWN || i === current);
  const older = rows.filter((_, i) => i >= SHOWN && i !== current);

  return (
    <SettingsGroup title={intl.formatMessage(messages.releases)}>
      {shown}
      {older.length > 0 && (
        <SettingsMore
          title={intl.formatMessage(messages.older)}
          description={intl.formatMessage(messages.olderCount, {
            count: older.length,
          })}
        >
          {older}
        </SettingsMore>
      )}
    </SettingsGroup>
  );
};

export default Releases;
