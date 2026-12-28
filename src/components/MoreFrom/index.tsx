import MediaSlider from '@app/components/MediaSlider';
import type { Maker } from '@app/utils/creditHelpers';
import defineMessages from '@app/utils/defineMessages';
import { peopleQuery } from '@app/utils/homeRows';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.MoreFrom', {
  morefrom: 'More from {names}',
});

/**
 * On a film's or series' page: what else its director, creator or writer
 * made. Its own kind comes first; nothing shows when there is nothing else.
 */
const MoreFrom = ({
  makers,
  mediaType,
  tmdbId,
}: {
  makers: Maker[];
  mediaType: 'movie' | 'tv';
  tmdbId: number;
}) => {
  const intl = useIntl();
  if (!makers.length) {
    return null;
  }
  const people = `${peopleQuery(makers.map(({ id }) => id))}&first=${mediaType}`;

  return (
    <MediaSlider
      sliderKey="more-from"
      title={intl.formatMessage(messages.morefrom, {
        names: intl.formatList(makers.map(({ name }) => name)),
      })}
      url="/api/v1/discover/people"
      extraParams={`${people}&except=${mediaType}-${tmdbId}`}
      linkUrl={`/discover/people?${people}`}
      hideWhenEmpty
    />
  );
};

export default MoreFrom;
