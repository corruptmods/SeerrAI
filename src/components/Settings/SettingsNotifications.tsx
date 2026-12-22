import PageTitle from '@app/components/Common/PageTitle';
import { NOTIFICATION_AGENTS } from '@app/components/Settings/NotificationAgents/agents';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { useRouter } from 'next/router';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Settings', {
  notifications: 'Notifications',
});

/** One notification agent's page, opened from the list of them. */
const SettingsNotifications = ({ children }: { children: React.ReactNode }) => {
  const intl = useIntl();
  const { pathname } = useRouter();
  const agent = NOTIFICATION_AGENTS.find(({ route }) => route === pathname);
  const name =
    typeof agent?.name === 'string'
      ? agent.name
      : intl.formatMessage(agent?.name ?? messages.notifications);

  return (
    <>
      <PageTitle title={[name, intl.formatMessage(globalMessages.settings)]} />
      <div className="mb-6">
        <h3 className="heading">{name}</h3>
        {agent && (
          <p className="description">{intl.formatMessage(agent.purpose)}</p>
        )}
      </div>
      <div className="section">{children}</div>
    </>
  );
};

export default SettingsNotifications;
