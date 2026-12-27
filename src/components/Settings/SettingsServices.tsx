import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import PageTitle from '@app/components/Common/PageTitle';
import RowMenu from '@app/components/Common/RowMenu';
import {
  SettingsGroup,
  SettingsLinkRow,
  SettingsRow,
  SettingsTile,
  SettingsTiles,
} from '@app/components/Common/SettingsCards';
import AnimeCheck from '@app/components/Settings/AnimeCheck';
import AnimeSettings from '@app/components/Settings/AnimeSettings';
import {
  useRadarrService,
  useSonarrService,
} from '@app/components/Settings/ArrService';
import OverrideRules from '@app/components/Settings/OverrideRule/OverrideRules';
import ServiceState, {
  useServiceStates,
} from '@app/components/Settings/ServiceKind/ServiceState';
import useBazarrService from '@app/components/Settings/SettingsBazarr';
import useDownloadClientsService from '@app/components/Settings/SettingsDownloadClients';
import useLidarrService from '@app/components/Settings/SettingsLidarr';
import useMaintainerrService from '@app/components/Settings/SettingsMaintainerr';
import useProwlarrService from '@app/components/Settings/SettingsProwlarr';
import useSoulseekService from '@app/components/Settings/SettingsSoulseek';
import useTautulliService from '@app/components/Settings/SettingsTautulli';
import useTraktService from '@app/components/Settings/SettingsTrakt';
import useSettings from '@app/hooks/useSettings';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import {
  ArrowPathIcon,
  ArrowTopRightOnSquareIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
} from '@heroicons/react/24/solid';
import type { RadarrSettings, SonarrSettings } from '@server/lib/settings';
import { Fragment } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Settings', {
  services: 'Services',
  servicesDescription: 'The apps Seerr AI works with.',
  connected: 'Connected',
  nothingConnected: 'Nothing yet',
  nothingConnectedTip:
    'Start with Radarr for movies and Sonarr for series, so requests have somewhere to go.',
  availableToAdd: 'Available to add',
  addService: 'Add',
  addNamed: 'Add {name}',
  moreFor: 'More for {name}',
  open: 'Open {name}',
  couldNotLoad: 'These settings could not be loaded.',
  rules: 'Rules',
});

export interface DVRTestResponse {
  profiles: {
    id: number;
    name: string;
  }[];
  rootFolders: {
    id: number;
    path: string;
  }[];
  tags: {
    id: number;
    label: string;
  }[];
  urlBase?: string;
}

export type RadarrTestResponse = DVRTestResponse;

export type SonarrTestResponse = DVRTestResponse & {
  languageProfiles:
    | {
        id: number;
        name: string;
      }[]
    | null;
};

const SettingsServices = () => {
  const intl = useIntl();
  const { currentSettings } = useSettings();
  const { data: radarrServers } = useSWR<RadarrSettings[]>(
    '/api/v1/settings/radarr'
  );
  const { data: sonarrServers } = useSWR<SonarrSettings[]>(
    '/api/v1/settings/sonarr'
  );

  const radarr = useRadarrService();
  const sonarr = useSonarrService();
  const lidarr = useLidarrService();
  const prowlarr = useProwlarrService();
  const downloadClients = useDownloadClientsService();
  const soulseek = useSoulseekService();
  const bazarr = useBazarrService();
  const maintainerr = useMaintainerrService();
  const trakt = useTraktService();
  const tautulli = useTautulliService();
  const kinds = [
    radarr,
    sonarr,
    lidarr,
    prowlarr,
    downloadClients,
    soulseek,
    bazarr,
    maintainerr,
    trakt,
    tautulli,
  ].filter((kind) => kind !== null);

  const servers = kinds.flatMap((kind) => kind.servers);
  // Asked again whenever a service is added, changed or removed.
  const checked = servers.flatMap((server) =>
    server.healthId ? [`${server.healthId}@${server.details[0]}`] : []
  );
  const loading = kinds.some((kind) => kind.state === 'loading');
  // Once all are known, not again as each kind's list comes in.
  const stateOf = useServiceStates(loading ? [] : checked);

  const failed = kinds.filter((kind) => kind.state === 'failed');
  const missing = kinds.filter(
    (kind) => kind.state === 'ready' && !kind.servers.length
  );
  const addable = kinds.filter(
    (kind) => kind.state === 'ready' && kind.onAdd !== undefined
  );
  const hasArr = !!radarrServers?.length || !!sonarrServers?.length;

  return (
    <>
      <PageTitle
        title={[
          intl.formatMessage(messages.services),
          intl.formatMessage(globalMessages.settings),
        ]}
      />
      <div className="mb-6">
        <h3 className="heading">{intl.formatMessage(messages.services)}</h3>
        <p className="description">
          {intl.formatMessage(messages.servicesDescription)}
        </p>
      </div>
      {kinds.map((kind) => (
        <Fragment key={kind.key}>
          {kind.note}
          {kind.dialogs}
        </Fragment>
      ))}

      {loading ? (
        <LoadingSpinner />
      ) : (
        <>
          <SettingsGroup
            title={intl.formatMessage(messages.connected)}
            action={
              addable.length > 0 && (
                <RowMenu
                  label={intl.formatMessage(messages.addService)}
                  button={
                    <>
                      <PlusIcon className="h-4 w-4" aria-hidden="true" />
                      <span>{intl.formatMessage(messages.addService)}</span>
                    </>
                  }
                  buttonClassName="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-on-accent transition-colors hover:bg-accent-hover focus:outline-hidden focus-visible:ring-2 focus-visible:ring-indigo-500"
                  items={addable.map((kind) => ({
                    key: kind.key,
                    label: kind.name,
                    icon: kind.logo,
                    onClick: kind.onAdd,
                  }))}
                />
              )
            }
          >
            {!servers.length && !failed.length && (
              <SettingsRow
                title={intl.formatMessage(messages.nothingConnected)}
                description={intl.formatMessage(messages.nothingConnectedTip)}
              />
            )}
            {servers.map((server) => (
              <div key={server.key} className="flex items-center pr-2">
                <SettingsLinkRow
                  icon={server.logo}
                  title={
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 break-words">{server.name}</span>
                      {server.tag && (
                        <span className="rounded-full bg-field px-2 py-px text-xs font-normal text-gray-200">
                          {server.tag}
                        </span>
                      )}
                    </span>
                  }
                  description={
                    <>
                      {server.details.filter(Boolean).join(' · ')}
                      <span className="mt-0.5 block sm:hidden">
                        <ServiceState state={stateOf(server.healthId)} />
                      </span>
                    </>
                  }
                  onClick={server.onEdit}
                >
                  <span className="hidden sm:block">
                    <ServiceState state={stateOf(server.healthId)} />
                  </span>
                </SettingsLinkRow>
                <RowMenu
                  label={intl.formatMessage(messages.moreFor, {
                    name: server.name,
                  })}
                  items={[
                    {
                      key: 'open',
                      label: intl.formatMessage(messages.open, {
                        name: server.name,
                      }),
                      icon: <ArrowTopRightOnSquareIcon />,
                      href: server.url,
                    },
                    {
                      key: 'edit',
                      label: intl.formatMessage(globalMessages.edit),
                      icon: <PencilIcon />,
                      onClick: server.onEdit,
                    },
                    {
                      key: 'delete',
                      label: intl.formatMessage(globalMessages.delete),
                      icon: <TrashIcon />,
                      danger: true,
                      onClick: server.onDelete,
                    },
                  ]}
                />
              </div>
            ))}
            {failed.map((kind) => (
              <SettingsRow
                key={kind.key}
                icon={kind.logo}
                title={kind.name}
                description={intl.formatMessage(messages.couldNotLoad)}
              >
                <Button buttonSize="sm" onClick={kind.onRetry}>
                  <ArrowPathIcon />
                  <span>{intl.formatMessage(globalMessages.retry)}</span>
                </Button>
              </SettingsRow>
            ))}
          </SettingsGroup>

          {missing.length > 0 && (
            <SettingsTiles title={intl.formatMessage(messages.availableToAdd)}>
              {missing.map((kind) => (
                <SettingsTile
                  key={kind.key}
                  icon={kind.logo}
                  title={kind.name}
                  description={kind.purpose}
                >
                  <Button
                    buttonSize="sm"
                    buttonType="ghost"
                    onClick={kind.onAdd}
                    aria-label={intl.formatMessage(messages.addNamed, {
                      name: kind.name,
                    })}
                  >
                    {intl.formatMessage(messages.addService)}
                  </Button>
                </SettingsTile>
              ))}
            </SettingsTiles>
          )}

          <SettingsGroup title={intl.formatMessage(messages.rules)}>
            {radarrServers && sonarrServers && (
              <OverrideRules
                radarrServices={radarrServers}
                sonarrServices={sonarrServers}
              />
            )}
            <AnimeSettings />
            {currentSettings.animeEnabled && hasArr && <AnimeCheck />}
          </SettingsGroup>
        </>
      )}
    </>
  );
};

export default SettingsServices;
