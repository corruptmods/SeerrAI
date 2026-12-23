import type { MouseEvent, PointerEvent } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

/** How far a finger moves before it is a swipe and not a tap, in pixels. */
const STARTS_AT = 10;
/** As long as `.spotlight[data-settling]` takes in globals.css. */
const SETTLE_MS = 260;

/**
 * Swiping sideways between the slides of an element, by touch or pen. The
 * slides follow the finger through CSS (`data-swiping`, `--drag` and
 * `--toward` on the element), so nothing renders while it moves. Scrolling up
 * and down stays the browser's, with `touch-action: pan-y` on the element.
 */
const useSwipe = (onSwipe: (step: 1 | -1) => void, enabled: boolean) => {
  const [touched, setTouched] = useState(false);
  const [swiping, setSwiping] = useState(false);
  const from = useRef<{ id: number; x: number; y: number; at: number }>(null);
  const moving = useRef(false);
  const settling = useRef<ReturnType<typeof setTimeout>>(null);
  // The browser may click what the finger was on; a swipe isn't a click.
  const swiped = useRef(false);

  useEffect(
    () => () => {
      if (settling.current) clearTimeout(settling.current);
    },
    []
  );

  const finish = useCallback(
    (element: HTMLElement, dx: number, step: 1 | -1 | 0) => {
      const still = window.matchMedia?.(
        '(prefers-reduced-motion: reduce)'
      ).matches;
      element.dataset.settling = '';
      element.style.setProperty(
        '--drag',
        step ? `${-step * element.clientWidth}px` : '0px'
      );
      settling.current = setTimeout(
        () => {
          settling.current = null;
          // Together, so the title that came in stays where it is.
          flushSync(() => {
            if (step) onSwipe(step);
            setSwiping(false);
          });
          delete element.dataset.settling;
          delete element.dataset.swiping;
          element.style.removeProperty('--drag');
        },
        still || !dx ? 0 : SETTLE_MS
      );
    },
    [onSwipe]
  );

  const end = (e: PointerEvent<HTMLElement>, cancelled: boolean) => {
    const start = from.current;
    if (!start || start.id !== e.pointerId) return;
    from.current = null;
    if (!moving.current) return;
    moving.current = false;
    const dx = e.clientX - start.x;
    const fast = Math.abs(dx) / Math.max(1, e.timeStamp - start.at) > 0.4;
    const far = Math.abs(dx) > e.currentTarget.clientWidth / 4;
    finish(
      e.currentTarget,
      dx,
      !cancelled && (fast || far) ? (dx < 0 ? 1 : -1) : 0
    );
  };

  return {
    /** Touched at all, so the slide before is worth having ready. */
    touched,
    swiping,
    swipe: {
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        swiped.current = false;
        if (
          !enabled ||
          e.pointerType === 'mouse' ||
          !e.isPrimary ||
          settling.current
        ) {
          return;
        }
        setTouched(true);
        from.current = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          at: e.timeStamp,
        };
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        const start = from.current;
        if (!start || start.id !== e.pointerId) return;
        const dx = e.clientX - start.x;
        const element = e.currentTarget;
        if (!moving.current) {
          if (
            Math.abs(dx) < STARTS_AT ||
            Math.abs(dx) < Math.abs(e.clientY - start.y)
          ) {
            return;
          }
          moving.current = true;
          swiped.current = true;
          setSwiping(true);
          element.setPointerCapture(e.pointerId);
          element.dataset.swiping = '';
        }
        element.style.setProperty('--toward', dx < 0 ? '1' : '-1');
        element.style.setProperty('--drag', `${dx}px`);
      },
      onPointerUp: (e: PointerEvent<HTMLElement>) => end(e, false),
      onPointerCancel: (e: PointerEvent<HTMLElement>) => end(e, true),
      onClickCapture: (e: MouseEvent<HTMLElement>) => {
        if (swiped.current) {
          swiped.current = false;
          e.preventDefault();
          e.stopPropagation();
        }
      },
    },
  };
};

export default useSwipe;
