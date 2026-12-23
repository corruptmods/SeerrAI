import { useEffect } from 'react';

/** Calls `callback` on clicks in `body` outside `ref`; returns how to stop. */
export const onClickOutside = (
  body: Pick<HTMLElement, 'addEventListener' | 'removeEventListener'>,
  ref: React.RefObject<HTMLElement | null>,
  callback: (e: MouseEvent) => void
): (() => void) => {
  const handleBodyClick = (e: MouseEvent) => {
    if (ref.current && !ref.current.contains(e.target as Node)) {
      callback(e);
    }
  };
  // Removing needs the same `capture`, or the listener stays.
  body.addEventListener('click', handleBodyClick, { capture: true });
  return () =>
    body.removeEventListener('click', handleBodyClick, { capture: true });
};

/** Calls `callback` on clicks outside `ref`. */
const useClickOutside = (
  ref: React.RefObject<HTMLElement | null>,
  callback: (e: MouseEvent) => void
): void => {
  useEffect(
    () => onClickOutside(document.body, ref, callback),
    [ref, callback]
  );
};

export default useClickOutside;
