import {
  SettingsGroup,
  SettingsPicker,
} from '@app/components/Common/SettingsCards';
import type {
  Level,
  RequestColumnId,
  RequestKind,
} from '@app/components/PermissionEdit/levels';
import {
  levelOf,
  permissionSwitch,
  requestSwitch,
  togglePermission,
  toggleRequest,
  withLevel,
} from '@app/components/PermissionEdit/levels';
import useSettings from '@app/hooks/useSettings';
import type { User } from '@app/hooks/useUser';
import { Permission } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { SERVER_NAMES } from '@app/utils/mediaServerAccounts';
import type { MessageDescriptor } from 'react-intl';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.PermissionEdit', {
  level: 'Level',
  levelRequest: 'Can request',
  levelRequestDescription: 'Someone approves each one',
  levelTrusted: 'Trusted',
  levelTrustedDescription: 'Approved right away',
  levelManager: 'Manager',
  levelManagerDescription: 'Approves and handles issues',
  admin: 'Admin',
  adminDescription: 'Everything',
  requesting: 'Requesting',
  columnRequest: 'Can request',
  columnApprove: 'Approved right away',
  columnWatchlist: 'From watchlist',
  column4k: '4K',
  columnApprove4k: '4K right away',
  sees: 'Sees',
  does: 'Does',
  users: 'Manage users',
  usersDescription: 'Everyone except admins',
  managerequests: 'Manage requests',
  managerequestsDescription:
    'Approve, edit and decline them. Their own are approved right away',
  requestMovies: 'Request Movies',
  requestMoviesDescription: 'Can request movies in non-4K.',
  requestTv: 'Request Series',
  requestTvDescription: 'Can request series in non-4K.',
  requestMusic: 'Request Music',
  requestMusicDescription: 'Can request albums, sent to Lidarr.',
  autoapproveMovies: 'Auto-Approve Movies',
  autoapproveMoviesDescription:
    'Non-4K movie requests are approved automatically.',
  autoapproveSeries: 'Auto-Approve Series',
  autoapproveSeriesDescription:
    'Non-4K series requests are approved automatically.',
  autoapproveMusic: 'Auto-Approve Music',
  autoapproveMusicDescription: 'Music requests are approved automatically.',
  autoapprove4kMovies: 'Auto-Approve 4K Movies',
  autoapprove4kMoviesDescription:
    '4K movie requests are approved automatically.',
  autoapprove4kSeries: 'Auto-Approve 4K Series',
  autoapprove4kSeriesDescription:
    '4K series requests are approved automatically.',
  request4kMovies: 'Request 4K Movies',
  request4kMoviesDescription: 'Can request movies in 4K.',
  request4kTv: 'Request 4K Series',
  request4kTvDescription: 'Can request series in 4K.',
  advancedrequest: 'Choose server and quality when requesting',
  autorequestMovies: 'Auto-Request Movies',
  autorequestMoviesDescription:
    'Movies on their watchlist can be requested automatically, in non-4K.',
  autorequestSeries: 'Auto-Request Series',
  autorequestSeriesDescription:
    'Series on their watchlist can be requested automatically, in non-4K.',
  viewrequests: 'Everyone’s requests',
  manageissues: 'Manage issues',
  createissues: 'Report issues',
  viewissues: 'Reported issues',
  viewrecent: 'Recently added titles',
  viewwatchlists: 'Everyone’s {mediaServerName} watchlists',
  manageblocklist: 'Manage the blocklist',
  viewblocklistedItems: 'The blocklist',
});

export const LEVEL_MESSAGES: Record<
  Level,
  { label: MessageDescriptor; description: MessageDescriptor }
> = {
  request: {
    label: messages.levelRequest,
    description: messages.levelRequestDescription,
  },
  trusted: {
    label: messages.levelTrusted,
    description: messages.levelTrustedDescription,
  },
  manager: {
    label: messages.levelManager,
    description: messages.levelManagerDescription,
  },
  admin: { label: messages.admin, description: messages.adminDescription },
};

const COLUMNS: { id: RequestColumnId; label: MessageDescriptor }[] = [
  { id: 'request', label: messages.columnRequest },
  { id: 'autoapprove', label: messages.columnApprove },
  { id: 'autorequest', label: messages.columnWatchlist },
  { id: 'request4k', label: messages.column4k },
  { id: 'autoapprove4k', label: messages.columnApprove4k },
];

interface Cell {
  id: string;
  name: MessageDescriptor;
  description: MessageDescriptor;
}

const ROWS: {
  kind: RequestKind;
  label: MessageDescriptor;
  cells: Partial<Record<RequestColumnId, Cell>>;
}[] = [
  {
    kind: 'movie',
    label: globalMessages.movies,
    cells: {
      request: {
        id: 'request-movies',
        name: messages.requestMovies,
        description: messages.requestMoviesDescription,
      },
      autoapprove: {
        id: 'autoapprovemovies',
        name: messages.autoapproveMovies,
        description: messages.autoapproveMoviesDescription,
      },
      autorequest: {
        id: 'autorequestmovies',
        name: messages.autorequestMovies,
        description: messages.autorequestMoviesDescription,
      },
      request4k: {
        id: 'request4k-movies',
        name: messages.request4kMovies,
        description: messages.request4kMoviesDescription,
      },
      autoapprove4k: {
        id: 'autoapprove4k-movies',
        name: messages.autoapprove4kMovies,
        description: messages.autoapprove4kMoviesDescription,
      },
    },
  },
  {
    kind: 'tv',
    label: globalMessages.tvshows,
    cells: {
      request: {
        id: 'request-tv',
        name: messages.requestTv,
        description: messages.requestTvDescription,
      },
      autoapprove: {
        id: 'autoapprovetv',
        name: messages.autoapproveSeries,
        description: messages.autoapproveSeriesDescription,
      },
      autorequest: {
        id: 'autorequesttv',
        name: messages.autorequestSeries,
        description: messages.autorequestSeriesDescription,
      },
      request4k: {
        id: 'request4k-tv',
        name: messages.request4kTv,
        description: messages.request4kTvDescription,
      },
      autoapprove4k: {
        id: 'autoapprove4k-tv',
        name: messages.autoapprove4kSeries,
        description: messages.autoapprove4kSeriesDescription,
      },
    },
  },
  {
    kind: 'music',
    label: globalMessages.music,
    cells: {
      request: {
        id: 'request-music',
        name: messages.requestMusic,
        description: messages.requestMusicDescription,
      },
      autoapprove: {
        id: 'autoapprovemusic',
        name: messages.autoapproveMusic,
        description: messages.autoapproveMusicDescription,
      },
    },
  },
];

interface PermissionRow {
  id: string;
  permission: Permission;
  label: MessageDescriptor;
  description?: MessageDescriptor;
}

const SEES: PermissionRow[] = [
  {
    id: 'viewrequests',
    permission: Permission.REQUEST_VIEW,
    label: messages.viewrequests,
  },
  {
    id: 'viewrecent',
    permission: Permission.RECENT_VIEW,
    label: messages.viewrecent,
  },
  {
    id: 'viewwatchlists',
    permission: Permission.WATCHLIST_VIEW,
    label: messages.viewwatchlists,
  },
  {
    id: 'viewissues',
    permission: Permission.VIEW_ISSUES,
    label: messages.viewissues,
  },
  {
    id: 'viewblocklisteditems',
    permission: Permission.VIEW_BLOCKLIST,
    label: messages.viewblocklistedItems,
  },
];

const DOES: PermissionRow[] = [
  {
    id: 'createissues',
    permission: Permission.CREATE_ISSUES,
    label: messages.createissues,
  },
  {
    id: 'advancedrequest',
    permission: Permission.REQUEST_ADVANCED,
    label: messages.advancedrequest,
  },
  {
    id: 'managerequest',
    permission: Permission.MANAGE_REQUESTS,
    label: messages.managerequests,
    description: messages.managerequestsDescription,
  },
  {
    id: 'manageissues',
    permission: Permission.MANAGE_ISSUES,
    label: messages.manageissues,
  },
  {
    id: 'manageblocklist',
    permission: Permission.MANAGE_BLOCKLIST,
    label: messages.manageblocklist,
  },
  {
    id: 'users',
    permission: Permission.MANAGE_USERS,
    label: messages.users,
    description: messages.usersDescription,
  },
];

interface PermissionEditProps {
  actingUser?: User;
  currentUser?: User;
  currentPermission: number;
  /** Leaves out the levels, for a page with its own picker. */
  withoutLevels?: boolean;
  onUpdate: (newPermissions: number) => void;
}

/**
 * Someone's permissions: a level to pick, then a switch for each. Needs the
 * settings look around it (data-seerr="settings").
 */
export const PermissionEdit = ({
  actingUser,
  currentUser,
  currentPermission,
  withoutLevels,
  onUpdate,
}: PermissionEditProps) => {
  const intl = useIntl();
  const { currentSettings } = useSettings();
  // Watchlists live on Plex for Plex users and here for others, so name every connected server.
  const watchlistServers = intl.formatList(
    currentSettings.mediaServers.map((server) => SERVER_NAMES[server.kind]),
    { type: 'conjunction' }
  );
  const musicReady = currentSettings.musicReady;
  const level = levelOf(currentPermission, musicReady);
  // The owner has everything, and only the owner makes or unmakes an admin.
  const owner = currentUser?.id === 1;
  const byOwner = actingUser?.id === 1;
  const levels: Level[] = ['request', 'trusted', 'manager'];
  if (byOwner || level === 'admin') {
    levels.push('admin');
  }

  const permissionRow = ({
    id,
    permission,
    label,
    description,
  }: PermissionRow) => {
    const { checked, disabled } = permissionSwitch(
      currentPermission,
      permission
    );
    return (
      <div key={id} className="form-row">
        <label htmlFor={id} className="checkbox-label">
          {intl.formatMessage(label, { mediaServerName: watchlistServers })}
          {description && (
            <span className="label-tip">{intl.formatMessage(description)}</span>
          )}
        </label>
        <div className="form-input-area">
          <input
            id={id}
            name="permissions"
            type="checkbox"
            checked={checked || owner}
            disabled={disabled || owner}
            onChange={() =>
              onUpdate(togglePermission(currentPermission, permission))
            }
          />
        </div>
      </div>
    );
  };

  return (
    <>
      {!withoutLevels && (
        <SettingsPicker
          label={intl.formatMessage(messages.level)}
          choices={levels.map((value) => ({
            value,
            label: intl.formatMessage(LEVEL_MESSAGES[value].label),
            description: intl.formatMessage(LEVEL_MESSAGES[value].description),
          }))}
          value={owner ? 'admin' : level}
          disabled={owner || (level === 'admin' && !byOwner)}
          onChange={(next) => onUpdate(withLevel(currentPermission, next))}
        />
      )}
      <SettingsGroup title={intl.formatMessage(messages.requesting)}>
        <div className="grid grid-cols-[minmax(3.25rem,auto)_repeat(5,minmax(0,1fr))] items-center px-3 py-2.5 text-center text-[0.6875rem] leading-4 font-medium text-muted sm:grid-cols-[minmax(6rem,1fr)_repeat(5,minmax(0,1.3fr))] sm:px-[1.125rem] sm:text-[0.8125rem]">
          <span />
          {COLUMNS.map((column) => (
            <span key={column.id} className="px-0.5">
              {intl.formatMessage(column.label)}
            </span>
          ))}
        </div>
        {ROWS.filter((row) => row.kind !== 'music' || musicReady).map((row) => (
          <div
            key={row.kind}
            className="grid grid-cols-[minmax(3.25rem,auto)_repeat(5,minmax(0,1fr))] items-center px-3 py-3 sm:grid-cols-[minmax(6rem,1fr)_repeat(5,minmax(0,1.3fr))] sm:px-[1.125rem]"
          >
            <span className="font-medium text-gray-100">
              {intl.formatMessage(row.label)}
            </span>
            {COLUMNS.map((column) => {
              const cell = row.cells[column.id];
              if (!cell) {
                return <span key={column.id} />;
              }
              const { checked, disabled } = requestSwitch(
                currentPermission,
                column.id,
                row.kind,
                row.kind === 'movie'
                  ? currentSettings.movie4kEnabled
                  : currentSettings.series4kEnabled
              );
              return (
                <span key={column.id} className="flex justify-center">
                  <input
                    id={cell.id}
                    name="permissions"
                    type="checkbox"
                    aria-label={intl.formatMessage(cell.name)}
                    title={intl.formatMessage(cell.description)}
                    checked={checked}
                    disabled={disabled || owner}
                    onChange={() =>
                      onUpdate(
                        toggleRequest(currentPermission, column.id, row.kind)
                      )
                    }
                  />
                </span>
              );
            })}
          </div>
        ))}
      </SettingsGroup>
      <SettingsGroup title={intl.formatMessage(messages.sees)}>
        {SEES.map(permissionRow)}
      </SettingsGroup>
      <SettingsGroup title={intl.formatMessage(messages.does)}>
        {DOES.map(permissionRow)}
      </SettingsGroup>
    </>
  );
};

export default PermissionEdit;
