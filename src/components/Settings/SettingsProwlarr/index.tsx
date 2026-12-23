import ProwlarrLogo from '@app/assets/services/prowlarr.svg';
import type { ShownProwlarr } from '@app/components/Settings/ProwlarrModal';
import ProwlarrModal from '@app/components/Settings/ProwlarrModal';
import type { ServiceKind } from '@app/components/Settings/ServiceKind';
import {
  addressOf,
  stateOf,
  useServiceDialogs,
} from '@app/components/Settings/ServiceKind';
import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import axios, { isAxiosError } from 'axios';
import { useIntl } from 'react-intl';
import useSWR, { mutate as globalMutate } from 'swr';

const messages = defineMessages('components.Settings.SettingsProwlarr', {
  purpose: 'Searches every indexer for Backfill and single songs',
  deleteProwlarr: 'Disconnect Prowlarr',
  deleteProwlarrConfirm:
    'Disconnect Prowlarr? Backfill (when set to use it) and songs taken from albums can’t search until you add it again.',
  deleteFailed: 'Could not disconnect Prowlarr: {reason}',
  noAnswer: 'it did not answer.',
});

/** Prowlarr, at most one. Its connection is kept with Backfill's settings, which
 * use it. */
const useProwlarrService = (): ServiceKind => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { data, error, mutate } = useSWR<ShownProwlarr>(
    '/api/v1/settings/backfill/prowlarr'
  );
  const configured = !!data?.hostname && !!data.hasApiKey;
  // Backfill's own settings show whether Prowlarr is set up.
  const refresh = () => {
    void mutate();
    void globalMutate('/api/v1/settings/backfill');
  };

  const { edit, askRemove, dialogs } = useServiceDialogs<ShownProwlarr>({
    editor: (_item, close) => (
      <ProwlarrModal
        prowlarr={configured ? (data ?? null) : null}
        onClose={close}
        onSave={() => {
          refresh();
          close();
        }}
      />
    ),
    remove: async () => {
      try {
        // A blank address removes Prowlarr; the server refuses while Backfill is
        // on and searching with it.
        await axios.put('/api/v1/settings/backfill/prowlarr', {
          hostname: '',
          port: data?.port ?? 9696,
          useSsl: false,
          urlBase: '',
          apiKey: '',
        });
        refresh();
      } catch (e) {
        addToast(
          intl.formatMessage(messages.deleteFailed, {
            reason:
              (isAxiosError(e) &&
                (e.response?.data as { message?: string })?.message) ||
              intl.formatMessage(messages.noAnswer),
          }),
          { appearance: 'error', autoDismiss: true }
        );
      }
    },
    removeTitle: intl.formatMessage(messages.deleteProwlarr),
    removeText: intl.formatMessage(messages.deleteProwlarrConfirm),
  });

  const logo = <ProwlarrLogo className="service-logo settings-logo" />;
  return {
    key: 'prowlarr',
    name: 'Prowlarr',
    purpose: intl.formatMessage(messages.purpose),
    logo,
    state: stateOf(data, error),
    onRetry: () => void mutate(),
    servers:
      data && configured
        ? [
            {
              key: 'prowlarr',
              healthId: 'prowlarr',
              name: 'Prowlarr',
              logo,
              details: [addressOf(data)],
              url: addressOf(data),
              onEdit: () => edit(data),
              onDelete: () => askRemove(data),
            },
          ]
        : [],
    onAdd: configured ? undefined : () => edit(null),
    dialogs,
  };
};

export default useProwlarrService;
