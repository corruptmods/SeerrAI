import Button from '@app/components/Common/Button';
import type { PushDeviceState } from '@app/hooks/usePushDeviceState';
import defineMessages from '@app/utils/defineMessages';
import {
  ArrowUpOnSquareIcon,
  BellAlertIcon,
  BellSlashIcon,
  PlusSmallIcon,
} from '@heroicons/react/24/outline';
import { useIntl } from 'react-intl';

export const pushOptInMessages = defineMessages('components.PushOptIn', {
  prompttitle: 'Get notified when it is ready',
  promptdescription: 'This device isn’t set up for notifications yet.',
  promptaction: 'Enable notifications',
  deniedtitle: 'Notifications are blocked',
  denieddescription:
    'Allow notifications for this site in your browser settings, then reload.',
  blockedtitle: 'This browser will not allow notifications',
  blockeddescription:
    'This browser blocks push notifications. Check its privacy settings, or try another browser.',
  installtitle: 'Add Seerr AI to your home screen',
  installdescription:
    'iPhone and iPad only allow notifications from installed apps.',
  installstepshare: 'Tap the share button in Safari',
  installstepadd: 'Tap add to home screen',
  installstepopen: 'Open Seerr AI from the new icon',
  webviewtitle: 'Open Seerr AI in your browser',
  webviewdescription:
    'Notifications don’t work in this app. Open this page in Safari or Chrome.',
  unsupportedtitle: 'Notifications are not available here',
  unsupporteddescription:
    'This browser can’t do push notifications. Email or Discord still work.',
});

interface PushOptInContentProps {
  state: PushDeviceState;
  isSubscribing?: boolean;
  onEnable?: () => void;
}

const PushOptInContent = ({
  state,
  isSubscribing = false,
  onEnable,
}: PushOptInContentProps) => {
  const intl = useIntl();

  if (
    state === 'loading' ||
    state === 'registered' ||
    state === 'disabled' ||
    state === 'unsupported'
  ) {
    return null;
  }

  if (state === 'needs-install') {
    return (
      <div className="space-x-3 flex items-start">
        <ArrowUpOnSquareIcon className="h-6 w-6 shrink-0 text-gray-300" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-strong">
            {intl.formatMessage(pushOptInMessages.installtitle)}
          </p>
          <p className="mt-1 text-sm text-gray-400">
            {intl.formatMessage(pushOptInMessages.installdescription)}
          </p>
          <ol className="space-y-2 mt-3 text-sm text-gray-300">
            <li className="space-x-2 flex items-center">
              <ArrowUpOnSquareIcon className="h-4 w-4 shrink-0" />
              <span>
                {intl.formatMessage(pushOptInMessages.installstepshare)}
              </span>
            </li>
            <li className="space-x-2 flex items-center">
              <PlusSmallIcon className="h-4 w-4 shrink-0" />
              <span>
                {intl.formatMessage(pushOptInMessages.installstepadd)}
              </span>
            </li>
            <li className="space-x-2 flex items-center">
              <BellAlertIcon className="h-4 w-4 shrink-0" />
              <span>
                {intl.formatMessage(pushOptInMessages.installstepopen)}
              </span>
            </li>
          </ol>
        </div>
      </div>
    );
  }

  if (state === 'denied' || state === 'blocked-by-browser') {
    const title =
      state === 'denied'
        ? pushOptInMessages.deniedtitle
        : pushOptInMessages.blockedtitle;
    const description =
      state === 'denied'
        ? pushOptInMessages.denieddescription
        : pushOptInMessages.blockeddescription;

    return (
      <div className="space-x-3 flex items-start">
        <BellSlashIcon className="h-6 w-6 shrink-0 text-yellow-400 light:text-warning-text" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-strong">{intl.formatMessage(title)}</p>
          <p className="mt-1 text-sm text-gray-400">
            {intl.formatMessage(description)}
          </p>
        </div>
      </div>
    );
  }

  if (state === 'webview') {
    return (
      <div className="space-x-3 flex items-start">
        <BellSlashIcon className="h-6 w-6 shrink-0 text-gray-300" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-strong">
            {intl.formatMessage(pushOptInMessages.webviewtitle)}
          </p>
          <p className="mt-1 text-sm text-gray-400">
            {intl.formatMessage(pushOptInMessages.webviewdescription)}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-x-3 flex items-start">
      <BellAlertIcon className="h-6 w-6 shrink-0 text-indigo-400 light:text-accent-text" />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-strong">
          {intl.formatMessage(pushOptInMessages.prompttitle)}
        </p>
        <p className="mt-1 text-sm text-gray-400">
          {intl.formatMessage(pushOptInMessages.promptdescription)}
        </p>
        <Button
          buttonType="primary"
          className="mt-3"
          disabled={isSubscribing}
          onClick={onEnable}
        >
          <BellAlertIcon />
          <span>{intl.formatMessage(pushOptInMessages.promptaction)}</span>
        </Button>
      </div>
    </div>
  );
};

export default PushOptInContent;
