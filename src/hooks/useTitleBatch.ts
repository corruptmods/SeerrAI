import { noteRead } from '@app/utils/freshAnswers';
import type { TitlesResponse } from '@server/interfaces/api/titlesInterfaces';
import { useEffect, useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';

interface TitleRef {
  mediaType: string;
  tmdbId: number;
}

export const titleUrl = ({ mediaType, tmdbId }: TitleRef) =>
  `/api/v1/${mediaType === 'movie' ? 'movie' : 'tv'}/${tmdbId}`;

const MAX = 25;
// A title read by the batch is as fresh as a card's own read, so a card
// that mounts within this time doesn't read it again.
const FRESH_MS = 60_000;
const seededAt = new Map<string, number>();

export const freshTitle = (url: string | null | undefined): boolean => {
  const at = url ? seededAt.get(url) : undefined;
  return at !== undefined && Date.now() - at < FRESH_MS;
};

const refOf = ({ mediaType, tmdbId }: TitleRef) => `${mediaType}:${tmdbId}`;

/**
 * Reads up to 25 titles in one request and files each answer under the
 * single-title key the cards use, so a row's cards render with their
 * posters at once instead of each card asking for its own title.
 * Returns true once the row can render: every title is in the cache, was
 * tried, or the batch failed (cards then read their own titles as before).
 */
const useTitleBatch = (titles: TitleRef[] | undefined): boolean => {
  const { cache, mutate } = useSWRConfig();
  const [tried, setTried] = useState<ReadonlySet<string>>(() => new Set());

  const missing = (titles ?? [])
    .filter(
      (title) =>
        (title.mediaType === 'movie' || title.mediaType === 'tv') &&
        !tried.has(refOf(title)) &&
        cache.get(titleUrl(title))?.data === undefined
    )
    .slice(0, MAX);
  const key = missing.length
    ? `/api/v1/titles?items=${encodeURIComponent(missing.map(refOf).join(','))}`
    : null;

  const { data, error } = useSWR<TitlesResponse>(key, {
    revalidateIfStale: false,
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    shouldRetryOnError: false,
  });

  useEffect(() => {
    if (!data) return;
    const now = Date.now();
    for (const title of data.titles) {
      if (!title.details) continue;
      const url = titleUrl(title);
      seededAt.set(url, now);
      noteRead(url, now);
      void mutate(url, title.details, { revalidate: false });
    }
    // Titles the batch couldn't read are left to their cards.
    setTried((prev) => {
      const next = new Set(prev);
      data.titles.forEach((title) => next.add(refOf(title)));
      return next;
    });
  }, [data, mutate]);

  return !!titles && (!key || !!error);
};

export default useTitleBatch;
