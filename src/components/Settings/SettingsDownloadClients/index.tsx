import DelugeLogo from '@app/assets/services/deluge.svg';
import NzbgetLogo from '@app/assets/services/nzbget.svg';
import QbittorrentLogo from '@app/assets/services/qbittorrent.svg';
import RtorrentLogo from '@app/assets/services/rtorrent.svg';
import SabnzbdLogo from '@app/assets/services/sabnzbd.svg';
import TransmissionLogo from '@app/assets/services/transmission.svg';
import type { ShownDownloadClient } from '@app/components/Settings/DownloadClientModal';
import DownloadClientModal from '@app/components/Settings/DownloadClientModal';
import type { ServiceKind } from '@app/components/Settings/ServiceKind';
import {
  addressOf,
  stateOf,
  useServiceDialogs,
} from '@app/components/Settings/ServiceKind';
import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import { ArrowDownTrayIcon } from '@heroicons/react/24/outline';
import axios from 'axios';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Settings.SettingsDownloadClients', {
  name: 'Download client',
  purpose: 'Live download progress, and downloads for Backfill',
  sabnzbd: 'SABnzbd',
  nzbget: 'NZBGet',
  qbittorrent: 'qBittorrent',
  transmission: 'Transmission',
  deluge: 'Deluge',
  rtorrent: 'rTorrent',
  deleteClient: 'Delete Download Client',
  deleteClientConfirm: 'Delete this download client?',
  deleteFailed: 'Could not delete the download client.',
});

const LOGOS: Record<
  ShownDownloadClient['type'],
  React.FC<React.SVGProps<SVGSVGElement>>
> = {
  sabnzbd: SabnzbdLogo,
  nzbget: NzbgetLogo,
  qbittorrent: QbittorrentLogo,
  transmission: TransmissionLogo,
  deluge: DelugeLogo,
  rtorrent: RtorrentLogo,
};

/** Download clients, each with its own logo. */
const useDownloadClientsService = (): ServiceKind => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { data, error, mutate } = useSWR<ShownDownloadClient[]>(
    '/api/v1/settings/download-clients'
  );

  const { edit, askRemove, dialogs } = useServiceDialogs<ShownDownloadClient>({
    editor: (client, close) => (
      <DownloadClientModal
        client={client}
        onClose={close}
        onSave={() => {
          void mutate();
          close();
        }}
      />
    ),
    remove: async (client) => {
      try {
        await axios.delete(`/api/v1/settings/download-clients/${client.id}`);
        void mutate();
      } catch {
        addToast(intl.formatMessage(messages.deleteFailed), {
          appearance: 'error',
          autoDismiss: true,
        });
      }
    },
    removeTitle: intl.formatMessage(messages.deleteClient),
    removeText: intl.formatMessage(messages.deleteClientConfirm),
  });

  return {
    key: 'download-client',
    name: intl.formatMessage(messages.name),
    purpose: intl.formatMessage(messages.purpose),
    logo: <ArrowDownTrayIcon className="settings-logo text-gray-300" />,
    state: stateOf(data, error),
    onRetry: () => void mutate(),
    servers: (data ?? []).map((client) => {
      const Logo = LOGOS[client.type];
      const product = intl.formatMessage(messages[client.type]);
      return {
        key: `download-client-${client.id}`,
        healthId: `downloadClient:${client.id}`,
        name: client.name,
        logo: <Logo className="service-logo settings-logo" />,
        details: [
          addressOf(client),
          client.name === product ? undefined : product,
        ],
        url: addressOf(client),
        onEdit: () => edit(client),
        onDelete: () => askRemove(client),
      };
    }),
    onAdd: () => edit(null),
    dialogs,
  };
};

export default useDownloadClientsService;
