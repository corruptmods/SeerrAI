/*
 * Pictures shown in this tab, kept loaded. A browser lets go of one as soon
 * as its page closes; reading it back from disk takes a moment, in which the
 * card would be blank when the page opens again.
 */

/** A few pages' worth of posters, at some 30 KB each. */
const MOST = 300;

const kept = new Map<string, HTMLImageElement>();

/** Whether a picture was shown before: it can be drawn with the page. */
export const wasShown = (url: string): boolean => kept.has(url);

/** The file the browser has of a picture shown before. */
export const shownFile = (url: string): string | undefined =>
  kept.get(url)?.src;

/** Keeps a picture that has loaded, letting go of the longest unseen. */
export const keepPicture = (url: string, loaded: HTMLImageElement): void => {
  // Its actual file: the format and width the browser picked.
  const file = loaded.currentSrc || loaded.src;
  let picture = kept.get(url);
  kept.delete(url);
  if (picture?.src !== file) {
    picture = new Image();
    picture.src = file;
  }
  kept.set(url, picture);
  if (kept.size > MOST) {
    kept.delete(kept.keys().next().value as string);
  }
};
