import { useUser } from '@app/hooks/useUser';
import { hadSomething, rowNoteCookie } from '@app/utils/rowNotes';
import type { RefObject } from 'react';
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

export interface PageRows {
  /** What is noted of each row from last time (see rowNotes). */
  notes: string[];
  /** Whether the rows are on screen, so one coming in would move them. */
  shown: boolean;
  /** Told while a row isn't known yet, for a first visit to wait for. */
  waiting?: (row: string, waiting: boolean) => void;
}

/** Set around the rows of a page that keeps notes of them (home, Music). */
export const PageRowsContext = createContext<PageRows | undefined>(undefined);

// The server draws no layout, and warns when asked to.
const useBeforePaint =
  typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * Whether a row that hides when empty should stay out of sight. On such a
 * page also while it isn't known (`empty` undefined), unless it had something
 * last time, so an empty one never shows. One that turns out to have
 * something comes in if that moves nothing on screen, else the next time the
 * page opens. While hidden, a row leaves an element with `slot` in its place.
 * Without a name, a row always shows.
 */
const useEmptyRow = (
  row: string | undefined,
  empty: boolean | undefined
): { hidden: boolean; slot: RefObject<HTMLDivElement | null> } => {
  const page = useContext(PageRowsContext);
  const { user } = useUser();
  const name = row && `${user?.id ?? 0}.${row}`;
  const slot = useRef<HTMLDivElement | null>(null);
  const expected = !page || !name || hadSomething(page.notes, name);
  // Known when the page opened: part of it from the start.
  const [letIn, setLetIn] = useState(empty === false);

  const keepsNotes = !!page;
  useEffect(() => {
    if (!keepsNotes || !name || empty === undefined) {
      return;
    }
    const cookie = rowNoteCookie(document.cookie, name, empty);
    if (cookie) {
      document.cookie = cookie;
    }
  }, [keepsNotes, name, empty]);

  const waiting = page?.waiting;
  const unknown = empty === undefined;
  const shown = !!page?.shown;
  useBeforePaint(() => {
    if (empty !== false || letIn) {
      return;
    }
    const top = slot.current?.getBoundingClientRect().top;
    if (!shown || expected || top === undefined || top >= window.innerHeight) {
      setLetIn(true);
    }
  }, [empty, letIn, shown, expected]);
  // After the above: the page shows once nobody waits, with this row in it.
  useBeforePaint(() => {
    if (!unknown || !name) {
      return;
    }
    waiting?.(name, true);
    return () => waiting?.(name, false);
  }, [waiting, name, unknown]);

  return {
    hidden: empty === true || (!expected && !letIn),
    slot,
  };
};

export default useEmptyRow;
