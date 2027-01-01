import { Permission, useUser } from '@app/hooks/useUser';
import type { ServiceCommonServer } from '@server/interfaces/api/serviceInterfaces';
import { useEffect } from 'react';
import { useSWRConfig } from 'swr';

/** After what the page itself needs. */
const WAIT_MS = 1_500;

/** What has been read ahead since the app was opened, by kind and copy. */
const read = new Set<string>();

/**
 * Reads ahead what the request window offers to choose from, for those who
 * may choose, so it opens with its choices in place and at its full height.
 * Once per kind: the window itself reads them again when it opens.
 */
const useRequestOptions = (
  type: 'movie' | 'tv' | 'collection' | 'music',
  is4k = false
) => {
  const { user, hasPermission } = useUser();
  const { cache, mutate } = useSWRConfig();
  const chooses = hasPermission(
    [Permission.REQUEST_ADVANCED, Permission.MANAGE_REQUESTS],
    { type: 'or' }
  );
  const manages = hasPermission(
    [Permission.MANAGE_REQUESTS, Permission.MANAGE_USERS],
    { type: 'or' }
  );
  const userId = user?.id;

  useEffect(() => {
    if (type === 'music' || !userId) {
      return;
    }
    const kind = type === 'tv' ? 'sonarr' : 'radarr';
    const key = `${userId}:${kind}:${is4k}`;
    if (read.has(key)) {
      return;
    }
    const readAhead = async <T>(url: string): Promise<T | undefined> => {
      const kept = cache.get(url)?.data as T | undefined;
      if (kept !== undefined) {
        return kept;
      }
      const response = await fetch(url);
      if (!response.ok) {
        return undefined;
      }
      const data = (await response.json()) as T;
      // Not over what the window has read meanwhile.
      if (cache.get(url)?.data === undefined) {
        void mutate(url, data, { revalidate: false });
      }
      return data;
    };
    read.add(key);
    // Every card has a request window: the first to come reads for them all,
    // even if it has gone by then.
    window.setTimeout(async () => {
      try {
        void readAhead(`/api/v1/user/${userId}/quota`);
        if (manages) {
          void readAhead('/api/v1/user?take=1000&sort=displayname');
        }
        if (!chooses) {
          return;
        }
        const servers = await readAhead<ServiceCommonServer[]>(
          `/api/v1/service/${kind}`
        );
        const server =
          servers?.find((s) => s.isDefault && s.is4k === is4k) ?? servers?.[0];
        if (server) {
          await readAhead(
            `/api/v1/service/${kind}/${server.id}?requestUser=${userId}`
          );
        }
      } catch {
        // The window reads them itself.
        read.delete(key);
      }
    }, WAIT_MS);
  }, [type, is4k, userId, chooses, manages, cache, mutate]);
};

export default useRequestOptions;
