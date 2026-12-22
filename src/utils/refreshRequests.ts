import { mutate } from 'swr';

/** Any page, filter or sort of the request list. */
export const isRequestListKey = (key: unknown): boolean =>
  typeof key === 'string' && key.startsWith('/api/v1/request?');

/** Refetches the request lists on screen and the request counts. */
export const refreshRequests = (): void => {
  mutate(isRequestListKey);
  mutate('/api/v1/request/count');
};
