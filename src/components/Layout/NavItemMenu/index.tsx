import { useNavLayout } from '@app/context/NavLayoutContext';
import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import {
  ArrowsUpDownIcon,
  EyeIcon,
  EyeSlashIcon,
} from '@heroicons/react/24/outline';
import { EllipsisHorizontalIcon } from '@heroicons/react/24/solid';
import type { NavItem } from '@server/constants/navigation';
import {
  canHideNavItem,
  editableNavLayout,
} from '@server/constants/navigation';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Layout.NavItemMenu', {
  options: 'Options for {item}',
  reorder: 'Reorder menu',
  showOrHide: 'Show or hide items',
  hide: 'Hide {item}',
  hidden: '{item} is hidden. Use Show or hide items to bring it back.',
  failed: 'Your menu couldn’t be saved.',
});

interface NavItemMenuProps {
  id: NavItem;
  name: string;
  /** On the current page's item, which has the accent behind it. */
  active?: boolean;
}

const itemClass =
  'flex w-full items-center gap-2.5 rounded-sm px-3 py-2 text-left text-sm font-medium text-default data-focus:bg-linear-to-br/srgb data-focus:from-accent data-focus:to-accent-alt data-focus:text-on-accent';

/*
 * The ⋯ button on a sidebar item: reorder the menu, show or hide its items
 * (both open the editor), or hide this item at once.
 */
const NavItemMenu = ({ id, name, active = false }: NavItemMenuProps) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { saved, save, startArranging } = useNavLayout();

  const hide = async () => {
    const layout = editableNavLayout(saved);
    try {
      await save({
        ...layout,
        hidden: [...new Set([...layout.hidden, id])],
      });
      addToast(intl.formatMessage(messages.hidden, { item: name }), {
        appearance: 'info',
        autoDismiss: true,
      });
    } catch {
      addToast(intl.formatMessage(messages.failed), {
        appearance: 'error',
        autoDismiss: true,
      });
    }
  };

  return (
    <Menu>
      {/*
       * Shown when the row is pointed at or focused, and always where there
       * is no pointer to hover with.
       */}
      <MenuButton
        className={`absolute top-1/2 right-1.5 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md opacity-0 transition duration-150 group-hover:opacity-100 focus:outline-hidden focus-visible:opacity-100 focus-visible:ring-2 data-open:opacity-100 pointer-coarse:opacity-100 ${
          active
            ? 'text-on-accent hover:bg-on-accent/15 focus-visible:ring-on-accent data-open:bg-on-accent/15'
            : 'text-muted hover:bg-strong/10 hover:text-strong focus-visible:ring-accent-text data-open:bg-strong/10 data-open:text-strong'
        }`}
        aria-label={intl.formatMessage(messages.options, { item: name })}
        data-nav-menu={id}
        data-testid={`nav-item-menu-${id}`}
      >
        <EllipsisHorizontalIcon className="h-5 w-5" />
      </MenuButton>
      <MenuItems
        anchor={{ to: 'bottom start', gap: 6 }}
        transition
        className="z-50 w-56 origin-top-left rounded-md bg-surface/panel p-1 shadow-lg ring-1 ring-subtle backdrop-blur-md transition duration-100 ease-out outline-none data-closed:scale-95 data-closed:opacity-0 motion-reduce:transition-none"
      >
        <MenuItem>
          <button
            type="button"
            onClick={() => startArranging('reorder', id)}
            className={itemClass}
            data-testid="nav-item-menu-reorder"
          >
            <ArrowsUpDownIcon className="h-5 w-5 shrink-0" />
            {intl.formatMessage(messages.reorder)}
          </button>
        </MenuItem>
        <MenuItem>
          <button
            type="button"
            onClick={() => startArranging('visibility', id)}
            className={itemClass}
            data-testid="nav-item-menu-visibility"
          >
            <EyeIcon className="h-5 w-5 shrink-0" />
            {intl.formatMessage(messages.showOrHide)}
          </button>
        </MenuItem>
        {canHideNavItem(id) && (
          <>
            <div className="mx-1 my-1 border-t border-subtle" role="none" />
            <MenuItem>
              <button
                type="button"
                onClick={hide}
                className={itemClass}
                data-testid="nav-item-menu-hide"
              >
                <EyeSlashIcon className="h-5 w-5 shrink-0" />
                <span className="min-w-0 wrap-break-word">
                  {intl.formatMessage(messages.hide, { item: name })}
                </span>
              </button>
            </MenuItem>
          </>
        )}
      </MenuItems>
    </Menu>
  );
};

export default NavItemMenu;
