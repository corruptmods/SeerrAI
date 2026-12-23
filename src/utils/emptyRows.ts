/*
 * Rows that were empty last time (no watchlist, nothing suggested) don't take
 * a place while they load, or they would show and vanish on every visit. Kept
 * in a cookie, so the page the server sends knows as well.
 */

const COOKIE = 'seerr_empty_rows';
/** `<user id>.<row>`: another person on this device has their own rows. */
const NAME = /^\d+\.[\w-]{1,40}$/;
/** Plenty for every row; keeps the cookie small. */
const MOST = 40;

/** The rows noted as empty, from a Cookie header or document.cookie. */
export const emptyRowsFrom = (cookies: string | undefined): string[] => {
  const found = cookies
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE}=`));
  return (found?.slice(COOKIE.length + 1) ?? '')
    .split('~')
    .filter((name) => NAME.test(name))
    .slice(0, MOST);
};

/** The cookie to store once a row is known; undefined if nothing changes. */
export const emptyRowsCookie = (
  cookies: string,
  row: string,
  empty: boolean
): string | undefined => {
  const noted = emptyRowsFrom(cookies);
  if (noted.includes(row) === empty || !NAME.test(row)) {
    return undefined;
  }
  const next = empty
    ? [row, ...noted].slice(0, MOST)
    : noted.filter((name) => name !== row);
  return `${COOKIE}=${next.join('~')}; path=/; max-age=${
    next.length ? 31536000 : 0
  }; SameSite=Lax`;
};
