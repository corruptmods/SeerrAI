import { drawnCard } from '@app/hooks/useCardTitle';

/** What a card shows that its title's page can open with. */
export interface KnownTitle {
  title: string;
  year?: string;
  posterPath?: string | null;
  backdropPath?: string | null;
}

/** The last few cards pressed. */
const pressed = new Map<string, KnownTitle>();
const MOST = 20;

/** A card's page is about to open. */
export const noteTitle = (path: string, title: KnownTitle): void => {
  pressed.delete(path);
  pressed.set(path, title);
  if (pressed.size > MOST) {
    pressed.delete(pressed.keys().next().value as string);
  }
};

/** What is known of a title before its page has its details. */
export const knownTitle = (
  type: 'movie' | 'tv',
  id: string | string[] | undefined
): KnownTitle | undefined => {
  const path = `${type}/${id}`;
  const card = drawnCard(`/api/v1/${path}`);
  if (!card) {
    return pressed.get(path);
  }
  const [title, date] =
    'title' in card
      ? [card.title, card.releaseDate]
      : [card.name, card.firstAirDate];
  return {
    title,
    year: date?.slice(0, 4),
    posterPath: card.posterPath,
    backdropPath: card.backdropPath,
  };
};
