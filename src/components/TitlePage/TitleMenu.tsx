import type { LibraryTitle } from '@app/components/Backfill/StartSearchModal';
import { useBackfillAction } from '@app/components/Backfill/TitleButton';
import RowMenu, { type RowMenuItem } from '@app/components/Common/RowMenu';
import { Permission, useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import {
  Cog6ToothIcon,
  DocumentMagnifyingGlassIcon,
  EllipsisHorizontalIcon,
  ExclamationTriangleIcon,
  EyeSlashIcon,
  MinusCircleIcon,
  StarIcon,
} from '@heroicons/react/24/outline';
import { IssueStatus } from '@server/constants/issue';
import type Media from '@server/entity/Media';
import type { ReactNode } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.TitlePage.TitleMenu', {
  more: 'More',
  moreFor: 'More for {title}',
  reportissue: 'Report an Issue',
  removefromwatchlist: 'Remove From Watchlist',
  addtowatchlist: 'Add To Watchlist',
  openIssues: '{count, plural, one {# open issue} other {# open issues}}',
});

interface TitleMenuProps {
  /** TMDB id. */
  id: number;
  title: string;
  media?: Media;
  /** A series' recap (useCatchMeUp). */
  recap?: { item: RowMenuItem; panel: ReactNode } | null;
  /** Whose watchlist isn't Plex's: whether it is on it, and the switch. */
  watchlist?: { on: boolean; busy: boolean; onClick: () => void };
  onReport?: () => void;
  /** The title in Radarr or Sonarr, for an admin's Backfill choice. */
  backfill?: LibraryTitle;
  manage?: { label: string; onClick: () => void };
  onBlocklist?: () => void;
}

/** What is less often wanted on a title's page, behind its dots. */
const TitleMenu = ({
  id,
  title,
  media,
  recap,
  watchlist,
  onReport,
  backfill,
  manage,
  onBlocklist,
}: TitleMenuProps) => {
  const intl = useIntl();
  const { hasPermission } = useUser();
  const search = useBackfillAction(id, backfill);

  const openIssues =
    manage &&
    hasPermission([Permission.MANAGE_ISSUES, Permission.VIEW_ISSUES], {
      type: 'or',
    })
      ? (media?.issues ?? []).filter(
          (issue) => issue.status === IssueStatus.OPEN
        ).length
      : 0;

  const groups: RowMenuItem[][] = [
    [
      ...(watchlist
        ? [
            {
              key: 'watchlist',
              label: intl.formatMessage(
                watchlist.on
                  ? messages.removefromwatchlist
                  : messages.addtowatchlist
              ),
              icon: watchlist.on ? <MinusCircleIcon /> : <StarIcon />,
              disabled: watchlist.busy,
              onClick: watchlist.onClick,
            },
          ]
        : []),
      ...(recap ? [recap.item] : []),
      ...(onReport
        ? [
            {
              key: 'report',
              label: intl.formatMessage(messages.reportissue),
              icon: <ExclamationTriangleIcon />,
              onClick: onReport,
            },
          ]
        : []),
    ],
    [
      ...(search
        ? [
            {
              key: 'backfill',
              label: search.label,
              icon: <DocumentMagnifyingGlassIcon />,
              onClick: search.onClick,
            },
          ]
        : []),
      ...(manage
        ? [
            {
              key: 'manage',
              label: manage.label,
              description: openIssues
                ? intl.formatMessage(messages.openIssues, { count: openIssues })
                : undefined,
              icon: <Cog6ToothIcon />,
              onClick: manage.onClick,
            },
          ]
        : []),
    ],
    onBlocklist
      ? [
          {
            key: 'blocklist',
            label: intl.formatMessage(globalMessages.addToBlocklist),
            icon: <EyeSlashIcon />,
            onClick: onBlocklist,
          },
        ]
      : [],
  ];
  const items = groups
    .filter((group) => group.length)
    .flatMap((group, at) =>
      group.map((item, i) => ({ ...item, separated: at > 0 && i === 0 }))
    );

  if (!items.length) {
    return null;
  }

  return (
    <>
      <RowMenu
        label={intl.formatMessage(messages.moreFor, { title })}
        buttonClassName="button-md relative flex h-full min-h-[2.375rem] w-full cursor-pointer items-center justify-center rounded-md border border-strong bg-surface/fill px-2.5 text-sm leading-5 font-medium text-gray-200 transition duration-150 ease-in-out hover:bg-surface-raised hover:text-strong focus:outline-hidden focus-visible:ring-2 focus-visible:ring-indigo-500 data-open:bg-surface-raised"
        button={
          <>
            <EllipsisHorizontalIcon className="mr-0!" />
            {/* Shown where the button is wide (globals.css). */}
            <span className="title-action-more-label">
              {intl.formatMessage(messages.more)}
            </span>
            {openIssues > 0 ? (
              <>
                <span className="absolute -top-1 -right-1 h-3 w-3 rounded-full bg-red-600" />
                <span className="absolute -top-1 -right-1 h-3 w-3 animate-ping rounded-full bg-red-600" />
              </>
            ) : (
              search?.active && (
                <span className="absolute -top-1 -right-1 h-3 w-3 rounded-full bg-indigo-500" />
              )
            )}
          </>
        }
        items={items}
      />
      {recap?.panel}
      {search?.dialog}
    </>
  );
};

export default TitleMenu;
