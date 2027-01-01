import defineMessages from '@app/utils/defineMessages';
import { useCallback } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.UniverseRow', {
  universe: '{name} Universe',
});

/** "Harbour Lights Universe", but "Lanternverse". */
const useUniverseTitle = () => {
  const intl = useIntl();
  return useCallback(
    (name: string) =>
      /verse$/i.test(name)
        ? name
        : intl.formatMessage(messages.universe, { name }),
    [intl]
  );
};

export default useUniverseTitle;
