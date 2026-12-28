import type { JobStatus } from '@app/components/Backfill/types';
import Button from '@app/components/Common/Button';
import Modal from '@app/components/Common/Modal';
import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import { Transition } from '@headlessui/react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import axios from 'axios';
import { Fragment, useState } from 'react';
import { useIntl } from 'react-intl';
import { useSWRConfig } from 'swr';

const messages = defineMessages('components.Backfill.CancelJob', {
  cancel: 'Cancel download',
  title: 'Cancel this download?',
  body: 'It and its files are removed from the download client. Episodes already imported stay.',
  bodyOther: 'It and its files are removed from the download client.',
  remove: 'Remove',
  another: 'Remove and find another',
  keep: 'Keep',
  cancelled: 'Download cancelled',
  looking: 'Download cancelled; looking for another',
  failed: 'Couldn’t cancel the download: {error}',
});

const CANCELLABLE: JobStatus[] = ['queued', 'downloading', 'paused'];

/** Cancels a Backfill download, asking first. Nothing once it is importing. */
const CancelJob = ({
  job,
  series = true,
  small = false,
}: {
  job: { id: number; status: JobStatus };
  /** It holds episodes, some of which may be in already. */
  series?: boolean;
  /** A line under a download in a list, instead of a button. */
  small?: boolean;
}) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { mutate } = useSWRConfig();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!CANCELLABLE.includes(job.status)) return null;

  const cancel = async (search: boolean) => {
    setBusy(true);
    try {
      await axios.post(`/api/v1/backfill/jobs/${job.id}/end`, { search });
      addToast(
        intl.formatMessage(search ? messages.looking : messages.cancelled),
        { appearance: 'success', autoDismiss: true }
      );
      setAsking(false);
      await mutate(
        (key) =>
          typeof key === 'string' &&
          /^\/api\/v1\/(backfill|movie|tv|music|media|request)/.test(key)
      );
    } catch (e) {
      addToast(
        intl.formatMessage(messages.failed, {
          error:
            (axios.isAxiosError(e) && e.response?.data?.message) ||
            (e as Error).message,
        }),
        { appearance: 'error', autoDismiss: true }
      );
    } finally {
      setBusy(false);
    }
  };

  // One box with the window it opens, so a row of buttons counts it once.
  const Around = small ? Fragment : 'div';

  return (
    <Around>
      {small ? (
        <button
          type="button"
          className="text-xs text-gray-400 underline-offset-2 hover:text-red-400 hover:underline"
          onClick={() => setAsking(true)}
        >
          {intl.formatMessage(messages.cancel)}
        </button>
      ) : (
        <Button
          buttonType="danger"
          className="w-full sm:w-auto"
          onClick={() => setAsking(true)}
        >
          <XMarkIcon />
          <span>{intl.formatMessage(messages.cancel)}</span>
        </Button>
      )}
      <Transition
        as="div"
        show={asking}
        enter="transition-opacity ease-in-out duration-300"
        enterFrom="opacity-0"
        enterTo="opacity-100"
        leave="transition-opacity ease-in-out duration-300"
        leaveFrom="opacity-100"
        leaveTo="opacity-0"
      >
        <Modal
          title={intl.formatMessage(messages.title)}
          onCancel={() => setAsking(false)}
          cancelText={intl.formatMessage(messages.keep)}
          onOk={() => void cancel(true)}
          okText={intl.formatMessage(messages.another)}
          okDisabled={busy}
          onSecondary={() => void cancel(false)}
          secondaryText={intl.formatMessage(messages.remove)}
          secondaryButtonType="danger"
          secondaryDisabled={busy}
        >
          {intl.formatMessage(series ? messages.body : messages.bodyOther)}
        </Modal>
      </Transition>
    </Around>
  );
};

export default CancelJob;
