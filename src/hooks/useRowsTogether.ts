import { useUser } from '@app/hooks/useUser';
import {
  beenHere,
  rowNoteCookie,
  rowNotesFrom,
  type RowsPage,
} from '@app/utils/rowNotes';
import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { PageRows } from './useEmptyRow';

/** How long a first visit waits to know which rows have something. */
const FIRST_VISIT_WAIT_MS = 1000;
/** Rows a direct visit starts with: some are hidden when empty. */
export const FIRST_ROWS = 6;

interface RowsTogether {
  /** Whether the rows are shown; until then they are laid out unseen. */
  together: boolean;
  /**
   * Whether all rows are drawn. A direct visit starts with the ones on
   * screen; the rest follow in the background, as every row drawn delays the
   * first posters.
   */
  allRows: boolean;
  /** For PageRowsContext around each row. */
  rowsFor: (index: number) => PageRows;
}

/**
 * For a page of rows that hide when empty: they open in the places they had
 * last time. Nothing is known of them on a first visit, so they are shown
 * together, once it is clear which have something.
 */
const useRowsTogether = (
  page: RowsPage,
  /** The notes sent with the page, on a direct visit. */
  sentNotes: string[] | undefined,
  /** Whether the page knows which rows it has. */
  rowsKnown: boolean
): RowsTogether => {
  const { user } = useUser();
  const [notes] = useState(
    () => sentNotes ?? rowNotesFrom(globalThis.document?.cookie)
  );
  const [allRows, setAllRows] = useState(!sentNotes);
  useEffect(() => startTransition(() => setAllRows(true)), []);
  const [together, setTogether] = useState(() =>
    beenHere(notes, user?.id ?? 0, page)
  );
  const unknownRows = useRef(new Set<string>());
  const waiting = useCallback((row: string, isWaiting: boolean) => {
    if (isWaiting) {
      unknownRows.current.add(row);
      return;
    }
    unknownRows.current.delete(row);
    if (!unknownRows.current.size) {
      setTogether(true);
    }
  }, []);

  const visitNote = user && `${user.id}.${page}`;
  useEffect(() => {
    // Even if none of the rows leaves a note of its own.
    const cookie =
      together && visitNote && rowNoteCookie(document.cookie, visitNote, false);
    if (cookie) {
      document.cookie = cookie;
    }
  }, [together, visitNote]);

  useEffect(() => {
    if (!rowsKnown || together) {
      return;
    }
    // The rows have started by now: none of them may need waiting for.
    if (!unknownRows.current.size) {
      setTogether(true);
      return;
    }
    const timer = setTimeout(() => setTogether(true), FIRST_VISIT_WAIT_MS);
    return () => clearTimeout(timer);
  }, [rowsKnown, together]);

  const onScreenRows = useMemo(
    () => ({ notes, shown: together, waiting }),
    [notes, together, waiting]
  );
  const laterRows = useMemo(() => ({ notes, shown: true }), [notes]);
  return {
    together,
    allRows,
    rowsFor: (index) => (index < FIRST_ROWS ? onScreenRows : laterRows),
  };
};

export default useRowsTogether;
