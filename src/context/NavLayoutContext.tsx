import { useUser } from '@app/hooks/useUser';
import type { NavItem } from '@server/constants/navigation';
import {
  editableNavLayout,
  isDefaultNavOrder,
} from '@server/constants/navigation';
import axios from 'axios';
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';

/*
 * The menu editor, lazy-loaded when the menu is arranged (an item's ⋯ menu, or
 * the phone menu's Arrange menu), since it pulls in the drag-and-drop library.
 */
export const loadNavEditor = () =>
  import('@app/components/Layout/NavEditor').then((module) => module.default);

/** A menu arrangement being edited: all items in order, and the hidden ones. */
export interface NavDraft {
  order: NavItem[];
  hidden: NavItem[];
}

interface NavLayoutContextValue {
  /**
   * The arrangement being edited (Arrange menu), else undefined. While set,
   * the sidebar and phone menu show their editors.
   */
  draft?: NavDraft;
  setDraft: (draft: NavDraft | undefined) => void;
}

const NavLayoutContext = createContext<NavLayoutContextValue>({
  setDraft: () => undefined,
});

export const NavLayoutProvider = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  const [draft, setDraft] = useState<NavDraft>();
  const value = useMemo(() => ({ draft, setDraft }), [draft]);
  return (
    <NavLayoutContext.Provider value={value}>
      {children}
    </NavLayoutContext.Provider>
  );
};

/** The active menu arrangement: the draft, else the user's (empty lists mean default). */
export const useNavLayout = () => {
  const { draft, setDraft } = useContext(NavLayoutContext);
  const { user, revalidate } = useUser();
  const saved = useMemo(
    () => ({
      order: user?.settings?.sidebarOrder ?? [],
      hidden: user?.settings?.sidebarHidden ?? [],
    }),
    [user?.settings?.sidebarOrder, user?.settings?.sidebarHidden]
  );
  const userId = user?.id;

  /** Saves an arrangement as the user's menu. */
  const save = useCallback(
    async (layout: NavDraft) => {
      if (userId === undefined) return;
      await axios.post(`/api/v1/user/${userId}/settings/sidebar`, {
        // Store the default order as [] so later-added items take their
        // default place.
        order: isDefaultNavOrder(layout.order) ? [] : layout.order,
        hidden: layout.hidden,
      });
      await revalidate();
    },
    [userId, revalidate]
  );

  /** Opens the menu editor on the saved arrangement. */
  const startArranging = useCallback(
    () => setDraft(editableNavLayout(saved)),
    [setDraft, saved]
  );

  return {
    saved,
    draft,
    setDraft,
    save,
    startArranging,
    order: draft?.order ?? saved.order,
    hidden: draft?.hidden ?? saved.hidden,
  };
};
