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

interface HomeRows {
  /** What is noted of each row from last time (see rowNotes). */
  notes: string[];
  /** Whether the rows are on screen, so one coming in would move them. */
  shown: boolean;
  /** Told while a row isn't known yet, for a first visit to wait for. */
  waiting?: (row: string, waiting: boolean) => void;
}

/** Set around the home page's rows, and not on other pages. */
export const HomeRowsContext = createContext<HomeRows | undefined>(undefined);

// The server draws no layout, and warns when asked to.
const useBeforePaint =
  typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * Whether a row that hides when empty should stay out of sight. On the home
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
  const home = useContext(HomeRowsContext);
  const { user } = useUser();
  const name = row && `${user?.id ?? 0}.${row}`;
  const slot = useRef<HTMLDivElement | null>(null);
  const expected = !home || !name || hadSomething(home.notes, name);
  // Known when the page opened: part of it from the start.
  const [letIn, setLetIn] = useState(empty === false);

  const onHomePage = !!home;
  useEffect(() => {
    if (!onHomePage || !name || empty === undefined) {
      return;
    }
    const cookie = rowNoteCookie(document.cookie, name, empty);
    if (cookie) {
      document.cookie = cookie;
    }
  }, [onHomePage, name, empty]);

  const waiting = home?.waiting;
  const unknown = empty === undefined;
  const shown = !!home?.shown;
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
