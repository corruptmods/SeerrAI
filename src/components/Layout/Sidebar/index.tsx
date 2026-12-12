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
  Bars2Icon,
  BookmarkIcon,
  CalendarDaysIcon,
  ClockIcon,
  CogIcon,
  DocumentMagnifyingGlassIcon,
  ExclamationTriangleIcon,
  EyeSlashIcon,
  FilmIcon,
  MusicalNoteIcon,
  SparklesIcon,
  TvIcon,
  UsersIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import type { Feature } from '@server/constants/features';
import type { NavItem } from '@server/constants/navigation';
import {
  editableNavLayout,
  moveNavItem,
  sortByNavOrder,
  withoutHiddenNav,
} from '@server/constants/navigation';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { Fragment, useRef, useState } from 'react';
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
  dragToMove: 'Drag to move',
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
  const { draft, setDraft, order, hidden, save, saved } = useNavLayout();
  const { addToast } = useToasts();
  const [saving, setSaving] = useState(false);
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

  // Dragging a desktop item by its handle: the item, and where it would go.
  const [dragging, setDragging] = useState<NavItem>();
  const [dropAt, setDropAt] = useState<{
    id: NavItem;
    side: 'before' | 'after';
  }>();
  const endDrag = () => {
    setDragging(undefined);
    setDropAt(undefined);
  };
  const dropOn = async (
    id: NavItem,
    target: NavItem,
    side: 'before' | 'after'
  ) => {
    const layout = editableNavLayout(saved);
    try {
      await save({
        ...layout,
        order: moveNavItem(layout.order, id, target, side),
      });
    } catch {
      addToast(intl.formatMessage(menuMessages.saveFailed), {
        appearance: 'error',
        autoDismiss: true,
      });
    }
  };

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

  // While arranging the menu (Arrange menu), the editor replaces the links.
  const editor =
    draft && NavEditor ? (
      <NavEditor
        items={usable.map((link) => ({
          id: link.id,
          name: intl.formatMessage(menuMessages[link.messagesKey]),
          icon: link.svgIcon as React.ReactElement<{ className?: string }>,
        }))}
        draft={draft}
        onChange={setDraft}
        onSave={saveDraft}
        onCancel={() => setDraft(undefined)}
        saving={saving}
      />
    ) : null;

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
                  <div
                    ref={navRef}
                    className="flex flex-1 flex-col overflow-y-auto pt-4 pb-8 sm:pb-4"
                  >
                    <div className="flex shrink-0 items-center px-2">
                      <span className="w-full px-4 text-xl text-gray-50">
                        <Link href="/" className="relative block h-24 w-64">
                          <BrandLogo />
                          <SeasonMark className="absolute top-3 right-6 h-6 w-6" />
                        </Link>
                      </span>
                    </div>
                    <nav className="space-y-4 mt-10 flex-1 px-4">
                      {editor ??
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
                                router.pathname.match(sidebarLink.activeRegExp)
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
                    </nav>
                    {hasPermission(Permission.ADMIN) && (
                      <div className="px-2">
                        <VersionStatus onClick={() => setClosed()} />
                      </div>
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
              <nav className="space-y-4 mt-8 flex-1 px-4">
                {editor ??
                  links.map((sidebarLink) => {
                    const name = intl.formatMessage(
                      menuMessages[sidebarLink.messagesKey]
                    );
                    const dropSide =
                      dropAt?.id === sidebarLink.id ? dropAt.side : undefined;
                    return (
                      <div
                        key={`desktop-${sidebarLink.messagesKey}`}
                        className={`group relative flex items-center gap-1 ${
                          dragging === sidebarLink.id ? 'opacity-50' : ''
                        }`}
                        data-testid={`sidebar-row-${sidebarLink.id}`}
                        onDragOver={(e) => {
                          if (!dragging || dragging === sidebarLink.id) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          const box = e.currentTarget.getBoundingClientRect();
                          const side =
                            e.clientY < box.top + box.height / 2
                              ? 'before'
                              : 'after';
                          if (
                            dropAt?.id !== sidebarLink.id ||
                            dropAt.side !== side
                          ) {
                            setDropAt({ id: sidebarLink.id, side });
                          }
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (dragging && dropSide) {
                            dropOn(dragging, sidebarLink.id, dropSide);
                          }
                          endDrag();
                        }}
                      >
                        {dropSide && (
                          <div
                            className={`pointer-events-none absolute right-0 left-0 h-0.5 rounded-full bg-accent ${
                              dropSide === 'before' ? '-top-2' : '-bottom-2'
                            }`}
                          />
                        )}
                        <span
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', name);
                            const row = e.currentTarget.parentElement;
                            if (row) e.dataTransfer.setDragImage(row, 16, 20);
                            setDragging(sidebarLink.id);
                          }}
                          onDragEnd={endDrag}
                          title={intl.formatMessage(menuMessages.dragToMove)}
                          aria-hidden="true"
                          className="absolute top-1/2 -left-4 flex h-8 w-4 -translate-y-1/2 cursor-grab items-center justify-center text-muted opacity-0 group-hover:opacity-100 hover:text-strong active:cursor-grabbing"
                          data-testid={`sidebar-drag-${sidebarLink.id}`}
                        >
                          <Bars2Icon className="h-4 w-4" />
                        </span>
                        <Link
                          href={sidebarLink.href}
                          as={sidebarLink.as}
                          className={`flex min-w-0 flex-1 items-center rounded-md px-2 py-2 text-lg leading-6 font-medium transition duration-150 ease-in-out focus:outline-hidden ${
                            router.pathname.match(sidebarLink.activeRegExp)
                              ? activeLink
                              : inactiveLink
                          } `}
                          data-testid={sidebarLink.dataTestId}
                        >
                          {sidebarLink.svgIcon}
                          {intl.formatMessage(
                            menuMessages[sidebarLink.messagesKey]
                          )}
                          {sidebarLink.messagesKey === 'requests' &&
                            pendingRequestsCount > 0 &&
                            hasPermission(Permission.MANAGE_REQUESTS) && (
                              <div className="ml-auto flex">
                                <Badge
                                  badgeType={
                                    router.pathname.match(
                                      sidebarLink.activeRegExp
                                    )
                                      ? 'deep'
                                      : 'default'
                                  }
                                  className={`rounded-md ${
                                    router.pathname.match(
                                      sidebarLink.activeRegExp
                                    )
                                      ? ''
                                      : 'border-accent-hover! bg-linear-to-br/srgb from-accent to-accent-alt'
                                  }`}
                                >
                                  {pendingRequestsCount}
                                </Badge>
                              </div>
                            )}
                          {sidebarLink.messagesKey === 'issues' &&
                            openIssuesCount > 0 &&
                            hasPermission(Permission.MANAGE_ISSUES) && (
                              <div className="ml-auto flex">
                                <Badge
                                  badgeType={
                                    router.pathname.match(
                                      sidebarLink.activeRegExp
                                    )
                                      ? 'deep'
                                      : 'default'
                                  }
                                  className={`rounded-md ${
                                    router.pathname.match(
                                      sidebarLink.activeRegExp
                                    )
                                      ? ''
                                      : 'border-accent-hover! bg-linear-to-br/srgb from-accent to-accent-alt'
                                  }`}
                                >
                                  {openIssuesCount}
                                </Badge>
                              </div>
                            )}
                        </Link>
                        <NavItemMenu id={sidebarLink.id} name={name} />
                      </div>
                    );
                  })}
              </nav>
              {hasPermission(Permission.ADMIN) && (
                <div className="px-2">
                  <VersionStatus />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
};

export default Sidebar;
