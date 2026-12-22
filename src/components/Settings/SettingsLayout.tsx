import PageTitle from '@app/components/Common/PageTitle';
import {
  SettingsGroup,
  SettingsLinkRow,
} from '@app/components/Common/SettingsCards';
import { usePrefetchRoutes } from '@app/components/Common/SettingsTabs';
import { availableLanguages } from '@app/context/LanguageContext';
import useMediaQuery from '@app/hooks/useMediaQuery';
import useSettings from '@app/hooks/useSettings';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { ArrowLeftIcon } from '@heroicons/react/24/outline';
import type { UserResultsResponse } from '@server/interfaces/api/userInterfaces';
import type { AvailableLocale } from '@server/types/languages';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Settings', {
  menuGeneralSettings: 'General',
  menuAppearance: 'Appearance',
  menuUsers: 'Users',
  menuFeatures: 'Features',
  menuMusic: 'Music',
  menuMediaServers: 'Media Servers',
  menuServices: 'Services',
  menuQuality: 'Quality',
  menuNetwork: 'Network',
  menuNotifications: 'Notifications',
  menuLogs: 'Logs',
  menuJobs: 'Jobs & Cache',
  menuHealth: 'Health',
  menuAbout: 'About',
  menuMetadataProviders: 'Metadata Providers',
  menuAi: 'AI',
  menuBackfill: 'Backfill',
  menuGuide: 'How It Works',
  groupGeneral: 'General',
  groupLibrary: 'Library',
  groupRequests: 'Requests',
  groupSystem: 'System',
  people: '{count, plural, one {# person} other {# people}}',
  connectedCount: '{count} connected',
  off: 'Off',
  on: 'On',
});

type MenuKey = Extract<keyof typeof messages, `menu${string}`>;

/** The settings pages, grouped as the menu shows them. */
const GROUPS: {
  title: keyof typeof messages;
  pages: { text: MenuKey; route: string; regex: RegExp }[];
}[] = [
  {
    title: 'groupGeneral',
    pages: [
      {
        text: 'menuGeneralSettings',
        route: '/settings/main',
        regex: /^\/settings(\/main)?$/,
      },
      {
        text: 'menuAppearance',
        route: '/settings/appearance',
        regex: /^\/settings\/appearance/,
      },
      {
        text: 'menuUsers',
        route: '/settings/users',
        regex: /^\/settings\/users/,
      },
      {
        text: 'menuNotifications',
        route: '/settings/notifications',
        regex: /^\/settings\/notifications/,
      },
    ],
  },
  {
    title: 'groupLibrary',
    pages: [
      // Each server's own settings (/settings/plex, /settings/jellyfin,
      // /settings/emby, /settings/silo) are reached from here.
      {
        text: 'menuMediaServers',
        route: '/settings/media-servers',
        regex: /^\/settings\/(media-servers|plex|jellyfin|emby|silo)/,
      },
      {
        text: 'menuServices',
        route: '/settings/services',
        regex: /^\/settings\/services/,
      },
      {
        text: 'menuQuality',
        route: '/settings/quality',
        regex: /^\/settings\/quality/,
      },
      // Shown before Lidarr is added too: it says where music starts.
      {
        text: 'menuMusic',
        route: '/settings/music',
        regex: /^\/settings\/music/,
      },
      {
        text: 'menuMetadataProviders',
        route: '/settings/metadata',
        regex: /^\/settings\/metadata/,
      },
    ],
  },
  {
    title: 'groupRequests',
    pages: [
      {
        text: 'menuFeatures',
        route: '/settings/features',
        regex: /^\/settings\/features/,
      },
      { text: 'menuAi', route: '/settings/ai', regex: /^\/settings\/ai/ },
      {
        text: 'menuBackfill',
        route: '/settings/backfill',
        regex: /^\/settings\/backfill/,
      },
    ],
  },
  {
    title: 'groupSystem',
    pages: [
      {
        text: 'menuNetwork',
        route: '/settings/network',
        regex: /^\/settings\/network/,
      },
      {
        text: 'menuJobs',
        route: '/settings/jobs',
        regex: /^\/settings\/jobs/,
      },
      { text: 'menuLogs', route: '/settings/logs', regex: /^\/settings\/logs/ },
      {
        text: 'menuHealth',
        route: '/settings/health',
        regex: /^\/settings\/health/,
      },
      {
        text: 'menuGuide',
        route: '/settings/guide',
        regex: /^\/settings\/guide/,
      },
      {
        text: 'menuAbout',
        route: '/settings/about',
        regex: /^\/settings\/about/,
      },
    ],
  },
];

const ROUTES = GROUPS.flatMap(({ pages }) => pages.map(({ route }) => route));

/** Every settings page as a list, with what each is set to: phones. */
const SettingsList = () => {
  const intl = useIntl();
  const { currentSettings } = useSettings();
  const { data: people } = useSWR<UserResultsResponse>('/api/v1/user?take=1');
  const { data: radarr } = useSWR<unknown[]>('/api/v1/settings/radarr');
  const { data: sonarr } = useSWR<unknown[]>('/api/v1/settings/sonarr');
  const { data: lidarr } = useSWR<unknown[]>('/api/v1/settings/lidarr');
  const { data: backfill } = useSWR<{ enabled: boolean }>(
    '/api/v1/settings/backfill'
  );
  const onOff = (on: boolean) =>
    intl.formatMessage(on ? messages.on : messages.off);
  const services =
    radarr && sonarr && lidarr
      ? radarr.length + sonarr.length + lidarr.length
      : 0;

  const summary: Partial<Record<MenuKey, string>> = {
    menuGeneralSettings: [
      currentSettings.applicationTitle,
      availableLanguages[currentSettings.locale as AvailableLocale]?.display,
    ]
      .filter(Boolean)
      .join(' · '),
    menuUsers:
      people &&
      intl.formatMessage(messages.people, { count: people.pageInfo.results }),
    menuMediaServers: currentSettings.mediaServers
      .map(({ name }) => name)
      .join(', '),
    menuServices: services
      ? intl.formatMessage(messages.connectedCount, { count: services })
      : undefined,
    menuAi: onOff(currentSettings.aiReady),
    menuBackfill: backfill && onOff(backfill.enabled),
  };

  return (
    <div data-testid="settings-list">
      <h3 className="heading">{intl.formatMessage(globalMessages.settings)}</h3>
      {GROUPS.map(({ title, pages }) => (
        <SettingsGroup key={title} title={intl.formatMessage(messages[title])}>
          {pages.map(({ text, route }) => (
            <SettingsLinkRow
              key={route}
              href={route}
              title={intl.formatMessage(messages[text])}
              description={summary[text]}
            />
          ))}
        </SettingsGroup>
      ))}
    </div>
  );
};

type SettingsLayoutProps = {
  children: React.ReactNode;
};

/**
 * Settings: a menu beside the page, or on narrow screens a list of the pages
 * at /settings and a way back to it from each.
 */
const SettingsLayout = ({ children }: SettingsLayoutProps) => {
  const intl = useIntl();
  const { pathname } = useRouter();
  const narrow = useMediaQuery('(max-width: 1023px)');
  usePrefetchRoutes(ROUTES);
  const atList = pathname === '/settings';
  // A page opened from another, such as one media server's, leads back to it.
  const parent = GROUPS.flatMap(({ pages }) => pages).find(
    ({ route, regex }) => regex.test(pathname) && pathname !== route
  );
  const back = atList ? undefined : (parent ?? { route: '/settings' });

  return (
    <>
      <PageTitle title={intl.formatMessage(globalMessages.settings)} />
      <div className="mt-6 gap-10 lg:grid lg:grid-cols-[12.5rem_minmax(0,1fr)]">
        <nav
          className="sticky top-20 hidden max-h-[calc(100vh-6rem)] self-start overflow-y-auto pb-4 lg:block"
          aria-label={intl.formatMessage(globalMessages.settings)}
          data-testid="settings-nav-desktop"
        >
          {GROUPS.map(({ title, pages }) => (
            <div key={title} className="mb-4">
              <div className="mb-1 ml-3 text-[0.6875rem] font-semibold tracking-wider text-gray-500 uppercase light:text-muted">
                {intl.formatMessage(messages[title])}
              </div>
              {pages.map(({ text, route, regex }) => {
                const active = regex.test(pathname);
                return (
                  <Link
                    key={route}
                    href={route}
                    aria-current={active ? 'page' : undefined}
                    className={`block rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                      active
                        ? 'bg-surface-raised/60 text-strong'
                        : 'text-muted hover:bg-surface-raised/30 hover:text-gray-100'
                    }`}
                  >
                    {intl.formatMessage(messages[text])}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
        {atList && (
          <div className="lg:hidden" data-seerr="settings">
            {narrow && <SettingsList />}
          </div>
        )}
        <div
          className={`min-w-0 text-strong ${atList ? 'hidden lg:block' : ''}`}
          data-seerr="settings"
        >
          {back && (
            <Link
              href={back.route}
              className={`mb-3 -ml-1 inline-flex items-center gap-1.5 rounded-md px-1 text-sm font-medium text-muted hover:text-strong ${
                parent ? '' : 'lg:hidden'
              }`}
            >
              <ArrowLeftIcon className="h-4 w-4" aria-hidden="true" />
              {intl.formatMessage(
                parent ? messages[parent.text] : globalMessages.settings
              )}
            </Link>
          )}
          {children}
        </div>
      </div>
    </>
  );
};

export default SettingsLayout;
