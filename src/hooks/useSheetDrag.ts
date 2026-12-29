import { SHEET } from '@app/utils/sheetGlide';
import type { PointerEvent, RefObject } from 'react';
import { useRef } from 'react';

/** Dragged this far down, or flicked, it closes; less, and it goes back. */
const FAR = 120;
const FLICK = 0.5;
/** How long the rest of its way down takes. */
const DOWN_MS = 220;

/**
 * Drags a window that slides up from the bottom of a phone back down to close
 * it. The handlers go on its handle and heading, which don't scroll; the
 * window follows the finger by its style alone, so nothing renders meanwhile.
 */
const useSheetDrag = (
  sheet: RefObject<HTMLElement | null>,
  /** Left out for a window that only its buttons close. */
  onClose?: () => void
) => {
  const from = useRef<{ id: number; y: number; at: number }>(null);

  const end = (e: PointerEvent<HTMLElement>, cancelled: boolean) => {
    const start = from.current;
    const element = sheet.current;
    if (!start || start.id !== e.pointerId) return;
    from.current = null;
    if (!element) return;
    const moved = Math.max(0, e.clientY - start.y);
    const fast = moved / Math.max(1, e.timeStamp - start.at) > FLICK;
    element.style.transition = '';
    if (cancelled || !(moved > FAR || (fast && moved > 24))) {
      element.style.transform = '';
      return;
    }
    // Down first, then closed: some windows are gone the moment they are.
    element.style.transitionDuration = `${DOWN_MS}ms`;
    element.style.transform = 'translateY(100%)';
    setTimeout(() => {
      if (!element.isConnected) return;
      onClose?.();
      // Still there after that: it was asked to stay, so it comes back.
      setTimeout(() => {
        element.style.transitionDuration = '';
        element.style.transform = '';
      }, 400);
    }, DOWN_MS);
  };

  if (!onClose) return {};
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (
        from.current ||
        e.button !== 0 ||
        (e.target as Element).closest('button, a, input, select, textarea') ||
        !window.matchMedia(SHEET).matches
      ) {
        return;
      }
      from.current = { id: e.pointerId, y: e.clientY, at: e.timeStamp };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const element = sheet.current;
      if (from.current?.id !== e.pointerId || !element) return;
      element.style.transition = 'none';
      // Caught on its way up: the finger has it now.
      element.style.animation = 'none';
      element.style.transform = `translateY(${Math.max(
        0,
        e.clientY - from.current.y
      )}px)`;
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => end(e, false),
    onPointerCancel: (e: PointerEvent<HTMLElement>) => end(e, true),
  };
};

export default useSheetDrag;
