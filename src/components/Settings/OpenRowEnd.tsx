import { ChevronRightIcon } from '@heroicons/react/24/outline';
import type { ReactNode } from 'react';

/**
 * The end of a SettingsMore that shows something beside its arrow: a click
 * here opens the row too. The row's own button is what the keyboard uses.
 */
const OpenRowEnd = ({ children }: { children?: ReactNode }) => (
  // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
  <span
    className="flex cursor-pointer items-center gap-3 self-stretch py-2"
    onClick={(e) =>
      e.currentTarget
        .closest('.settings-more')
        ?.querySelector<HTMLButtonElement>('.settings-row-open')
        ?.click()
    }
  >
    {children}
    <ChevronRightIcon
      className="settings-row-chevron in-[.settings-more:has(>div>[aria-expanded=true])]:rotate-90"
      aria-hidden="true"
    />
  </span>
);

export default OpenRowEnd;
