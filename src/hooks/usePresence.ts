import { useEffect, useRef, useState } from 'react';

/** As a window's leaving animations in globals.css, and a frame or two more. */
export const LEAVE_MS = 330;

/**
 * Keeps something there while it leaves. By the clock, not by looking for a
 * running animation: on a busy phone that looked before there was one, took
 * it for over, and the window was gone in a single frame.
 */
const usePresence = (
  show: boolean,
  onGone?: () => void
): { present: boolean; leaving: boolean } => {
  const [present, setPresent] = useState(show);
  const gone = useRef(onGone);

  useEffect(() => {
    gone.current = onGone;
  });

  if (show && !present) {
    setPresent(true);
  }

  useEffect(() => {
    if (show || !present) {
      return;
    }
    const timer = setTimeout(() => {
      setPresent(false);
      gone.current?.();
    }, LEAVE_MS);
    return () => clearTimeout(timer);
  }, [show, present]);

  return { present: show || present, leaving: !show && present };
};

export default usePresence;
