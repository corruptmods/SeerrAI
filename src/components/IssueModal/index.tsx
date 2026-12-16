import useLazyModule from '@app/hooks/useLazyModule';
import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import { Transition } from '@headlessui/react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.IssueModal', {
  couldNotOpen:
    'The issue form could not be opened. Check your connection and try again.',
});

/*
 * The form (and its validation libraries) loads on first open, not with the
 * title page: few visits report an issue. A failed load closes with a toast;
 * the next tap retries.
 */
const loadForm = () => import('@app/components/IssueModal/CreateIssueModal');

interface IssueModalProps {
  show?: boolean;
  onCancel: () => void;
  mediaType: 'movie' | 'tv';
  tmdbId: number;
  issueId?: never;
}

const IssueModal = ({ show, mediaType, onCancel, tmdbId }: IssueModalProps) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const form = useLazyModule(loadForm, !!show, () => {
    addToast(intl.formatMessage(messages.couldNotOpen), {
      appearance: 'error',
      autoDismiss: true,
    });
    onCancel();
  });
  const CreateIssueModal = form?.default;

  return (
    <Transition
      as="div"
      enter="transition-opacity duration-300"
      enterFrom="opacity-0"
      enterTo="opacity-100"
      leave="transition-opacity duration-300"
      leaveFrom="opacity-100"
      leaveTo="opacity-0"
      show={show}
    >
      {CreateIssueModal && (
        <CreateIssueModal
          mediaType={mediaType}
          onCancel={onCancel}
          tmdbId={tmdbId}
        />
      )}
    </Transition>
  );
};

export default IssueModal;
