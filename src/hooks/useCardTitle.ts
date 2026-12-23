import { useLoadWhenNear } from '@app/hooks/useNearScreen';
import { freshTitle } from '@app/hooks/useTitleBatch';
import type {
  CardTitle,
  ListedTitle,
} from '@server/interfaces/api/titlesInterfaces';
import useSWR, { useSWRConfig } from 'swr';

/** What the row's list sent about one of its titles, if it did. */
export const sentCard = (
  titles: ListedTitle[] | undefined,
  { mediaType, tmdbId }: { mediaType: string; tmdbId: number }
): CardTitle | undefined =>
  titles?.find(
    (title) => title.tmdbId === tmdbId && title.mediaType === mediaType
  )?.card ?? undefined;

/**
 * A card's title. One sent with its row is shown at once; otherwise the card
 * reads it when near the screen. Either way it follows the title's own page
 * and actions, which share its address.
 */
const useCardTitle = (url: string, near: boolean, sent?: CardTitle) => {
  const { cache } = useSWRConfig();
  const whenNear = useLoadWhenNear(url, near);
  const key = sent ? url : whenNear;
  return useSWR<CardTitle>(key, {
    fallbackData: sent,
    // A copy kept from the title's page may be older than what was sent; one
    // that a row just read together needn't be read again.
    revalidateOnMount: sent
      ? cache.get(url)?.data !== undefined
      : !freshTitle(key),
  });
};

export default useCardTitle;
