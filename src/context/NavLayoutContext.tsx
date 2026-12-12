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
 * The menu editor, lazy-loaded when the menu is edited (an item's ⋯ menu, or
 * the phone menu's Edit menu), since it pulls in the drag-and-drop library.
 */
export const loadNavEditor = () =>
  import('@app/components/Layout/NavEditor').then((module) => module.default);

/** A menu arrangement being edited: all items in order, and the hidden ones. */
export interface NavDraft {
  order: NavItem[];
  hidden: NavItem[];
}

/** The editor's two views: move items, or show and hide them. */
export type NavEditTab = 'reorder' | 'visibility';

interface NavLayoutContextValue {
  /**
   * The arrangement being edited, else undefined. While set, the sidebar and
   * phone menu show their editors.
   */
  draft?: NavDraft;
  setDraft: (draft: NavDraft | undefined) => void;
  /** The editor's view. */
  tab: NavEditTab;
  setTab: (tab: NavEditTab) => void;
  /** The item whose ⋯ menu opened the editor; focus returns to it. */
  origin?: NavItem;
  setOrigin: (origin: NavItem | undefined) => void;
}

const NavLayoutContext = createContext<NavLayoutContextValue>({
  setDraft: () => undefined,
  tab: 'reorder',
  setTab: () => undefined,
  setOrigin: () => undefined,
});

export const NavLayoutProvider = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  const [draft, setDraft] = useState<NavDraft>();
  const [tab, setTab] = useState<NavEditTab>('reorder');
  const [origin, setOrigin] = useState<NavItem>();
  const value = useMemo(
    () => ({ draft, setDraft, tab, setTab, origin, setOrigin }),
    [draft, tab, origin]
  );
  return (
    <NavLayoutContext.Provider value={value}>
      {children}
    </NavLayoutContext.Provider>
  );
};

/** The active menu arrangement: the draft, else the user's (empty lists mean default). */
export const useNavLayout = () => {
  const { draft, setDraft, tab, setTab, origin, setOrigin } =
    useContext(NavLayoutContext);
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

  /**
   * Opens the menu editor on the saved arrangement, in the given view. `from`
   * is the item whose ⋯ menu opened it.
   */
  const startArranging = useCallback(
    (view: NavEditTab = 'reorder', from?: NavItem) => {
      setTab(view);
      setOrigin(from);
      setDraft(editableNavLayout(saved));
    },
    [setDraft, setTab, setOrigin, saved]
  );

  return {
    saved,
    draft,
    setDraft,
    save,
    startArranging,
    tab,
    setTab,
    origin,
    order: draft?.order ?? saved.order,
    hidden: draft?.hidden ?? saved.hidden,
  };
};
