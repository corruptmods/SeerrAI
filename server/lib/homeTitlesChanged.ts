/*
 * Tells lib/homeTitles that a title was requested or arrived. On its own, so
 * the database subscribers don't import what reads the titles.
 */

let listener: (() => void) | undefined;

/** Called for each change to the titles in the home page's own rows. */
export const whenHomeTitlesChange = (run: () => void): void => {
  listener = run;
};

/** A film or series was requested, or arrived. */
export const homeTitlesChanged = (): void => listener?.();
