import LidarrLogo from '@app/assets/services/lidarr.svg';
import Alert from '@app/components/Common/Alert';
import type { ServiceKind } from '@app/components/Settings/ServiceKind';
import {
  addressOf,
  stateOf,
  useServerTag,
  useServiceDialogs,
} from '@app/components/Settings/ServiceKind';
import useLazyModule from '@app/hooks/useLazyModule';
import useSettings from '@app/hooks/useSettings';
import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import type { LidarrSettings } from '@server/lib/settings';
import axios from 'axios';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR, { useSWRConfig } from 'swr';

const messages = defineMessages('components.Settings.SettingsLidarr', {
  purpose: 'Music requests',
  noDefault: 'Choose a default Lidarr server. Music appears once you do.',
  deleteServer: 'Delete Lidarr Server',
  deleteServerConfirm: 'Are you sure you want to delete this server?',
  deleteFailed: 'Could not delete the server.',
  couldNotOpen:
    'The Lidarr dialog could not be opened. Check your connection and try again.',
});

// The dialog is only needed by an admin adding or changing a server.
const loadLidarrModal = () =>
  import('@app/components/Settings/LidarrModal').then((m) => m.default);

/** Lidarr servers. None while an admin has music off for everyone. */
const useLidarrService = (): ServiceKind | null => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const tagOf = useServerTag();
  const { currentSettings } = useSettings();
  const { mutate: mutateGlobal } = useSWRConfig();
  const musicOff = currentSettings.disabledFeatures.includes('music');
  const { data, error, mutate } = useSWR<LidarrSettings[]>(
    musicOff ? null : '/api/v1/settings/lidarr'
  );
  const [wanted, setWanted] = useState(false);
  const LidarrModal = useLazyModule(loadLidarrModal, wanted, () => {
    addToast(intl.formatMessage(messages.couldNotOpen), {
      appearance: 'error',
      autoDismiss: true,
    });
    setWanted(false);
  });

  // Whether music is ready depends on there being a default Lidarr.
  const refresh = () => {
    void mutate();
    void mutateGlobal('/api/v1/settings/public');
  };

  const { edit, askRemove, dialogs } = useServiceDialogs<LidarrSettings>({
    editor: (lidarr, close) =>
      wanted &&
      LidarrModal && (
        <LidarrModal
          lidarr={lidarr}
          onClose={close}
          onSave={() => {
            refresh();
            close();
          }}
        />
      ),
    remove: async (lidarr) => {
      try {
        await axios.delete(`/api/v1/settings/lidarr/${lidarr.id}`);
        refresh();
      } catch {
        addToast(intl.formatMessage(messages.deleteFailed), {
          appearance: 'error',
          autoDismiss: true,
        });
      }
    },
    removeTitle: intl.formatMessage(messages.deleteServer),
    removeText: intl.formatMessage(messages.deleteServerConfirm),
  });
  const open = (lidarr: LidarrSettings | null) => {
    setWanted(true);
    edit(lidarr);
  };

  if (musicOff) {
    return null;
  }

  const logo = <LidarrLogo className="service-logo settings-logo" />;
  return {
    key: 'lidarr',
    name: 'Lidarr',
    purpose: intl.formatMessage(messages.purpose),
    logo,
    state: stateOf(data, error),
    onRetry: () => void mutate(),
    servers: (data ?? []).map((lidarr) => ({
      key: `lidarr-${lidarr.id}`,
      healthId: `lidarr:${lidarr.id}`,
      name: lidarr.name,
      logo,
      tag: tagOf(lidarr),
      details: [addressOf(lidarr), lidarr.activeProfileName],
      url: lidarr.externalUrl || addressOf(lidarr),
      onEdit: () => open(lidarr),
      onDelete: () => askRemove(lidarr),
    })),
    onAdd: () => open(null),
    note: !!data?.length && !data.some((lidarr) => lidarr.isDefault) && (
      <Alert title={intl.formatMessage(messages.noDefault)} />
    ),
    dialogs,
  };
};

export default useLidarrService;
