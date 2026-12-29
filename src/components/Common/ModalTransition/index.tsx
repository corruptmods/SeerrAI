import usePresence from '@app/hooks/usePresence';
import { createContext, useContext } from 'react';

const Leaving = createContext(false);

/** Whether the window this is in is on its way out. */
export const useLeaving = () => useContext(Leaving);

interface ModalTransitionProps {
  show?: boolean;
  afterLeave?: () => void;
  children: React.ReactNode;
}

/**
 * Keeps a Modal until it has left the screen. It adds nothing to the page
 * where the window is opened from: an element there took a place in rows and
 * grids, and moved the button just pressed.
 */
const ModalTransition = ({
  show = true,
  afterLeave,
  children,
}: ModalTransitionProps) => {
  const { present, leaving } = usePresence(show, afterLeave);

  return present ? (
    <Leaving.Provider value={leaving}>{children}</Leaving.Provider>
  ) : null;
};

export default ModalTransition;
