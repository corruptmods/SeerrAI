/*
 * Which rows had something last time, and which were empty (no watchlist,
 * nothing suggested). A row keeps a place while it loads only if it had
 * something; an empty one would show and vanish. Kept in a cookie, so the
 * page the server sends knows as well.
 */

const COOKIE = 'seerr_rows';
/** `<user id>.<row>`, with a ! if it had something: each person has their own. */
const NOTE = /^\d+\.[\w-]{1,40}!?$/;
/** Plenty for every row; keeps the cookie small. */
const MOST = 60;

/** The notes in a Cookie header or document.cookie. */
export const rowNotesFrom = (cookies: string | undefined): string[] => {
  const found = cookies
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE}=`));
  return (found?.slice(COOKIE.length + 1) ?? '')
    .split('~')
    .filter((note) => NOTE.test(note))
    .slice(0, MOST);
};

/** Whether the row had something last time. */
export const hadSomething = (notes: string[], row: string): boolean =>
  notes.includes(`${row}!`);

/** The pages that keep notes of their rows. */
export type RowsPage = 'home' | 'music';

/** Whether this person has opened the page on this device before. */
export const beenHere = (
  notes: string[],
  userId: number,
  page: RowsPage
): boolean => hadSomething(notes, `${userId}.${page}`);

/** The cookie to store once a row is known; undefined if nothing changes. */
export const rowNoteCookie = (
  cookies: string,
  row: string,
  empty: boolean
): string | undefined => {
  const notes = rowNotesFrom(cookies);
  const note = empty ? row : `${row}!`;
  if (notes.includes(note) || !NOTE.test(note)) {
    return undefined;
  }
  const others = notes.filter((other) => other !== row && other !== `${row}!`);
  return `${COOKIE}=${[note, ...others].slice(0, MOST).join('~')}; path=/; max-age=31536000; SameSite=Lax`;
};
