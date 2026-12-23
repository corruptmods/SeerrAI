import TautulliLogo from '@app/assets/services/tautulli.svg';
import type { ServiceKind } from '@app/components/Settings/ServiceKind';
import {
  addressOf,
  stateOf,
  useServiceDialogs,
} from '@app/components/Settings/ServiceKind';
import type { ShownTautulli } from '@app/components/Settings/TautulliModal';
import TautulliModal from '@app/components/Settings/TautulliModal';
import useSettings from '@app/hooks/useSettings';
import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import axios from 'axios';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Settings.SettingsTautulli', {
  purpose: 'What people watch on Plex, for suggestions and Who Watched',
  deleteTautulli: 'Disconnect Tautulli',
  deleteTautulliConfirm:
    'Disconnect Tautulli? Watch history is no longer read until it is added again.',
  deleteFailed: 'Could not disconnect Tautulli.',
});

/** Tautulli, at most one. Reads Plex's watch history: offered only with Plex connected. */
const useTautulliService = (): ServiceKind | null => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { currentSettings } = useSettings();
  const plexConnected = currentSettings.mediaServers.some(
    (server) => server.kind === 'plex'
  );
  const { data, error, mutate } = useSWR<ShownTautulli>(
    plexConnected ? '/api/v1/settings/tautulli' : null
  );
  const configured = !!data?.hostname && !!data.hasApiKey;
  const address = addressOf({ ...data, port: data?.port ?? 8181 });
  const refresh = () => void mutate();

  const { edit, askRemove, dialogs } = useServiceDialogs<ShownTautulli>({
    editor: (_item, close) => (
      <TautulliModal
        tautulli={configured ? (data ?? null) : null}
        onClose={close}
        onSave={() => {
          refresh();
          close();
        }}
      />
    ),
    remove: async () => {
      try {
        await axios.delete('/api/v1/settings/tautulli');
        refresh();
      } catch {
        addToast(intl.formatMessage(messages.deleteFailed), {
          appearance: 'error',
          autoDismiss: true,
        });
      }
    },
    removeTitle: intl.formatMessage(messages.deleteTautulli),
    removeText: intl.formatMessage(messages.deleteTautulliConfirm),
  });

  if (!plexConnected) {
    return null;
  }

  const logo = <TautulliLogo className="service-logo settings-logo" />;
  return {
    key: 'tautulli',
    name: 'Tautulli',
    purpose: intl.formatMessage(messages.purpose),
    logo,
    state: stateOf(data, error),
    onRetry: () => void mutate(),
    servers:
      data && configured
        ? [
            {
              key: 'tautulli',
              healthId: 'tautulli',
              name: 'Tautulli',
              logo,
              details: [address],
              url: data.externalUrl || address,
              onEdit: () => edit(data),
              onDelete: () => askRemove(data),
            },
          ]
        : [],
    onAdd: configured ? undefined : () => edit(null),
    dialogs,
  };
};

export default useTautulliService;
