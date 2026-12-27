import Modal from '@app/components/Common/Modal';
import Fade from '@app/components/Settings/SettingsMediaServers/Fade';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import { useSWRConfig } from 'swr';

export const SERVICE_STATES_KEY = '/api/v1/settings/health/services';

const messages = defineMessages('components.Settings', {
  default: 'Default',
  default4k: 'Default 4K',
  is4k: '4K',
});

/*
 * What the Services page needs to know about one kind of service. Each kind
 * (Radarr, Prowlarr, the download clients, ...) has a hook returning this, and
 * the page lays them all out the same way.
 */

/** One that is set up. */
export interface ServiceServer {
  key: string;
  /** Its id in the health checks, to say whether it answers. */
  healthId?: string;
  name: string;
  logo: ReactNode;
  /** "Default", "4K" and so on. */
  tag?: string;
  /** Its address, then what else is worth saying, such as its profile. */
  details: (string | undefined)[];
  /** Where it opens. */
  url: string;
  onEdit: () => void;
  onDelete: () => void;
}

export interface ServiceKind {
  key: string;
  name: string;
  /** What it is for, in a few words. */
  purpose: string;
  logo: ReactNode;
  state: 'loading' | 'failed' | 'ready';
  onRetry: () => void;
  servers: ServiceServer[];
  /** Absent once it has all it can have. */
  onAdd?: () => void;
  /** Something to put right, such as no default server. */
  note?: ReactNode;
  dialogs: ReactNode;
}

export const stateOf = (data: unknown, error: unknown): ServiceKind['state'] =>
  data ? 'ready' : error ? 'failed' : 'loading';

export const addressOf = (server: {
  hostname?: string;
  port?: number;
  useSsl?: boolean;
}) => `${server.useSsl ? 'https' : 'http'}://${server.hostname}:${server.port}`;

/** What a server is used for: the default, for 4K, or both. */
export const useServerTag = () => {
  const intl = useIntl();
  return ({ isDefault, is4k }: { isDefault?: boolean; is4k?: boolean }) =>
    isDefault || is4k
      ? intl.formatMessage(
          isDefault
            ? is4k
              ? messages.default4k
              : messages.default
            : messages.is4k
        )
      : undefined;
};

interface ServiceDialogsOptions<T> {
  /** The dialog to add one (null) or change one. */
  editor: (item: T | null, close: () => void) => ReactNode;
  /** Removes it, telling the person if that fails. */
  remove: (item: T) => Promise<void>;
  removeTitle: string;
  removeText: string;
}

/** The add, change and delete dialogs of one kind of service. */
export const useServiceDialogs = <T,>({
  editor,
  remove,
  removeTitle,
  removeText,
}: ServiceDialogsOptions<T>) => {
  const intl = useIntl();
  const { mutate } = useSWRConfig();
  // Undefined while closed; null to add one.
  const [editing, setEditing] = useState<T | null>();
  const [removing, setRemoving] = useState<T>();
  const [busy, setBusy] = useState(false);

  const closeEditor = () => {
    setEditing(undefined);
    // Whether it answers may have changed with it: its key, for one.
    void mutate((key) => Array.isArray(key) && key[0] === SERVICE_STATES_KEY);
  };

  const confirmRemove = async () => {
    if (removing === undefined) return;
    setBusy(true);
    try {
      await remove(removing);
    } finally {
      setBusy(false);
      setRemoving(undefined);
    }
  };

  return {
    isEditing: editing !== undefined,
    edit: (item: T | null) => setEditing(item),
    askRemove: (item: T) => setRemoving(item),
    dialogs: (
      <>
        {editing !== undefined && editor(editing, closeEditor)}
        <Fade show={removing !== undefined}>
          <Modal
            okText={intl.formatMessage(globalMessages.delete)}
            okButtonType="danger"
            okDisabled={busy}
            onOk={() => void confirmRemove()}
            onCancel={() => setRemoving(undefined)}
            title={removeTitle}
          >
            {removeText}
          </Modal>
        </Fade>
      </>
    ),
  };
};
