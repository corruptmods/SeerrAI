import { FRESH_MS } from '@app/utils/freshAnswers';
import { useEffect, useRef } from 'react';

/**
 * Reads every page of a list or row again when the app is back on screen after
 * a while. Lists loaded page by page aren't read again by swr on their own, so
 * in an installed app left open they stayed as they were.
 */
const useReadOnReturn = <Page>(
  pages: Page[] | undefined,
  mutate: (data: Page[], opts: { revalidate: () => boolean }) => unknown
): void => {
  const latest = useRef({ pages, mutate });
  latest.current = { pages, mutate };
  useEffect(() => {
    let hiddenAt: number | undefined;
    const onChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      const away = hiddenAt === undefined ? 0 : Date.now() - hiddenAt;
      hiddenAt = undefined;
      const { pages: shown, mutate: read } = latest.current;
      if (away > FRESH_MS && shown) {
        // What is shown stays until the answers are in.
        read(shown, { revalidate: () => true });
      }
    };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);
};

export default useReadOnReturn;
