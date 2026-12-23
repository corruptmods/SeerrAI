import RadarrLogo from '@app/assets/services/radarr.svg';
import SonarrLogo from '@app/assets/services/sonarr.svg';
import Alert from '@app/components/Common/Alert';
import RadarrModal from '@app/components/Settings/RadarrModal';
import type { ServiceKind } from '@app/components/Settings/ServiceKind';
import {
  addressOf,
  stateOf,
  useServerTag,
  useServiceDialogs,
} from '@app/components/Settings/ServiceKind';
import SonarrModal from '@app/components/Settings/SonarrModal';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import type { RadarrSettings, SonarrSettings } from '@server/lib/settings';
import axios from 'axios';
import type { ReactNode } from 'react';
import { useIntl } from 'react-intl';
import useSWR, { mutate as globalMutate } from 'swr';

const messages = defineMessages('components.Settings', {
  radarrPurpose: 'Movie requests',
  sonarrPurpose: 'Series requests',
  deleteserverconfirm: 'Are you sure you want to delete this server?',
  noDefaultServer:
    'Mark a {serverType} server as default so {mediaType} requests can be processed.',
  noDefaultNon4kServer:
    'With one {serverType} server for both non-4K and 4K, or only 4K, do <strong>NOT</strong> mark it as a 4K server.',
  noDefault4kServer:
    'Mark a 4K {serverType} server as default to allow 4K {mediaType} requests.',
  mediaTypeMovie: 'movie',
  mediaTypeSeries: 'series',
  deleteServer: 'Delete {serverType} Server',
});

interface ArrOptions<T> {
  type: 'radarr' | 'sonarr';
  editor: (server: T | null, close: () => void, saved: () => void) => ReactNode;
}

/** Radarr or Sonarr servers, saying so while a default is missing. */
const useArrService = <T extends RadarrSettings | SonarrSettings>({
  type,
  editor,
}: ArrOptions<T>): ServiceKind => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const tagOf = useServerTag();
  const isRadarr = type === 'radarr';
  const name = isRadarr ? 'Radarr' : 'Sonarr';
  const Logo = isRadarr ? RadarrLogo : SonarrLogo;
  const { data, error, mutate } = useSWR<T[]>(`/api/v1/settings/${type}`);

  const refresh = () => {
    void mutate();
    void globalMutate('/api/v1/settings/public');
    void globalMutate('/api/v1/settings/anime');
  };

  const { edit, askRemove, dialogs } = useServiceDialogs<T>({
    editor: (server, close) =>
      editor(server, close, () => {
        refresh();
        close();
      }),
    remove: async (server) => {
      try {
        await axios.delete(`/api/v1/settings/${type}/${server.id}`);
      } catch {
        addToast(intl.formatMessage(globalMessages.error), {
          appearance: 'error',
          autoDismiss: true,
        });
      }
      refresh();
    },
    removeTitle: intl.formatMessage(messages.deleteServer, {
      serverType: name,
    }),
    removeText: intl.formatMessage(messages.deleteserverconfirm),
  });

  const missingDefault = !data?.length
    ? undefined
    : !data.some((server) => server.isDefault)
      ? messages.noDefaultServer
      : !data.some((server) => server.isDefault && !server.is4k)
        ? messages.noDefaultNon4kServer
        : data.some((server) => server.is4k) &&
            !data.some((server) => server.isDefault && server.is4k)
          ? messages.noDefault4kServer
          : undefined;

  const logo = <Logo className="service-logo settings-logo" />;
  return {
    key: type,
    name,
    purpose: intl.formatMessage(
      isRadarr ? messages.radarrPurpose : messages.sonarrPurpose
    ),
    logo,
    state: stateOf(data, error),
    onRetry: () => void mutate(),
    servers: (data ?? []).map((server) => ({
      key: `${type}-${server.id}`,
      healthId: `${type}:${server.id}`,
      name: server.name,
      logo,
      tag: tagOf(server),
      details: [addressOf(server), server.activeProfileName],
      url: server.externalUrl || addressOf(server),
      onEdit: () => edit(server),
      onDelete: () => askRemove(server),
    })),
    onAdd: () => edit(null),
    note: missingDefault && (
      <Alert
        title={intl.formatMessage(missingDefault, {
          serverType: name,
          mediaType: intl.formatMessage(
            isRadarr ? messages.mediaTypeMovie : messages.mediaTypeSeries
          ),
          strong: (msg: ReactNode) => (
            <strong className="font-semibold text-strong">{msg}</strong>
          ),
        })}
      />
    ),
    dialogs,
  };
};

export const useRadarrService = () =>
  useArrService<RadarrSettings>({
    type: 'radarr',
    editor: (radarr, close, saved) => (
      <RadarrModal radarr={radarr} onClose={close} onSave={saved} />
    ),
  });

export const useSonarrService = () =>
  useArrService<SonarrSettings>({
    type: 'sonarr',
    editor: (sonarr, close, saved) => (
      <SonarrModal sonarr={sonarr} onClose={close} onSave={saved} />
    ),
  });
