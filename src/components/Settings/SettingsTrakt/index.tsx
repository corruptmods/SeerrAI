import TraktLogo from '@app/assets/services/trakt.svg';
import type { ServiceKind } from '@app/components/Settings/ServiceKind';
import {
  stateOf,
  useServiceDialogs,
} from '@app/components/Settings/ServiceKind';
import TraktModal from '@app/components/Settings/TraktModal';
import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import axios from 'axios';
import { useIntl } from 'react-intl';
import useSWR, { mutate as globalMutate } from 'swr';

const messages = defineMessages('components.Settings.SettingsTrakt', {
  purpose: 'Trakt lists, watchlists and watch history',
  listsAndWatchlists: 'List imports and watchlists',
  listsWatchlistsAndHistory: 'List imports, watchlists and watch history',
  removed: 'Trakt removed.',
  removeTitle: 'Remove Trakt',
  removeConfirm:
    'Remove Trakt? Trakt imports and watchlist requests stop until a Client ID is saved again.',
  removeFailed: 'Could not remove Trakt.',
});

interface TraktState {
  hasClientId: boolean;
  watchHistory?: boolean;
}

/** Trakt: set up once a Client ID is saved. */
const useTraktService = (): ServiceKind => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { data, error, mutate } = useSWR<TraktState>('/api/v1/settings/trakt');
  const configured = !!data?.hasClientId;
  const refresh = async () => {
    await mutate();
    // The Import box and profile settings read whether Trakt is ready.
    await globalMutate('/api/v1/settings/public');
  };

  const { edit, askRemove, dialogs } = useServiceDialogs<TraktState>({
    editor: (_item, close) => (
      <TraktModal
        saved={configured}
        watchHistory={!!data?.watchHistory}
        onClose={close}
        onSave={() => {
          void refresh();
          close();
        }}
      />
    ),
    remove: async () => {
      try {
        await axios.delete('/api/v1/settings/trakt');
        await refresh();
        addToast(intl.formatMessage(messages.removed), {
          appearance: 'info',
          autoDismiss: true,
        });
      } catch {
        addToast(intl.formatMessage(messages.removeFailed), {
          appearance: 'error',
          autoDismiss: true,
        });
      }
    },
    removeTitle: intl.formatMessage(messages.removeTitle),
    removeText: intl.formatMessage(messages.removeConfirm),
  });

  const logo = <TraktLogo className="service-logo settings-logo" />;
  return {
    key: 'trakt',
    name: 'Trakt',
    purpose: intl.formatMessage(messages.purpose),
    logo,
    state: stateOf(data, error),
    onRetry: () => void mutate(),
    servers:
      data && configured
        ? [
            {
              key: 'trakt',
              name: 'Trakt',
              logo,
              details: [
                'trakt.tv',
                intl.formatMessage(
                  data.watchHistory
                    ? messages.listsWatchlistsAndHistory
                    : messages.listsAndWatchlists
                ),
              ],
              url: 'https://trakt.tv',
              onEdit: () => edit(data),
              onDelete: () => askRemove(data),
            },
          ]
        : [],
    onAdd: configured ? undefined : () => edit(null),
    dialogs,
  };
};

export default useTraktService;
