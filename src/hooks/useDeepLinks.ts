import type { PhoneKind, PlayLink } from '@app/utils/playLinks';
import { phoneKind, withAppLinks } from '@app/utils/playLinks';
import { useEffect, useMemo, useState } from 'react';

/**
 * Play links for this device: Plex app links on phones and tablets. The first render
 * has web links, since the device is only known in the browser.
 */
const useDeepLinks = (links: PlayLink[]): PlayLink[] => {
  const [phone, setPhone] = useState<PhoneKind>();

  useEffect(() => {
    setPhone(phoneKind(navigator));
  }, []);

  return useMemo(
    () => (phone ? links.map((link) => withAppLinks(link, phone)) : links),
    [phone, links]
  );
};

export default useDeepLinks;
