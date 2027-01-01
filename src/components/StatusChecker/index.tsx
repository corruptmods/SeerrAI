import Modal from '@app/components/Common/Modal';
import ModalTransition from '@app/components/Common/ModalTransition';
import { useNotice } from '@app/context/NoticeQueue';
import useAppStatus from '@app/hooks/useAppStatus';
import useSettings from '@app/hooks/useSettings';
import defineMessages from '@app/utils/defineMessages';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.StatusChecker', {
  appUpdated: '{applicationTitle} Updated',
  appUpdatedDescription: 'Reload to use the new version.',
  reloadApp: 'Reload {applicationTitle}',
});

const StatusChecker = () => {
  const intl = useIntl();
  const settings = useSettings();
  const { data, error } = useAppStatus();
  const wanted = !!data && data.commitTag !== process.env.commitTag;
  // Loading counts as hidden: updates are rare and jump the queue anyway.
  const myTurn = useNotice('appUpdated', wanted ? 'show' : 'hide');

  if (!data && !error) {
    return null;
  }

  if (!data) {
    return null;
  }

  return (
    <ModalTransition show={wanted && myTurn}>
      <Modal
        title={intl.formatMessage(messages.appUpdated, {
          applicationTitle: settings.currentSettings.applicationTitle,
        })}
        onOk={() => location.reload()}
        okText={intl.formatMessage(messages.reloadApp, {
          applicationTitle: settings.currentSettings.applicationTitle,
        })}
        backgroundClickable={false}
      >
        {intl.formatMessage(messages.appUpdatedDescription)}
      </Modal>
    </ModalTransition>
  );
};

export default StatusChecker;
