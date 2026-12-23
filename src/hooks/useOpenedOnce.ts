import { useState } from 'react';

/**
 * Whether a dialog has been opened yet. A page of cards mounts two dialogs
 * per card and almost none are ever opened, so they render nothing until then
 * (and stay after closing, for the fade out).
 */
const useOpenedOnce = (show: boolean): boolean => {
  const [opened, setOpened] = useState(show);
  if (show && !opened) {
    setOpened(true);
  }
  return opened || show;
};

export default useOpenedOnce;
