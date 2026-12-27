import { useLoadWhenNear } from '@app/hooks/useNearScreen';
import type {
  CardTitle,
  ListedTitle,
} from '@server/interfaces/api/titlesInterfaces';
import { useEffect } from 'react';
import useSWR, { useSWRConfig } from 'swr';

/** What the row's list sent about one of its titles, if it did. */
export const sentCard = (
  titles: ListedTitle[] | undefined,
  { mediaType, tmdbId }: { mediaType: string; tmdbId: number }
): CardTitle | undefined =>
  titles?.find(
    (title) => title.tmdbId === tmdbId && title.mediaType === mediaType
  )?.card ?? undefined;

/** The last drawn of each card, for when a list comes without its titles. */
const drawn = new Map<string, CardTitle>();
const MOST_DRAWN = 500;

/** What a title's card showed, for its page to open with. */
export const drawnCard = (url: string): CardTitle | undefined => drawn.get(url);

/** Someone else is using the app. */
export const forgetCards = () => drawn.clear();

/**
 * A card's title. One sent with its row is shown at once; otherwise the card
 * reads it when near the screen, showing what it last drew meanwhile: a busy
 * server sends a list without some of its titles, and a card already seen
 * never goes back to grey for it. Either way it follows the title's own page
 * and actions, which share its address.
 */
const useCardTitle = (url: string, near: boolean, sent?: CardTitle) => {
  const { cache } = useSWRConfig();
  const whenNear = useLoadWhenNear(url, near);
  const key = sent ? url : whenNear;
  const { data, error } = useSWR<CardTitle>(key, {
    fallbackData: sent,
    // A copy kept from the title's page may be older than what was sent.
    revalidateOnMount: !sent || cache.get(url)?.data !== undefined,
    // Its list brings it again; only what is near the screen asks as well.
    revalidateOnFocus: near,
  });
  const title = data ?? sent ?? drawn.get(url);

  useEffect(() => {
    if (!title) {
      return;
    }
    drawn.delete(url);
    drawn.set(url, title);
    if (drawn.size > MOST_DRAWN) {
      drawn.delete(drawn.keys().next().value as string);
    }
  }, [url, title]);

  return { data: title, error };
};

export default useCardTitle;
