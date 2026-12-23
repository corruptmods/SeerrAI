import SlskdLogo from '@app/assets/services/slskd.svg';
import type { ServiceKind } from '@app/components/Settings/ServiceKind';
import {
  stateOf,
  useServiceDialogs,
} from '@app/components/Settings/ServiceKind';
import type { ShownSoulseek } from '@app/components/Settings/SoulseekModal';
import SoulseekModal from '@app/components/Settings/SoulseekModal';
import useSettings from '@app/hooks/useSettings';
import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import axios from 'axios';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Settings.SettingsSoulseek', {
  purpose: 'Songs the indexers don’t have, through slskd',
  deleteSoulseek: 'Disconnect Soulseek',
  deleteSoulseekConfirm:
    'Disconnect Soulseek? Songs are no longer looked for there until it is added again.',
  deleteFailed: 'Could not disconnect Soulseek.',
});

/** Soulseek through slskd, for songs taken from albums: offered once music is. */
const useSoulseekService = (): ServiceKind | null => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const musicReady = !!useSettings().currentSettings.musicReady;
  const { data, error, mutate } = useSWR<ShownSoulseek>(
    musicReady ? '/api/v1/settings/music/soulseek' : null
  );
  const configured = !!data?.url && !!data.hasApiKey;
  const refresh = () => void mutate();

  const { edit, askRemove, dialogs } = useServiceDialogs<ShownSoulseek>({
    editor: (_item, close) => (
      <SoulseekModal
        soulseek={configured ? (data ?? null) : null}
        onClose={close}
        onSave={() => {
          refresh();
          close();
        }}
      />
    ),
    remove: async () => {
      try {
        // A blank address removes Soulseek.
        await axios.put('/api/v1/settings/music/soulseek', { url: '' });
        refresh();
      } catch {
        addToast(intl.formatMessage(messages.deleteFailed), {
          appearance: 'error',
          autoDismiss: true,
        });
      }
    },
    removeTitle: intl.formatMessage(messages.deleteSoulseek),
    removeText: intl.formatMessage(messages.deleteSoulseekConfirm),
  });

  if (!musicReady) {
    return null;
  }

  const logo = <SlskdLogo className="service-logo settings-logo" />;
  return {
    key: 'slskd',
    name: 'Soulseek',
    purpose: intl.formatMessage(messages.purpose),
    logo,
    state: stateOf(data, error),
    onRetry: () => void mutate(),
    servers:
      data && configured
        ? [
            {
              key: 'slskd',
              name: 'Soulseek',
              logo,
              details: [data.url, data.downloadsPath],
              url: data.url,
              onEdit: () => edit(data),
              onDelete: () => askRemove(data),
            },
          ]
        : [],
    onAdd: configured ? undefined : () => edit(null),
    dialogs,
  };
};

export default useSoulseekService;
