import MediaSlider from '@app/components/MediaSlider';
import useUniverseTitle from '@app/hooks/useUniverseTitle';
import { rowPageUrl } from '@app/utils/homeRows';
import useSWR from 'swr';

const URL = '/api/v1/discover/universe';

/**
 * On a film's or series' page: the rest of its universe, where it has one.
 * Few do, so it is asked for at once and takes up no room until it is known.
 */
const UniverseRow = ({
  mediaType,
  tmdbId,
}: {
  mediaType: 'movie' | 'tv';
  tmdbId: number;
}) => {
  const title = `type=${mediaType}&id=${tmdbId}`;
  const universeTitle = useUniverseTitle();
  // The row's own first page: the slider then has it already.
  const { data } = useSWR<{ name: string | null; results: unknown[] }>(
    rowPageUrl({ url: URL, extraParams: title }, 1)
  );

  if (!data?.name || !data.results?.length) {
    return null;
  }

  return (
    <MediaSlider
      sliderKey="universe"
      title={universeTitle(data.name)}
      url={URL}
      extraParams={title}
      linkUrl={`/discover/universe?${title}`}
      hideWhenEmpty
    />
  );
};

export default UniverseRow;
