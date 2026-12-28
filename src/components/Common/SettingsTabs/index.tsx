import { useUser } from '@app/hooks/useUser';
import defineMessages from '@app/utils/defineMessages';
import type { Permission } from '@server/lib/permissions';
import { hasPermission } from '@server/lib/permissions';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useId, useRef } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Common.SettingsTabs', {
  selectTab: 'Select a Tab',
  tabs: 'Tabs',
});

export interface SettingsRoute {
  text: string;
  content?: React.ReactNode;
  route: string;
  regex: RegExp;
  requiredPermission?: Permission | Permission[];
  permissionType?: { type: 'and' | 'or' };
  hidden?: boolean;
}

type SettingsLinkProps = {
  tabType: 'default' | 'button';
  currentPath: string;
  route: string;
  regex: RegExp;
  isMobile?: boolean;
  children: React.ReactNode;
};

const SettingsLink = ({
  children,
  tabType,
  currentPath,
  route,
  regex,
  isMobile = false,
}: SettingsLinkProps) => {
  if (isMobile) {
    return <option value={route}>{children}</option>;
  }

  let linkClasses =
    'px-1 py-4 ml-8 text-sm font-medium leading-5 transition duration-300 border-b-2 border-transparent whitespace-nowrap first:ml-0';
  let activeLinkColor = 'text-accent-text border-indigo-600';
  let inactiveLinkColor =
    'text-gray-500 border-transparent hover:text-gray-300 hover:border-gray-400 focus:text-gray-300 focus:border-gray-400';

  if (tabType === 'button') {
    linkClasses =
      'px-3 py-2 text-sm font-medium transition duration-300 rounded-md whitespace-nowrap mx-2 my-1';
    activeLinkColor = 'bg-indigo-700 text-white';
    inactiveLinkColor = 'bg-gray-800 hover:bg-gray-700 focus:bg-gray-700';
  }

  const isActive = regex.test(currentPath);

  return (
    <Link
      href={route}
      className={`${linkClasses} ${
        isActive ? activeLinkColor : inactiveLinkColor
      }`}
      aria-current={isActive ? 'page' : undefined}
    >
      {children}
    </Link>
  );
};

export const usePrefetchRoutes = (routes: string[]) => {
  const router = useRouter();
  /*
   * Prefetch the other sections' code once this one settles (over
   * half a megabyte for Services). Links on screen prefetch themselves, but on a
   * phone these are a dropdown or a page away. Next.js only downloads, and the service worker
   * keeps it across restarts, so this costs once per update. One page at a
   * time after a pause; stops on unmount.
   */
  const visiblePaths = routes.join('|');

  useEffect(() => {
    if (!visiblePaths) {
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      for (const route of visiblePaths.split('|')) {
        if (cancelled) {
          return;
        }
        try {
          await router.prefetch(route);
        } catch {
          // Best-effort; the page still loads when opened.
        }
      }
    }, 1500);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // The router object changes on every navigation; the list does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visiblePaths]);
};

const SettingsTabs = ({
  tabType = 'default',
  settingsRoutes,
}: {
  tabType?: 'default' | 'button';
  settingsRoutes: SettingsRoute[];
}) => {
  const intl = useIntl();
  const router = useRouter();
  const { user: currentUser } = useUser();
  // A page can have two tab sets (Settings, then a section's), so each
  // dropdown label needs its own id.
  const selectId = useId();

  // The page open always has its tab, even one that is hidden otherwise.
  const visibleRoutes = settingsRoutes.filter(
    (route) =>
      (!route.hidden || route.regex.test(router.pathname)) &&
      (!route.requiredPermission ||
        hasPermission(
          route.requiredPermission,
          currentUser?.permissions ?? 0,
          route.permissionType
        ))
  );

  usePrefetchRoutes(visibleRoutes.map((route) => route.route));

  // Where the tabs are wider than the screen, the open one is brought into
  // view.
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = tabs.current;
    const open = bar?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!bar || !open || bar.scrollWidth <= bar.clientWidth) {
      return;
    }
    const from = open.getBoundingClientRect().left;
    bar.scrollLeft +=
      from -
      bar.getBoundingClientRect().left -
      (bar.clientWidth - open.offsetWidth) / 2;
  }, [router.pathname]);

  return (
    <>
      <div className="sm:hidden">
        <label htmlFor={selectId} className="sr-only">
          {intl.formatMessage(messages.selectTab)}
        </label>
        <select
          id={selectId}
          onChange={(e) => {
            router.push(e.target.value);
          }}
          defaultValue={
            settingsRoutes.find((route) => !!router.pathname.match(route.regex))
              ?.route
          }
        >
          {visibleRoutes.map((route, index) => (
            <SettingsLink
              tabType={tabType}
              currentPath={router.pathname}
              route={route.route}
              regex={route.regex}
              isMobile
              key={`mobile-settings-link-${index}`}
            >
              {route.text}
            </SettingsLink>
          ))}
        </select>
      </div>
      {tabType === 'button' ? (
        <div className="hidden sm:block">
          <nav
            className="-mx-2 -my-1 flex flex-wrap"
            aria-label={intl.formatMessage(messages.tabs)}
          >
            {visibleRoutes.map((route, index) => (
              <SettingsLink
                tabType={tabType}
                currentPath={router.pathname}
                route={route.route}
                regex={route.regex}
                key={`button-settings-link-${index}`}
              >
                {route.content ?? route.text}
              </SettingsLink>
            ))}
          </nav>
        </div>
      ) : (
        <div
          ref={tabs}
          className="hide-scrollbar hidden overflow-x-scroll border-b border-gray-600 sm:block"
        >
          <nav className="flex" data-testid="settings-nav-desktop">
            {visibleRoutes.map((route, index) => (
              <SettingsLink
                tabType={tabType}
                currentPath={router.pathname}
                route={route.route}
                regex={route.regex}
                key={`standard-settings-link-${index}`}
              >
                {route.text}
              </SettingsLink>
            ))}
          </nav>
        </div>
      )}
    </>
  );
};

export default SettingsTabs;
