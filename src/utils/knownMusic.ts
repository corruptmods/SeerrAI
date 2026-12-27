import type { MediaStatus } from '@server/constants/media';

/** What a card shows that its album's or artist's page can open with. */
export interface KnownMusic {
  title: string;
  year?: string;
  artistName?: string;
  status?: MediaStatus;
  /** An album's cover. */
  coverUrl?: string;
}

/** The last few cards pressed, by their page's address. */
const pressed = new Map<string, KnownMusic>();
const MOST = 20;

/** A card's page is about to open. */
export const noteMusic = (href: string, known: KnownMusic): void => {
  pressed.delete(href);
  pressed.set(href, known);
  if (pressed.size > MOST) {
    pressed.delete(pressed.keys().next().value as string);
  }
};

/** What is known of an album or artist before its page has its details. */
export const knownMusic = (href: string): KnownMusic | undefined =>
  pressed.get(href);
