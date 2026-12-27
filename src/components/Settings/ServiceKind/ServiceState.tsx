import { SettingsState } from '@app/components/Common/SettingsCards';
import { SERVICE_STATES_KEY } from '@app/components/Settings/ServiceKind';
import defineMessages from '@app/utils/defineMessages';
import axios from 'axios';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Settings.ServiceState', {
  connected: 'Connected',
  reports: 'Reports a problem',
  unreachable: 'Not answering',
  checking: 'Checking…',
});

interface ServiceHealth {
  id: string;
  status: 'ok' | 'warning' | 'error';
  reachable: boolean;
}

/**
 * Whether each connected service answers, by its health check id. `asked` is
 * what they are now (ids and addresses): they are asked again when it changes,
 * and when a service's dialog closes.
 */
export const useServiceStates = (asked: string[]) => {
  const { data, error } = useSWR<ServiceHealth[]>(
    asked.length ? [SERVICE_STATES_KEY, asked.join('|')] : null,
    ([url]: [string, string]) =>
      axios.get<ServiceHealth[]>(url).then((res) => res.data),
    { keepPreviousData: true, revalidateOnFocus: false }
  );

  return (id: string | undefined) => {
    if (!id || error) return undefined;
    return data
      ? data.find((service) => service.id === id)
      : ('checking' as const);
  };
};

/** How one service is doing; nothing when it isn't checked. */
const ServiceState = ({
  state,
}: {
  state: ServiceHealth | 'checking' | undefined;
}) => {
  const intl = useIntl();
  if (!state) return null;
  const [tone, message] =
    state === 'checking'
      ? (['off', messages.checking] as const)
      : !state.reachable
        ? (['bad', messages.unreachable] as const)
        : state.status !== 'ok'
          ? (['warning', messages.reports] as const)
          : (['good', messages.connected] as const);
  return (
    <SettingsState tone={tone}>{intl.formatMessage(message)}</SettingsState>
  );
};

export default ServiceState;
