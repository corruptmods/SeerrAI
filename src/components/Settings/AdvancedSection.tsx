import {
  SettingsGroup,
  SettingsMore,
} from '@app/components/Common/SettingsCards';
import defineMessages from '@app/utils/defineMessages';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Settings.AdvancedSection', {
  advanced: 'Advanced',
  explain: 'The defaults suit most servers. Change these only for a reason.',
});

/** Collapsible section for rarely needed settings; closed by default. */
const AdvancedSection = ({ children }: { children: React.ReactNode }) => {
  const intl = useIntl();
  return (
    <SettingsGroup>
      <SettingsMore
        title={intl.formatMessage(messages.advanced)}
        description={intl.formatMessage(messages.explain)}
      >
        {children}
      </SettingsMore>
    </SettingsGroup>
  );
};

export default AdvancedSection;
