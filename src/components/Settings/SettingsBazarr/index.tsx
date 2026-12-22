import BazarrLogo from '@app/assets/services/bazarr.svg';
import type { ShownBazarr } from '@app/components/Settings/BazarrModal';
import BazarrModal from '@app/components/Settings/BazarrModal';
import type { ServiceKind } from '@app/components/Settings/ServiceKind';
import {
  addressOf,
  stateOf,
  useServiceDialogs,
} from '@app/components/Settings/ServiceKind';
import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import axios from 'axios';
import { useIntl } from 'react-intl';
import useSWR, { mutate as globalMutate } from 'swr';

const messages = defineMessages('components.Settings.SettingsBazarr', {
  purpose: 'Subtitles on title pages: search, replace or transcribe them',
  deleteBazarr: 'Disconnect Bazarr',
  deleteBazarrConfirm:
    'Disconnect Bazarr? Title pages stop showing subtitles until it is added again.',
  deleteFailed: 'Could not disconnect Bazarr.',
});

/** Bazarr, at most one. */
const useBazarrService = (): ServiceKind => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { data, error, mutate } = useSWR<ShownBazarr>(
    '/api/v1/settings/bazarr'
  );
  const configured = !!data?.hostname && !!data.hasApiKey;
  // Title pages read whether Bazarr is set up from the public settings.
  const refresh = () => {
    void mutate();
    void globalMutate('/api/v1/settings/public');
  };

  const { edit, askRemove, dialogs } = useServiceDialogs<ShownBazarr>({
    editor: (_item, close) => (
      <BazarrModal
        bazarr={configured ? (data ?? null) : null}
        onClose={close}
        onSave={() => {
          refresh();
          close();
        }}
      />
    ),
    remove: async () => {
      try {
        await axios.delete('/api/v1/settings/bazarr');
        refresh();
      } catch {
        addToast(intl.formatMessage(messages.deleteFailed), {
          appearance: 'error',
          autoDismiss: true,
        });
      }
    },
    removeTitle: intl.formatMessage(messages.deleteBazarr),
    removeText: intl.formatMessage(messages.deleteBazarrConfirm),
  });

  const logo = <BazarrLogo className="service-logo settings-logo" />;
  return {
    key: 'bazarr',
    name: 'Bazarr',
    purpose: intl.formatMessage(messages.purpose),
    logo,
    state: stateOf(data, error),
    onRetry: () => void mutate(),
    servers:
      data && configured
        ? [
            {
              key: 'bazarr',
              healthId: 'bazarr',
              name: 'Bazarr',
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

export default useBazarrService;
