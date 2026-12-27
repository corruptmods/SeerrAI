import { forgetCards } from '@app/hooks/useCardTitle';
import { pageAnswers } from '@app/utils/pageAnswers';
import { useRouter } from 'next/router';
import { useEffect, useRef } from 'react';
import useSWR, { useSWRConfig } from 'swr';

/** Keeps the pages opened up to date (see utils/freshAnswers). */
const FreshAnswers = () => {
  const { events } = useRouter();
  const { cache, mutate } = useSWRConfig();
  const { data: user } = useSWR<{ id: number }>('/api/v1/auth/me');

  useEffect(() => {
    pageAnswers.keepIn({
      cache: cache as Map<string, { data?: unknown }>,
      put: (key, data) => mutate(key, data, { revalidate: false }),
    });
    // The next page is loaded and about to show. Shallow, it is this one
    // still, which would lose what it shows.
    const beforeShown = (_url: string, { shallow }: { shallow: boolean }) => {
      if (!shallow) pageAnswers.dropOld();
    };
    events.on('beforeHistoryChange', beforeShown);
    return () => events.off('beforeHistoryChange', beforeShown);
  }, [events, cache, mutate]);

  const last = useRef(user?.id);
  useEffect(() => {
    if (last.current !== user?.id) {
      last.current = user?.id;
      pageAnswers.forget();
      forgetCards();
    }
  }, [user?.id]);

  // A press comes a moment before the click that opens the page. By touch
  // only in a menu: elsewhere it is mostly the start of a scroll.
  useEffect(() => {
    const onPress = (e: PointerEvent) => {
      const link = (e.target as Element | null)?.closest?.('a');
      if (
        !link?.href ||
        link.target ||
        link.origin !== window.location.origin ||
        e.button !== 0 ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        (e.pointerType !== 'mouse' && !link.closest('nav'))
      ) {
        return;
      }
      void pageAnswers.open(link.pathname + link.search, 0);
    };
    document.addEventListener('pointerdown', onPress, { passive: true });
    return () => document.removeEventListener('pointerdown', onPress);
  }, []);

  return null;
};

export default FreshAnswers;
