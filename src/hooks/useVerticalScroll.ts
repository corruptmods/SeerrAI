import throttle from 'lodash/throttle';
import { useEffect, useMemo, useRef } from 'react';

/** Screen heights before the bottom to request the next page, so fast scrolls don't outrun it. */
const BUFFER_SCREENS = 2;

/** Scroll position check interval. */
const CHECK_EVERY_MS = 100;

/**
 * Infinite scroll.
 *
 * @param callback Called near the bottom of the page
 * @param shouldFetch Whether there is a next page to ask for
 */
const useVerticalScroll = (
  callback: () => void,
  shouldFetch: boolean
): void => {
  // Latest callback and state, for a check that outlives renders.
  const latest = useRef({ callback, shouldFetch });
  latest.current = { callback, shouldFetch };

  const check = useMemo(() => {
    const runCallback = () => {
      if (!latest.current.shouldFetch) {
        return;
      }
      const scrollTop = Math.max(
        window.pageYOffset,
        document.documentElement.scrollTop,
        document.body.scrollTop
      );
      if (
        window.innerHeight + scrollTop >=
        document.documentElement.offsetHeight -
          window.innerHeight * BUFFER_SCREENS
      ) {
        latest.current.callback();
      }
    };
    // Throttled, not debounced, so a steady scroll still triggers the next page.
    return throttle(runCallback, CHECK_EVERY_MS);
  }, []);

  // After every render: a freshly loaded page may not fill the screen.
  useEffect(() => {
    check();
  });

  useEffect(() => {
    window.addEventListener('scroll', check, { passive: true });
    window.addEventListener('resize', check, { passive: true });

    return () => {
      window.removeEventListener('scroll', check);
      window.removeEventListener('resize', check);
      check.cancel();
    };
  }, [check]);
};

export default useVerticalScroll;
