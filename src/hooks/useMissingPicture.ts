import { useCallback, useState } from 'react';

/** Asked for again after this: a cover may have been added. */
const KEPT_MS = 10 * 60_000;

/** Pictures that turned out not to exist. */
const missing = new Set<string>();

if (typeof window !== 'undefined') {
  // Those that failed as the connection went may well exist.
  window.addEventListener('online', () => missing.clear());
}

/**
 * Whether a picture turned out not to exist, and how to say so. Remembered
 * for a while, so a page opened again draws its stand-in at once instead of
 * waiting for the picture first.
 */
const useMissingPicture = (
  src: string | undefined
): [missing: boolean, onMissing: () => void] => {
  const [failed, setFailed] = useState<string>();
  const onMissing = useCallback(() => {
    if (!src) {
      return;
    }
    if (navigator.onLine && !missing.has(src)) {
      missing.add(src);
      setTimeout(() => missing.delete(src), KEPT_MS);
    }
    setFailed(src);
  }, [src]);
  return [!!src && (failed === src || missing.has(src)), onMissing];
};

export default useMissingPicture;
