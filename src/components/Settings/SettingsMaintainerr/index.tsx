import MaintainerrLogo from '@app/assets/services/maintainerr.svg';
import MaintainerrModal from '@app/components/Settings/MaintainerrModal';
import type { ServiceKind } from '@app/components/Settings/ServiceKind';
import {
  addressOf,
  stateOf,
  useServiceDialogs,
} from '@app/components/Settings/ServiceKind';
import { DELETING_KEY, DELETING_ROW_KEY } from '@app/hooks/useDeletingSoon';
import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import type { MaintainerrSettings } from '@server/lib/settings';
import axios from 'axios';
import { useIntl } from 'react-intl';
import useSWR, { useSWRConfig } from 'swr';

const messages = defineMessages('components.Settings.SettingsMaintainerr', {
  purpose: 'Warns before titles are deleted, and lets people keep them',
  badges: 'Badges',
  homeRow: 'Home row',
  keep: 'Keep',
  deleteServer: 'Delete Maintainerr Server',
  deleteServerConfirm: 'Are you sure you want to delete this server?',
  deleteFailed: 'Could not delete the server.',
});

/** Maintainerr servers, with what each shows people. */
const useMaintainerrService = (): ServiceKind => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { mutate: mutateGlobal } = useSWRConfig();
  const { data, error, mutate } = useSWR<MaintainerrSettings[]>(
    '/api/v1/settings/maintainerr'
  );

  // Badges, the home row and Keep all read the schedule; refresh it too.
  const refresh = () => {
    void mutate();
    void mutateGlobal(DELETING_KEY);
    void mutateGlobal(DELETING_ROW_KEY);
  };

  const { edit, askRemove, dialogs } = useServiceDialogs<MaintainerrSettings>({
    editor: (maintainerr, close) => (
      <MaintainerrModal
        maintainerr={maintainerr}
        onClose={close}
        onSave={() => {
          refresh();
          close();
        }}
      />
    ),
    remove: async (server) => {
      try {
        await axios.delete(`/api/v1/settings/maintainerr/${server.id}`);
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

  const featureList = (server: MaintainerrSettings) =>
    [
      server.showBadges && intl.formatMessage(messages.badges),
      server.showDeletingSoon && intl.formatMessage(messages.homeRow),
      server.allowKeep && intl.formatMessage(messages.keep),
    ]
      .filter(Boolean)
      .join(', ');

  const logo = <MaintainerrLogo className="service-logo settings-logo" />;
  return {
    key: 'maintainerr',
    name: 'Maintainerr',
    purpose: intl.formatMessage(messages.purpose),
    logo,
    state: stateOf(data, error),
    onRetry: () => void mutate(),
    servers: (data ?? []).map((server) => ({
      key: `maintainerr-${server.id}`,
      healthId: `maintainerr:${server.id}`,
      name: server.name,
      logo,
      details: [addressOf(server), featureList(server)],
      url: addressOf(server),
      onEdit: () => edit(server),
      onDelete: () => askRemove(server),
    })),
    onAdd: () => edit(null),
    dialogs,
  };
};

export default useMaintainerrService;
