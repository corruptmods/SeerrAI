import ConfirmButton from '@app/components/Common/ConfirmButton';
import { SettingsState } from '@app/components/Common/SettingsCards';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import {
  ComputerDesktopIcon,
  DevicePhoneMobileIcon,
  TrashIcon,
} from '@heroicons/react/24/solid';
import { useIntl } from 'react-intl';
import { UAParser } from 'ua-parser-js';

interface DeviceItemProps {
  deletePushSubscriptionFromBackend: (endpoint: string) => void;
  device: {
    endpoint: string;
    p256dh: string;
    auth: string;
    userAgent: string;
    createdAt: Date;
  };
  subEndpoint: string | null;
}

const messages = defineMessages(
  'components.UserProfile.UserSettings.UserNotificationSettings.UserNotificationsWebPush',
  {
    operatingsystem: 'Operating System',
    browser: 'Browser',
    engine: 'Engine',
    deletesubscription: 'Delete Subscription',
    unknown: 'Unknown',
    activesubscription: 'Active Subscription',
  }
);

const DeviceItem = ({
  deletePushSubscriptionFromBackend,
  device,
  subEndpoint,
}: DeviceItemProps) => {
  const intl = useIntl();
  const parsedUserAgent = UAParser(device.userAgent);
  const details = [
    {
      name: intl.formatMessage(messages.operatingsystem),
      value: parsedUserAgent.os.name,
    },
    {
      name: intl.formatMessage(messages.browser),
      value: parsedUserAgent.browser.name,
    },
    {
      name: intl.formatMessage(messages.engine),
      value: parsedUserAgent.engine.name,
    },
  ].filter(({ value }) => device.userAgent && value);

  return (
    <li className="settings-row flex-wrap sm:flex-nowrap">
      <span className="h-6 w-6 flex-none text-gray-400" aria-hidden="true">
        {parsedUserAgent.device.type === 'mobile' ? (
          <DevicePhoneMobileIcon />
        ) : (
          <ComputerDesktopIcon />
        )}
      </span>
      <div className="settings-row-text">
        <span className="settings-row-title">
          {device.userAgent && parsedUserAgent.device.model
            ? parsedUserAgent.device.model
            : intl.formatMessage(messages.unknown)}
        </span>
        <span className="settings-row-description">
          {details.map(({ name, value }) => (
            <span key={name} title={name}>
              {value}
              {' · '}
            </span>
          ))}
          {device.createdAt
            ? intl.formatDate(device.createdAt, {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
              })
            : 'N/A'}
        </span>
      </div>
      <div className="settings-row-end ml-auto">
        {subEndpoint === device.endpoint ? (
          <SettingsState tone="good">
            {intl.formatMessage(messages.activesubscription)}
          </SettingsState>
        ) : (
          <ConfirmButton
            onClick={() => deletePushSubscriptionFromBackend(device.endpoint)}
            confirmText={intl.formatMessage(globalMessages.areyousure)}
          >
            <TrashIcon />
            <span>{intl.formatMessage(messages.deletesubscription)}</span>
          </ConfirmButton>
        )}
      </div>
    </li>
  );
};

export default DeviceItem;
