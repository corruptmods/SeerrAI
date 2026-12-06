import { withProperties } from '@app/utils/typeHelpers';
import {
  Menu,
  MenuButton,
  MenuItem,
  MenuItems,
  Transition,
} from '@headlessui/react';
import { ChevronDownIcon } from '@heroicons/react/24/solid';
import {
  Fragment,
  useRef,
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
} from 'react';

interface DropdownItemProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  buttonType?: 'primary' | 'ghost';
}

const DropdownItem = ({
  children,
  buttonType = 'primary',
  ...props
}: DropdownItemProps) => {
  return (
    <MenuItem>
      <a
        className={[
          'button-md menu-item flex cursor-pointer items-center rounded-sm px-4 py-2 text-sm leading-5 focus:outline-hidden',
          buttonType === 'ghost'
            ? 'bg-transparent from-indigo-600 to-purple-600 text-strong hover:bg-linear-to-br/srgb hover:text-on-accent focus:border-gray-500'
            : 'bg-accent text-on-accent hover:bg-accent-hover focus:border-indigo-700',
        ].join(' ')}
        {...props}
      >
        {children}
      </a>
    </MenuItem>
  );
};

type DropdownItemsProps = HTMLAttributes<HTMLDivElement> & {
  dropdownType: 'primary' | 'ghost';
};

const DropdownItems = ({
  children,
  className,
  dropdownType,
  ...props
}: DropdownItemsProps) => {
  return (
    <Transition
      as={Fragment}
      enter="transition ease-out duration-100"
      enterFrom="opacity-0 scale-95"
      enterTo="opacity-100 scale-100"
      leave="transition ease-in duration-75"
      leaveFrom="opacity-100 scale-100"
      leaveTo="opacity-0 scale-95"
    >
      <MenuItems
        className={[
          'absolute right-0 z-40 mt-2 -mr-1 w-56 origin-top-right rounded-md p-1 shadow-lg',
          dropdownType === 'ghost'
            ? 'border border-gray-700 bg-gray-800/80 backdrop-blur-sm'
            : 'bg-accent',
          className,
        ].join(' ')}
        {...props}
      >
        <div className="py-1">{children}</div>
      </MenuItems>
    </Transition>
  );
};

interface DropdownProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  text: React.ReactNode;
  dropdownIcon?: React.ReactNode;
  buttonType?: 'primary' | 'ghost';
}

const Dropdown = ({
  text,
  children,
  dropdownIcon,
  className,
  buttonType = 'primary',
  ...props
}: DropdownProps) => {
  const buttonRef = useRef<HTMLButtonElement>(null);

  return (
    <Menu as="div" className="relative z-10">
      <MenuButton
        type="button"
        className={[
          'button-md space-x-2 inline-flex h-full items-center rounded-md border px-4 py-2 text-sm leading-5 font-medium transition duration-150 ease-in-out hover:z-20 focus:z-20 focus:outline-hidden',
          buttonType === 'ghost'
            ? 'border-strong bg-transparent text-strong hover:border-gray-200 focus:border-gray-100 active:border-gray-100'
            : `focus:ring-blue border-accent-hover bg-accent/accent-fill text-on-accent hover:border-accent-hover hover:bg-accent active:border-indigo-700 active:bg-indigo-700`,
          className,
        ].join(' ')}
        ref={buttonRef}
        disabled={!children}
        {...props}
      >
        <span>{text}</span>
        {children && (dropdownIcon ? dropdownIcon : <ChevronDownIcon />)}
      </MenuButton>
      {children && (
        <DropdownItems dropdownType={buttonType}>{children}</DropdownItems>
      )}
    </Menu>
  );
};
export default withProperties(Dropdown, {
  Item: DropdownItem,
  Items: DropdownItems,
});
