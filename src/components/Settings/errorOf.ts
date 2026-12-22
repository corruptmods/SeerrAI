import axios from 'axios';

/** The server's message for a failed request, or the error's own. */
export const errorOf = (e: unknown) =>
  (axios.isAxiosError(e) && e.response?.data?.message) ||
  (e instanceof Error ? e.message : String(e));
