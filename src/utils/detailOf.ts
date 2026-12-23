import axios from 'axios';

/** Why something failed: the server's own words, else the error's. */
export const detailOf = (e: unknown): string =>
  (axios.isAxiosError(e) && e.response?.data?.message) ||
  (e instanceof Error ? e.message : String(e));
