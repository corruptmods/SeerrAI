import {
  Menu,
  MenuButton,
  MenuItem,
  MenuItems,
  Portal,
  Transition,
} from '@headlessui/react';
import { EllipsisHorizontalIcon } from '@heroicons/react/24/solid';
import { Fragment, type ReactNode } from 'react';

export interface RowMenuItem {
  key: string;
  label: ReactNode;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  /** A line above it, starting another group. */
  separated?: boolean;
  /** Why it is off, or what it does. */
  description?: ReactNode;
  /** Another site, opened in its own tab. */
  href?: string;
  onClick?: () => void;
}

interface RowMenuProps {
  /** Accessible name, such as "More for Radarr". */
  label: string;
  /** What shows in place of the dots. */
  button?: ReactNode;
  buttonClassName?: string;
  /** What the row is, above the choices. */
  heading?: ReactNode;
  items: RowMenuItem[];
}

/** What else can be done with a row, behind its dots. */
const RowMenu = ({
  label,
  button,
  buttonClassName,
  heading,
  items,
}: RowMenuProps) => (
  <Menu>
    {({ open }) => (
      <>
        <Portal>
          <Transition as="div" show={open} className="menu-dim" />
        </Portal>
        <MenuButton
          aria-label={label}
          className={
            buttonClassName ??
            'flex h-9 w-9 flex-none items-center justify-center rounded-lg text-gray-400 transition-colors hover:bg-surface-raised hover:text-strong focus:outline-hidden focus-visible:ring-2 focus-visible:ring-indigo-500'
          }
        >
          {button ?? <EllipsisHorizontalIcon className="h-5 w-5" />}
        </MenuButton>
        <MenuItems
          transition
          anchor={{ to: 'bottom end', gap: 4, padding: 8 }}
          className="pop-menu pop-menu-glass z-[60] min-w-[12rem] rounded-2xl border border-subtle p-1.5 text-sm shadow-xl outline-none!"
        >
          {heading && (
            <div
              className="max-w-xs px-3 py-2 text-[0.8125rem] text-muted"
              role="none"
            >
              {heading}
            </div>
          )}
          {items.map((item) => {
            const className = `flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left data-disabled:cursor-not-allowed data-disabled:opacity-50 data-focus:bg-surface-raised [&>svg]:h-5 [&>svg]:w-5 [&>svg]:flex-none ${
              item.danger ? 'text-danger-text' : 'text-gray-100'
            }`;
            const content = (
              <>
                {item.icon}
                <span className="max-w-[15rem] min-w-0 whitespace-normal!">
                  {item.label}
                  {item.description && (
                    <span className="block text-xs whitespace-normal! text-muted">
                      {item.description}
                    </span>
                  )}
                </span>
              </>
            );
            return (
              <Fragment key={item.key}>
                {item.separated && (
                  <div
                    className="mx-2 my-1 border-t border-subtle"
                    role="none"
                  />
                )}
                <MenuItem disabled={item.disabled}>
                  {item.href ? (
                    <a
                      href={item.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={className}
                    >
                      {content}
                    </a>
                  ) : (
                    <button
                      type="button"
                      className={className}
                      onClick={item.onClick}
                    >
                      {content}
                    </button>
                  )}
                </MenuItem>
              </Fragment>
            );
          })}
        </MenuItems>
      </>
    )}
  </Menu>
);

export default RowMenu;
