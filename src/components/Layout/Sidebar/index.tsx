import Badge from '@app/components/Common/Badge';
import NavItemMenu from '@app/components/Layout/NavItemMenu';
import BrandLogo from '@app/components/Layout/Sidebar/BrandLogo';
import VersionStatus from '@app/components/Layout/VersionStatus';
import SeasonMark from '@app/components/Seasonal/SeasonMark';
import { loadNavEditor, useNavLayout } from '@app/context/NavLayoutContext';
import useClickOutside from '@app/hooks/useClickOutside';
import { useFeatureCheck } from '@app/hooks/useFeature';
import useLazyModule from '@app/hooks/useLazyModule';
import useToasts from '@app/hooks/useToasts';
import { Permission, useUser } from '@app/hooks/useUser';
import defineMessages from '@app/utils/defineMessages';
import { Transition, TransitionChild } from '@headlessui/react';
import {
  BookmarkIcon,
  CalendarDaysIcon,
  ClockIcon,
  CogIcon,
  DocumentMagnifyingGlassIcon,
  ExclamationTriangleIcon,
  EyeSlashIcon,
  FilmIcon,
  MusicalNoteIcon,
  PencilSquareIcon,
  SparklesIcon,
  TvIcon,
  UsersIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import type { Feature } from '@server/constants/features';
import type { NavItem } from '@server/constants/navigation';
import { sortByNavOrder, withoutHiddenNav } from '@server/constants/navigation';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { Fragment, useEffect, useRef, useState } from 'react';
import { useIntl } from 'react-intl';

export const menuMessages = defineMessages('components.Layout.Sidebar', {
  dashboard: 'Discover',
  browsemovies: 'Movies',
  browsetv: 'Series',
  music: 'Music',
  requests: 'Requests',
  calendar: 'Calendar',
  blocklist: 'Blocklist',
  watchlists: 'Lists',
  issues: 'Issues',
  users: 'Users',
  backfill: 'Backfill',
  settings: 'Settings',
  closeSidebar: 'Close sidebar',
  arrangeFailed: 'The menu editor couldn’t be opened.',
  saveFailed: 'Your menu couldn’t be saved.',
  editMenu: 'Edit menu',
});

interface SidebarProps {
  open?: boolean;
  setClosed: () => void;
  pendingRequestsCount: number;
  openIssuesCount: number;
}

interface SidebarLinkProps {
  /** Its id in each person's saved order (server/constants/navigation). */
  id: NavItem;
  href: string;
  svgIcon: React.ReactNode;
  messagesKey: keyof typeof menuMessages;
  activeRegExp: RegExp;
  as?: string;
  requiredPermission?: Permission | Permission[];
  /** Shown only while this optional feature is on. */
  feature?: Feature;
  permissionType?: 'and' | 'or';
  dataTestId?: string;
}

/** The current page gets the accent gradient. */
const activeLink =
  'text-on-accent bg-linear-to-br/srgb from-accent to-accent-alt hover:from-accent-hover hover:to-accent-alt-hover';
const inactiveLink =
  'text-strong hover:bg-surface-raised focus:bg-surface-raised';

/** Default order; each person can rearrange. */
const SidebarLinks: SidebarLinkProps[] = [
  {
    id: 'discover',
    href: '/',
    messagesKey: 'dashboard',
    svgIcon: <SparklesIcon className="mr-3 h-6 w-6" />,
    activeRegExp: /^\/(discover\/?)?$/,
  },
  {
    id: 'movies',
    href: '/discover/movies',
    messagesKey: 'browsemovies',
    svgIcon: <FilmIcon className="mr-3 h-6 w-6" />,
    activeRegExp: /^\/discover\/movies$/,
  },
  {
    id: 'series',
    href: '/discover/tv',
    messagesKey: 'browsetv',
    svgIcon: <TvIcon className="mr-3 h-6 w-6" />,
    activeRegExp: /^\/discover\/tv$/,
  },
  {
    id: 'lists',
    href: '/lists',
    messagesKey: 'watchlists',
    svgIcon: <BookmarkIcon className="mr-3 h-6 w-6" />,
    activeRegExp: /^\/lists/,
  },
  {
    id: 'requests',
    href: '/requests',
    messagesKey: 'requests',
    svgIcon: <ClockIcon className="mr-3 h-6 w-6" />,
    activeRegExp: /^\/requests/,
  },
  {
    id: 'music',
    href: '/discover/music',
    messagesKey: 'music',
    // Only once Lidarr is set up, for people with music on.
    feature: 'music',
    svgIcon: <MusicalNoteIcon className="mr-3 h-6 w-6" />,
    activeRegExp: /^\/(discover\/music|music\/)/,
  },
  {
    id: 'calendar',
    href: '/calendar',
    messagesKey: 'calendar',
    feature: 'releaseCalendar',
    svgIcon: <CalendarDaysIcon className="mr-3 h-6 w-6" />,
    activeRegExp: /^\/calendar/,
  },
  {
    id: 'blocklist',
    href: '/blocklist',
    messagesKey: 'blocklist',
    svgIcon: <EyeSlashIcon className="mr-3 h-6 w-6" />,
    activeRegExp: /^\/blocklist/,
    requiredPermission: [
      Permission.MANAGE_BLOCKLIST,
      Permission.VIEW_BLOCKLIST,
    ],
    permissionType: 'or',
  },
  {
    id: 'issues',
    href: '/issues',
    messagesKey: 'issues',
    svgIcon: <ExclamationTriangleIcon className="mr-3 h-6 w-6" />,
    activeRegExp: /^\/issues/,
    requiredPermission: [
      Permission.MANAGE_ISSUES,
      Permission.CREATE_ISSUES,
      Permission.VIEW_ISSUES,
    ],
    permissionType: 'or',
  },
  {
    id: 'users',
    href: '/users',
    messagesKey: 'users',
    svgIcon: <UsersIcon className="mr-3 h-6 w-6" />,
    activeRegExp: /^\/users/,
    requiredPermission: Permission.MANAGE_USERS,
    dataTestId: 'sidebar-menu-users',
  },
  {
    id: 'backfill',
    href: '/backfill',
    messagesKey: 'backfill',
    svgIcon: <DocumentMagnifyingGlassIcon className="mr-3 h-6 w-6" />,
    activeRegExp: /^\/backfill/,
    requiredPermission: Permission.ADMIN,
    dataTestId: 'sidebar-menu-backfill',
  },
  {
    id: 'settings',
    href: '/settings',
    messagesKey: 'settings',
    svgIcon: <CogIcon className="mr-3 h-6 w-6" />,
    activeRegExp: /^\/settings/,
    requiredPermission: Permission.ADMIN,
    dataTestId: 'sidebar-menu-settings',
  },
];

const Sidebar = ({
  open,
  setClosed,
  pendingRequestsCount,
  openIssuesCount,
}: SidebarProps) => {
  const navRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const intl = useIntl();
  const { hasPermission } = useUser();
  const featureIsOn = useFeatureCheck();
  const {
    draft,
    setDraft,
    order,
    hidden,
    save,
    tab,
    setTab,
    origin,
    startArranging,
  } = useNavLayout();
  const { addToast } = useToasts();
  const [saving, setSaving] = useState(false);
  // Where the editor puts Save and Cancel: below the scrolling part.
  const [desktopFooter, setDesktopFooter] = useState<HTMLElement | null>(null);
  const [mobileFooter, setMobileFooter] = useState<HTMLElement | null>(null);
  const desktopNav = useRef<HTMLElement>(null);
  const NavEditor = useLazyModule(loadNavEditor, !!draft, () => {
    addToast(intl.formatMessage(menuMessages.arrangeFailed), {
      appearance: 'error',
      autoDismiss: true,
    });
    setDraft(undefined);
  });
  useClickOutside(navRef, () => setClosed());

  // Usable items in the person's order. Unusable ones (permission, feature
  // off) keep their place in the order but are left out here.
  const usable = sortByNavOrder(SidebarLinks, order)
    .filter((link) => !link.feature || featureIsOn(link.feature))
    .filter((link) =>
      link.requiredPermission
        ? hasPermission(link.requiredPermission, {
            type: link.permissionType ?? 'and',
          })
        : true
    );
  const links = withoutHiddenNav(usable, hidden);

  // When editing ends, focus goes back to the ⋯ button it started from.
  const wasEditing = useRef(false);
  useEffect(() => {
    const nav = desktopNav.current;
    if (wasEditing.current && !draft && nav?.offsetParent) {
      (
        nav.querySelector<HTMLElement>(`[data-nav-menu="${origin}"]`) ??
        nav.querySelector<HTMLElement>('a')
      )?.focus();
    }
    wasEditing.current = !!draft;
  }, [draft, origin]);

  const saveDraft = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      await save(draft);
      setDraft(undefined);
    } catch {
      addToast(intl.formatMessage(menuMessages.saveFailed), {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      setSaving(false);
    }
  };

  // While the menu is edited, the editor replaces the links.
  const editor = (footer: HTMLElement | null) =>
    draft && NavEditor ? (
      <NavEditor
        items={usable.map((link) => ({
          id: link.id,
          name: intl.formatMessage(menuMessages[link.messagesKey]),
          icon: link.svgIcon as React.ReactElement<{ className?: string }>,
        }))}
        draft={draft}
        onChange={setDraft}
        tab={tab}
        onTabChange={setTab}
        onSave={saveDraft}
        onCancel={() => setDraft(undefined)}
        saving={saving}
        footer={footer}
      />
    ) : null;

  const badge = (count: number, active: boolean) => (
    // Makes way for the ⋯ button.
    <div className="ml-auto flex transition-opacity duration-150 group-hover:opacity-0 group-has-[[data-nav-menu]:focus-visible]:opacity-0 group-has-[[data-nav-menu][data-open]]:opacity-0 pointer-coarse:mr-8 pointer-coarse:opacity-100!">
      <Badge
        badgeType={active ? 'deep' : 'default'}
        className={`rounded-md ${
          active
            ? ''
            : 'border-accent-hover! bg-linear-to-br/srgb from-accent to-accent-alt'
        }`}
      >
        {count}
      </Badge>
    </div>
  );

  return (
    <>
      <div className="lg:hidden">
        <Transition as={Fragment} show={open}>
          <div className="fixed inset-0 z-40 flex">
            <TransitionChild
              as="div"
              enter="transition-opacity ease-linear duration-300"
              enterFrom="opacity-0"
              enterTo="opacity-100"
              leave="transition-opacity ease-linear duration-300"
              leaveFrom="opacity-100"
              leaveTo="opacity-0"
            >
              <div className="fixed inset-0">
                <div className="absolute inset-0 bg-overlay-strong opacity-90" />
              </div>
            </TransitionChild>
            <TransitionChild
              as="div"
              enter="transition-transform ease-in-out duration-300"
              enterFrom="-translate-x-full"
              enterTo="translate-x-0"
              leave="transition-transform ease-in-out duration-300"
              leaveFrom="translate-x-0"
              leaveTo="-translate-x-full"
            >
              <>
                <div
                  className="sidebar relative flex h-full w-full max-w-xs flex-1 flex-col bg-sidebar"
                  data-seerr="sidebar"
                >
                  <div className="sidebar-close-button absolute right-0 -mr-14 p-1">
                    <button
                      className="flex h-12 w-12 items-center justify-center rounded-full focus:bg-gray-600 focus:outline-hidden"
                      aria-label={intl.formatMessage(menuMessages.closeSidebar)}
                      onClick={() => setClosed()}
                    >
                      <XMarkIcon className="h-6 w-6 text-white" />
                    </button>
                  </div>
                  <div ref={navRef} className="flex min-h-0 flex-1 flex-col">
                    <div className="flex flex-1 flex-col overflow-y-auto pt-4 pb-8 sm:pb-4">
                      <div className="flex shrink-0 items-center px-2">
                        <span className="w-full px-4 text-xl text-gray-50">
                          <Link href="/" className="relative block h-24 w-64">
                            <BrandLogo />
                            <SeasonMark className="absolute top-3 right-6 h-6 w-6" />
                          </Link>
                        </span>
                      </div>
                      <nav className="space-y-4 mt-10 flex-1 px-4">
                        {editor(mobileFooter) ??
                          links.map((sidebarLink) => {
                            return (
                              <Link
                                key={`mobile-${sidebarLink.messagesKey}`}
                                href={sidebarLink.href}
                                as={sidebarLink.as}
                                onClick={() => setClosed()}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    setClosed();
                                  }
                                }}
                                role="button"
                                tabIndex={0}
                                className={`flex items-center rounded-md px-2 py-2 text-base leading-6 font-medium transition duration-150 ease-in-out focus:outline-hidden ${
                                  router.pathname.match(
                                    sidebarLink.activeRegExp
                                  )
                                    ? activeLink
                                    : inactiveLink
                                } `}
                                data-testid={`${sidebarLink.dataTestId}-mobile`}
                              >
                                {sidebarLink.svgIcon}
                                {intl.formatMessage(
                                  menuMessages[sidebarLink.messagesKey]
                                )}
                              </Link>
                            );
                          })}
                        {!draft && (
                          <button
                            type="button"
                            className="flex w-full items-center rounded-md px-2 py-2 text-base leading-6 font-medium text-muted transition duration-150 ease-in-out hover:bg-surface-raised hover:text-strong focus:bg-surface-raised focus:outline-hidden"
                            onClick={() => startArranging()}
                            data-testid="sidebar-edit-menu"
                          >
                            <PencilSquareIcon className="mr-3 h-6 w-6" />
                            {intl.formatMessage(menuMessages.editMenu)}
                          </button>
                        )}
                      </nav>
                      {hasPermission(Permission.ADMIN) && !draft && (
                        <div className="px-2">
                          <VersionStatus onClick={() => setClosed()} />
                        </div>
                      )}
                    </div>
                    {draft && (
                      <div
                        ref={setMobileFooter}
                        className="shrink-0 border-t border-subtle px-4 py-3"
                      />
                    )}
                  </div>
                </div>
                <div className="w-14 shrink-0">
                  {/* Shrinks the sidebar to fit the close icon. */}
                </div>
              </>
            </TransitionChild>
          </div>
        </Transition>
      </div>

      <div className="fixed top-0 bottom-0 left-0 z-30 hidden lg:flex lg:shrink-0">
        <div className="sidebar flex w-64 flex-col" data-seerr="sidebar">
          <div className="flex h-0 flex-1 flex-col">
            <div className="flex flex-1 flex-col overflow-y-auto pb-4">
              <div className="flex shrink-0 items-center">
                <span className="w-full px-4 py-2 text-2xl text-gray-50">
                  <Link href="/" className="relative block h-24">
                    <BrandLogo eager />
                    <SeasonMark className="absolute top-3 right-0 h-6 w-6" />
                  </Link>
                </span>
              </div>
              <nav ref={desktopNav} className="space-y-4 mt-8 flex-1 px-4">
                {editor(desktopFooter) ??
                  links.map((sidebarLink) => {
                    const name = intl.formatMessage(
                      menuMessages[sidebarLink.messagesKey]
                    );
                    const active = !!router.pathname.match(
                      sidebarLink.activeRegExp
                    );
                    return (
                      <div
                        key={`desktop-${sidebarLink.messagesKey}`}
                        className="group relative"
                        data-testid={`sidebar-row-${sidebarLink.id}`}
                      >
                        <Link
                          href={sidebarLink.href}
                          as={sidebarLink.as}
                          className={`flex items-center rounded-md px-2 py-2 text-lg leading-6 font-medium transition duration-150 ease-in-out focus:outline-hidden ${
                            active ? activeLink : inactiveLink
                          } `}
                          data-testid={sidebarLink.dataTestId}
                        >
                          {sidebarLink.svgIcon}
                          {name}
                          {sidebarLink.messagesKey === 'requests' &&
                            pendingRequestsCount > 0 &&
                            hasPermission(Permission.MANAGE_REQUESTS) &&
                            badge(pendingRequestsCount, active)}
                          {sidebarLink.messagesKey === 'issues' &&
                            openIssuesCount > 0 &&
                            hasPermission(Permission.MANAGE_ISSUES) &&
                            badge(openIssuesCount, active)}
                        </Link>
                        <NavItemMenu
                          id={sidebarLink.id}
                          name={name}
                          active={active}
                        />
                      </div>
                    );
                  })}
              </nav>
              {hasPermission(Permission.ADMIN) && !draft && (
                <div className="px-2">
                  <VersionStatus />
                </div>
              )}
            </div>
            {draft && (
              <div
                ref={setDesktopFooter}
                className="shrink-0 border-t border-subtle px-4 py-3"
              />
            )}
          </div>
        </div>
      </div>
    </>
  );
};

export default Sidebar;
