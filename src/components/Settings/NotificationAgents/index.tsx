import Alert from '@app/components/Common/Alert';
import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import PageTitle from '@app/components/Common/PageTitle';
import {
  SettingsGroup,
  SettingsLinkRow,
  SettingsRow,
  SettingsState,
  SettingsTile,
  SettingsTiles,
} from '@app/components/Common/SettingsCards';
import { NOTIFICATION_AGENTS } from '@app/components/Settings/NotificationAgents/agents';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { ArrowPathIcon } from '@heroicons/react/24/solid';
import Link from 'next/link';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Settings.NotificationAgents', {
  notifications: 'Notifications',
  description: 'How Seerr AI tells people about requests and problems.',
  on: 'On',
  noneOn: 'Nothing yet',
  noneOnTip: 'Nobody is told when a request is ready until one of these is on.',
  kinds:
    '{count, plural, =0 {No kinds of message chosen} one {# kind of message} other {# kinds of messages}}',
  availableToAdd: 'Available to add',
  add: 'Add',
  addNamed: 'Add {name}',
  loadFailed: 'The notification settings could not be loaded.',
});

interface AgentState {
  id: string;
  enabled: boolean;
  types: number;
  host?: string;
}

/** Settings → Notifications: what is on, and what could be. */
const NotificationAgents = () => {
  const intl = useIntl();
  const { data, error, mutate } = useSWR<AgentState[]>(
    '/api/v1/settings/notifications'
  );
  const agents = NOTIFICATION_AGENTS.map((agent) => ({
    ...agent,
    name:
      typeof agent.name === 'string'
        ? agent.name
        : intl.formatMessage(agent.name),
    icon: <agent.Logo className="settings-logo p-0.5 text-gray-200" />,
    state: data?.find((state) => state.id === agent.id),
  }));
  const on = agents.filter((agent) => agent.state?.enabled);
  const off = agents.filter((agent) => !agent.state?.enabled);

  const detail = ({ id, state, purpose }: (typeof agents)[number]) =>
    id === 'email' && state?.host
      ? state.host
      : id === 'email' || id === 'webpush' || id === 'discordBot'
        ? intl.formatMessage(purpose)
        : intl.formatMessage(messages.kinds, { count: state?.types ?? 0 });

  return (
    <>
      <PageTitle
        title={[
          intl.formatMessage(messages.notifications),
          intl.formatMessage(globalMessages.settings),
        ]}
      />
      <div className="mb-6">
        <h3 className="heading">
          {intl.formatMessage(messages.notifications)}
        </h3>
        <p className="description">
          {intl.formatMessage(messages.description)}
        </p>
      </div>
      {!data ? (
        error ? (
          <Alert type="error" title={intl.formatMessage(messages.loadFailed)}>
            <Button buttonSize="sm" onClick={() => void mutate()}>
              <ArrowPathIcon />
              <span>{intl.formatMessage(globalMessages.retry)}</span>
            </Button>
          </Alert>
        ) : (
          <LoadingSpinner />
        )
      ) : (
        <>
          <SettingsGroup title={intl.formatMessage(messages.on)}>
            {!on.length && (
              <SettingsRow
                title={intl.formatMessage(messages.noneOn)}
                description={intl.formatMessage(messages.noneOnTip)}
              />
            )}
            {on.map((agent) => (
              <SettingsLinkRow
                key={agent.id}
                href={agent.route}
                icon={agent.icon}
                title={agent.name}
                description={detail(agent)}
              >
                <SettingsState tone="good">
                  {intl.formatMessage(messages.on)}
                </SettingsState>
              </SettingsLinkRow>
            ))}
          </SettingsGroup>
          {off.length > 0 && (
            <SettingsTiles title={intl.formatMessage(messages.availableToAdd)}>
              {off.map((agent) => (
                <SettingsTile
                  key={agent.id}
                  icon={agent.icon}
                  title={agent.name}
                  description={intl.formatMessage(agent.purpose)}
                >
                  <Link href={agent.route} legacyBehavior passHref>
                    <Button
                      as="a"
                      buttonSize="sm"
                      buttonType="ghost"
                      aria-label={intl.formatMessage(messages.addNamed, {
                        name: agent.name,
                      })}
                    >
                      {intl.formatMessage(messages.add)}
                    </Button>
                  </Link>
                </SettingsTile>
              ))}
            </SettingsTiles>
          )}
        </>
      )}
    </>
  );
};

export default NotificationAgents;
