import { useUser } from '@app/hooks/useUser';
import { emptyRowsCookie } from '@app/utils/emptyRows';
import { createContext, useContext, useEffect } from 'react';

/** The home page's rows that were empty last time. Not set on other pages. */
export const EmptyRowsContext = createContext<string[] | undefined>(undefined);

/**
 * Whether a row that hides when empty should stay out of sight: it is empty,
 * or, on the home page, was last time and isn't known yet. `empty` is
 * undefined while loading.
 */
const useEmptyRow = (row: string, empty: boolean | undefined): boolean => {
  const before = useContext(EmptyRowsContext);
  const { user } = useUser();
  const name = `${user?.id ?? 0}.${row}`;
  const onHomePage = !!before;
  useEffect(() => {
    if (!onHomePage || empty === undefined) {
      return;
    }
    const cookie = emptyRowsCookie(document.cookie, name, empty);
    if (cookie) {
      document.cookie = cookie;
    }
  }, [onHomePage, name, empty]);
  return empty ?? !!before?.includes(name);
};

export default useEmptyRow;
