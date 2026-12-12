import { useNavLayout } from '@app/context/NavLayoutContext';
import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import {
  AdjustmentsHorizontalIcon,
  EllipsisHorizontalIcon,
  EyeSlashIcon,
} from '@heroicons/react/24/solid';
import type { NavItem } from '@server/constants/navigation';
import {
  canHideNavItem,
  editableNavLayout,
} from '@server/constants/navigation';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Layout.NavItemMenu', {
  options: 'Options for {item}',
  hide: 'Hide from menu',
  arrange: 'Arrange menu',
  hidden: '{item} is hidden. Use Arrange menu to show it again.',
  failed: 'Your menu couldn’t be saved.',
});

interface NavItemMenuProps {
  id: NavItem;
  name: string;
}

/*
 * The ⋯ button beside a sidebar item: hide it, or arrange the whole menu.
 * Hiding saves at once. (Items are moved by dragging their handle.)
 */
const NavItemMenu = ({ id, name }: NavItemMenuProps) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { saved, save, startArranging } = useNavLayout();

  const change = async (
    edit: (layout: ReturnType<typeof editableNavLayout>) => {
      order: NavItem[];
      hidden: NavItem[];
    },
    done?: string
  ) => {
    try {
      await save(edit(editableNavLayout(saved)));
      if (done) {
        addToast(done, { appearance: 'info', autoDismiss: true });
      }
    } catch {
      addToast(intl.formatMessage(messages.failed), {
        appearance: 'error',
        autoDismiss: true,
      });
    }
  };

  const item = (
    label: string,
    icon: React.ReactNode,
    onClick: () => void,
    testId: string
  ) => (
    <MenuItem>
      <button
        type="button"
        onClick={onClick}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-gray-100 data-focus:bg-gray-600 data-focus:text-strong"
        data-testid={`nav-item-menu-${testId}`}
      >
        {icon}
        {label}
      </button>
    </MenuItem>
  );

  return (
    <Menu>
      <MenuButton
        className="flex h-8 w-7 shrink-0 items-center justify-center rounded-md text-muted opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:text-strong focus:opacity-100 focus:ring-2 focus:ring-indigo-500 focus:outline-hidden data-open:opacity-100"
        aria-label={intl.formatMessage(messages.options, { item: name })}
        data-testid={`nav-item-menu-${id}`}
      >
        <EllipsisHorizontalIcon className="h-5 w-5" />
      </MenuButton>
      <MenuItems
        anchor="bottom end"
        className="z-50 mt-1 w-48 rounded-md bg-gray-700 py-1 shadow-lg ring-1 ring-black/5 focus:outline-hidden"
      >
        {canHideNavItem(id) &&
          item(
            intl.formatMessage(messages.hide),
            <EyeSlashIcon className="h-4 w-4" />,
            () =>
              change(
                (layout) => ({
                  ...layout,
                  hidden: [...new Set([...layout.hidden, id])],
                }),
                intl.formatMessage(messages.hidden, { item: name })
              ),
            'hide'
          )}
        {item(
          intl.formatMessage(messages.arrange),
          <AdjustmentsHorizontalIcon className="h-4 w-4" />,
          startArranging,
          'arrange'
        )}
      </MenuItems>
    </Menu>
  );
};

export default NavItemMenu;
