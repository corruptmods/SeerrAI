import Button from '@app/components/Common/Button';
import {
  SettingsGroup,
  SettingsRow,
} from '@app/components/Common/SettingsCards';
import LibraryItem from '@app/components/Settings/LibraryItem';
import defineMessages from '@app/utils/defineMessages';
import { ArrowPathIcon } from '@heroicons/react/24/solid';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Settings', {
  libraries: 'Libraries',
  librariesDescription: 'The libraries Seerr AI scans.',
  noLibraries: 'None listed yet',
  noLibrariesTip: 'Read them from the server with the button above.',
  scanning: 'Syncing',
  scan: 'Sync Libraries',
});

interface LibraryListProps {
  libraries: { id: string; name: string; enabled: boolean }[];
  syncing: boolean;
  disabled?: boolean;
  onSync: () => void;
  onToggle: (id: string) => void;
}

/** A media server's libraries, each with its switch. */
const LibraryList = ({
  libraries,
  syncing,
  disabled,
  onSync,
  onToggle,
}: LibraryListProps) => {
  const intl = useIntl();
  return (
    <SettingsGroup
      title={intl.formatMessage(messages.libraries)}
      description={intl.formatMessage(messages.librariesDescription)}
      action={
        <Button
          buttonSize="sm"
          buttonType="ghost"
          className="flex-none"
          onClick={onSync}
          disabled={syncing || disabled}
        >
          <ArrowPathIcon
            className={syncing ? 'animate-spin' : ''}
            style={{ animationDirection: 'reverse' }}
          />
          <span>
            {intl.formatMessage(syncing ? messages.scanning : messages.scan)}
          </span>
        </Button>
      }
    >
      {libraries.length ? (
        <ul className="[&>li+li]:border-t [&>li+li]:border-subtle/70">
          {libraries.map((library) => (
            <LibraryItem
              key={library.id}
              name={library.name}
              isEnabled={library.enabled}
              onToggle={() => onToggle(library.id)}
            />
          ))}
        </ul>
      ) : (
        <SettingsRow
          title={intl.formatMessage(messages.noLibraries)}
          description={intl.formatMessage(messages.noLibrariesTip)}
        />
      )}
    </SettingsGroup>
  );
};

export default LibraryList;
