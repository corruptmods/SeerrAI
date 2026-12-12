import Button from '@app/components/Common/Button';
import type { NavDraft, NavEditTab } from '@app/context/NavLayoutContext';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import {
  ChevronDownIcon,
  ChevronUpIcon,
  EyeSlashIcon,
  LockClosedIcon,
} from '@heroicons/react/20/solid';
import type { NavItem } from '@server/constants/navigation';
import {
  NAV_BAR_SIZE,
  NAV_ITEMS,
  canHideNavItem,
  moveNavItem,
  splitAtNavBar,
} from '@server/constants/navigation';
import {
  cloneElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { DragPreview, useDrag, useDrop } from 'react-aria';
import { createPortal } from 'react-dom';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Layout.NavEditor', {
  title: 'Edit menu',
  views: 'What to change',
  reorder: 'Reorder',
  showOrHide: 'Show or hide',
  reorderTip: 'Drag items into the order you like, or use the arrow keys.',
  reorderPhoneTip:
    'Drag items into the order you like, or use the arrows. The first {count} you show go on the bar.',
  hideTip: 'Switch off what you don’t use.',
  hideTipOne: 'Switch off what you don’t use. {item} always stays.',
  hideTipTwo:
    'Switch off what you don’t use. {first} and {second} always stay.',
  onBar: 'On the bar',
  inMenu: 'In the menu',
  move: 'Move {item}',
  moveHelp: 'Press the up or down arrow key to move it.',
  moveUp: 'Move {item} up',
  moveDown: 'Move {item} down',
  isHidden: 'Hidden',
  alwaysShown: '{item} is always shown',
  moved: '{item} moved to place {place} of {count}.',
  hidden: '{item} hidden.',
  shown: '{item} shown.',
  reset: 'Reset',
  resetDone: 'Menu back to the usual order, with everything shown.',
});

/** A menu item the person can use. */
export interface NavEditorItem {
  id: NavItem;
  name: string;
  icon: React.ReactElement<{ className?: string }>;
}

const Position = { None: 'None', Above: 'Above', Below: 'Below' } as const;

const focusRing =
  'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-accent-text';

/* Six dots: the part of a row to drag. */
const GripIcon = ({ className }: { className?: string }) => (
  <svg
    viewBox="0 0 20 20"
    fill="currentColor"
    className={className}
    aria-hidden="true"
  >
    {[5, 10, 15].flatMap((y) =>
      [7, 13].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.5" />)
    )}
  </svg>
);

interface RowProps {
  item: NavEditorItem;
  tab: NavEditTab;
  index: number;
  count: number;
  hidden: boolean;
  phone: boolean;
  /** The item being dragged, and this row's neighbours, to skip no-op drops. */
  dragging?: NavItem;
  before?: NavItem;
  after?: NavItem;
  helpId: string;
  onDragChange: (id: NavItem | undefined) => void;
  onMove: (id: NavItem, by: 'up' | 'down', refocus: string) => void;
  onDrop: (id: NavItem, target: NavItem, side: 'before' | 'after') => void;
  onToggle: (id: NavItem) => void;
  controlRef: (key: string, control: HTMLElement | null) => void;
  rowRef: (id: NavItem, row: HTMLLIElement | null) => void;
}

/*
 * One item. Reorder: dragged by its row, or moved with its arrows (pointer)
 * or the arrow keys on its handle. Show or hide: the row is a switch.
 */
const Row = ({
  item,
  tab,
  index,
  count,
  hidden,
  phone,
  dragging,
  before,
  after,
  helpId,
  onDragChange,
  onMove,
  onDrop,
  onToggle,
  controlRef,
  rowRef,
}: RowProps) => {
  const intl = useIntl();
  const ref = useRef<HTMLLIElement>(null);
  const preview = useRef(null);
  const [hover, setHover] = useState<keyof typeof Position>(Position.None);
  const hideable = canHideNavItem(item.id);
  const reordering = tab === 'reorder';

  // Drag for mouse and touch only; keyboard and screen readers use the handle
  // and arrows.
  const { dragProps, isDragging } = useDrag({
    getItems: () => [{ 'nav-item': item.id }],
    hasDragButton: true,
    isDisabled: !reordering,
    preview,
    onDragStart: () => onDragChange(item.id),
    onDragEnd: () => onDragChange(undefined),
  });
  const { dropProps } = useDrop({
    ref,
    isDisabled: !reordering,
    onDropMove: (e) => {
      if (ref.current) {
        setHover(
          e.y < ref.current.offsetHeight / 2 ? Position.Above : Position.Below
        );
      }
    },
    onDropExit: () => setHover(Position.None),
    onDrop: async (e) => {
      const side = hover === Position.Above ? 'before' : 'after';
      setHover(Position.None);
      for (const dropped of e.items) {
        if (dropped.kind === 'text' && dropped.types.has('nav-item')) {
          onDrop((await dropped.getText('nav-item')) as NavItem, item.id, side);
        }
      }
    },
  });

  // No line where dropping would leave the item where it is.
  const line =
    !dragging ||
    dragging === item.id ||
    (hover === Position.Above && before === dragging) ||
    (hover === Position.Below && after === dragging)
      ? Position.None
      : hover;

  // The icon and name sit where they do in the menu itself.
  const icon = cloneElement(item.icon, {
    className: `shrink-0 transition-opacity duration-150 ${
      phone ? 'mr-2 h-5 w-5' : 'mr-3 h-6 w-6'
    } ${hidden ? 'text-muted opacity-60' : 'text-strong'}`,
  });
  const name = (
    <span
      className={`min-w-0 truncate transition-colors duration-150 ${
        phone ? 'text-base font-semibold' : 'text-lg leading-6 font-medium'
      } ${hidden ? 'text-muted' : 'text-strong'}`}
    >
      {item.name}
    </span>
  );
  const rowBase = `flex w-full items-center rounded-md pl-2 text-left transition-colors duration-150 ${
    phone ? 'min-h-11' : 'min-h-10'
  }`;
  const arrow = `flex items-center justify-center rounded-md text-muted hover:bg-strong/10 hover:text-strong disabled:pointer-events-none disabled:opacity-30 ${focusRing} ${
    phone ? 'h-10 w-9' : 'h-7 w-6'
  }`;
  const moveUp = intl.formatMessage(messages.moveUp, { item: item.name });
  const moveDown = intl.formatMessage(messages.moveDown, { item: item.name });
  const always = intl.formatMessage(messages.alwaysShown, {
    item: item.name,
  });

  return (
    <li
      ref={(el) => {
        ref.current = el;
        rowRef(item.id, el);
      }}
      {...dragProps}
      {...dropProps}
      data-testid={`nav-editor-${item.id}`}
      data-hidden={hidden || undefined}
      className={`relative py-0.5 ${isDragging ? 'opacity-40' : ''}`}
    >
      {line !== Position.None && (
        <div
          className={`pointer-events-none absolute right-1 left-1 z-10 h-0.5 rounded-full bg-accent-text before:absolute before:-top-[3px] before:-left-1 before:h-2 before:w-2 before:rounded-full before:border-2 before:border-accent-text before:bg-page ${
            line === Position.Above ? '-top-px' : '-bottom-px'
          }`}
          data-testid="nav-editor-drop-line"
        />
      )}
      {reordering ? (
        <div
          className={`group ${rowBase} cursor-grab pr-1 hover:bg-surface-raised/60 active:cursor-grabbing has-[[data-grip]:focus-visible]:bg-surface-raised/60 has-[[data-grip]:focus-visible]:ring-2 has-[[data-grip]:focus-visible]:ring-accent-text`}
        >
          {icon}
          {name}
          {hidden && (
            <EyeSlashIcon
              className="ml-2 h-4 w-4 shrink-0 text-muted"
              role="img"
              aria-label={intl.formatMessage(messages.isHidden)}
              title={intl.formatMessage(messages.isHidden)}
            />
          )}
          {/*
           * The arrows are for a pointer (shown on hover, and always where
           * there is none to hover with); the keyboard uses the handle.
           */}
          <span className="flex-1" />
          {/* No room taken until shown, so names keep their space. */}
          <div className="hidden shrink-0 items-center pl-1 group-focus-within:flex group-hover:flex pointer-coarse:flex">
            <button
              type="button"
              tabIndex={-1}
              ref={(el) => controlRef(`${item.id}-up`, el)}
              className={arrow}
              aria-label={moveUp}
              title={moveUp}
              disabled={index === 0}
              onClick={() => onMove(item.id, 'up', 'up')}
            >
              <ChevronUpIcon className="h-5 w-5" />
            </button>
            <button
              type="button"
              tabIndex={-1}
              ref={(el) => controlRef(`${item.id}-down`, el)}
              className={arrow}
              aria-label={moveDown}
              title={moveDown}
              disabled={index === count - 1}
              onClick={() => onMove(item.id, 'down', 'down')}
            >
              <ChevronDownIcon className="h-5 w-5" />
            </button>
          </div>
          {/* A span, as Firefox won't start a drag from a button. */}
          <span
            role="button"
            tabIndex={0}
            ref={(el) => controlRef(`${item.id}-grip`, el)}
            data-grip=""
            aria-label={intl.formatMessage(messages.move, { item: item.name })}
            aria-describedby={helpId}
            className={`flex shrink-0 items-center justify-center text-muted outline-none group-hover:text-default ${
              phone ? 'h-10 w-8' : 'h-8 w-6'
            }`}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault();
                onMove(item.id, e.key === 'ArrowUp' ? 'up' : 'down', 'grip');
              }
            }}
          >
            <GripIcon className="h-5 w-5" />
          </span>
        </div>
      ) : hideable ? (
        <button
          type="button"
          role="switch"
          aria-checked={!hidden}
          ref={(el) => controlRef(`${item.id}-show`, el)}
          className={`${rowBase} pr-2 hover:bg-surface-raised/60 ${focusRing}`}
          onClick={() => onToggle(item.id)}
          data-testid={`nav-editor-show-${item.id}`}
        >
          {icon}
          {name}
          <span
            aria-hidden="true"
            className={`relative ml-auto h-5 w-9 shrink-0 rounded-full transition-colors duration-200 ${
              hidden
                ? 'bg-surface-raised ring-1 ring-strong ring-inset'
                : 'bg-accent'
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full shadow-sm transition duration-200 motion-reduce:transition-none ${
                hidden ? 'bg-muted' : 'translate-x-4 bg-on-accent'
              }`}
            />
          </span>
        </button>
      ) : (
        <div className={`${rowBase} pr-2`}>
          {icon}
          {name}
          <span
            className="ml-auto flex h-5 w-9 shrink-0 items-center justify-center text-muted"
            role="img"
            aria-label={always}
            title={always}
          >
            <LockClosedIcon className="h-4 w-4" />
          </span>
        </div>
      )}
      <DragPreview ref={preview}>
        {() => (
          <div
            className={`flex items-center rounded-md bg-surface-raised px-2 py-2 text-strong shadow-lg ring-1 ring-strong ${
              phone ? 'w-64' : 'w-52'
            }`}
          >
            {cloneElement(item.icon, {
              className: phone ? 'mr-2 h-5 w-5' : 'mr-3 h-6 w-6',
            })}
            <span
              className={
                phone
                  ? 'text-base font-semibold'
                  : 'text-lg leading-6 font-medium'
              }
            >
              {item.name}
            </span>
          </div>
        )}
      </DragPreview>
    </li>
  );
};

interface NavEditorProps {
  /** Only the items this person can use. */
  items: NavEditorItem[];
  draft: NavDraft;
  onChange: (draft: NavDraft) => void;
  /** Reorder, or show and hide. */
  tab: NavEditTab;
  onTabChange: (tab: NavEditTab) => void;
  /** Saves the draft as the menu. */
  onSave: () => void;
  /** Drops the draft. */
  onCancel: () => void;
  saving?: boolean;
  /** In the phone menu: bigger controls, and the bar's share marked. */
  phone?: boolean;
  /**
   * Where Save and Cancel go, outside the scrolling list so they stay in
   * view. Null until that element is there; without the prop they follow the
   * list.
   */
  footer?: HTMLElement | null;
}

/*
 * The sidebar or phone menu while it is edited: one view to reorder items,
 * one to show or hide them. Changes stay in the draft until saved.
 */
const NavEditor = ({
  items,
  draft,
  onChange,
  tab,
  onTabChange,
  onSave,
  onCancel,
  saving = false,
  phone = false,
  footer,
}: NavEditorProps) => {
  const intl = useIntl();
  const groupId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [announcement, setAnnouncement] = useState('');
  const [dragging, setDragging] = useState<NavItem>();
  const controls = useRef(new Map<string, HTMLElement>());
  const rows = useRef(new Map<NavItem, HTMLLIElement>());
  // Controls to refocus after the menu changes: the first present and enabled.
  const [focusAfter, setFocusAfter] = useState<string[]>();

  const byId = new Map(items.map((item) => [item.id, item]));
  const shown = draft.order.flatMap((id) => {
    const item = byId.get(id);
    return item ? [item] : [];
  });
  // On a phone, bar items and menu items, split as the bar itself does.
  const [onBar, inMenu] = phone
    ? splitAtNavBar(shown, draft.hidden)
    : [shown, []];
  const locked = shown.filter((item) => !canHideNavItem(item.id));

  // Focus starts on the chosen view, so the keyboard is in the editor.
  useEffect(() => {
    if (root.current?.offsetParent) {
      root.current
        .querySelector<HTMLElement>('[data-view][aria-pressed="true"]')
        ?.focus({ preventScroll: true });
    }
  }, []);

  // Keyboard moves keep focus on the moved item's control, or the other arrow
  // at the top or bottom. On a phone a move between bar and menu remounts the
  // row, so a focused switch is refocused too.
  useEffect(() => {
    if (!focusAfter) {
      return;
    }
    focusAfter
      .map((key) => controls.current.get(key))
      .find((control) => control && !(control as HTMLButtonElement).disabled)
      ?.focus();
    setFocusAfter(undefined);
  }, [focusAfter, draft]);

  // Rows glide to their new places when the order changes.
  const tops = useRef(new Map<NavItem, number>());
  const lastOrder = useRef('');
  useLayoutEffect(() => {
    const base = root.current?.getBoundingClientRect().top ?? 0;
    const now = new Map<NavItem, number>();
    rows.current.forEach((row, id) => {
      now.set(id, row.getBoundingClientRect().top - base);
    });
    const order = draft.order.join();
    if (
      lastOrder.current &&
      lastOrder.current !== order &&
      !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      now.forEach((top, id) => {
        const from = tops.current.get(id);
        if (from !== undefined && from !== top) {
          rows.current
            .get(id)
            ?.animate?.(
              [
                { transform: `translateY(${from - top}px)` },
                { transform: 'translateY(0)' },
              ],
              { duration: 180, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
            );
        }
      });
    }
    lastOrder.current = order;
    tops.current = now;
  });

  const place = (id: NavItem, target: NavItem, side: 'before' | 'after') => {
    const order = moveNavItem(draft.order, id, target, side);
    onChange({ ...draft, order });
    const visible = order.filter((item) => byId.has(item));
    const name = byId.get(id)?.name;
    if (name) {
      setAnnouncement(
        intl.formatMessage(messages.moved, {
          item: name,
          place: visible.indexOf(id) + 1,
          count: visible.length,
        })
      );
    }
  };

  // Moves past the next visible item, never one outside their menu.
  const move = (id: NavItem, by: 'up' | 'down', refocus: string) => {
    const index = shown.findIndex((item) => item.id === id);
    const neighbour = shown[by === 'up' ? index - 1 : index + 1];
    if (!neighbour) {
      return;
    }
    place(id, neighbour.id, by === 'up' ? 'before' : 'after');
    setFocusAfter(
      refocus === 'grip'
        ? [`${id}-grip`]
        : [`${id}-${by}`, `${id}-${by === 'up' ? 'down' : 'up'}`]
    );
  };

  const toggle = (id: NavItem) => {
    const hiding = !draft.hidden.includes(id);
    if (controls.current.get(`${id}-show`) === document.activeElement) {
      setFocusAfter([`${id}-show`]);
    }
    onChange({
      ...draft,
      hidden: hiding
        ? [...draft.hidden, id]
        : draft.hidden.filter((item) => item !== id),
    });
    setAnnouncement(
      intl.formatMessage(hiding ? messages.hidden : messages.shown, {
        item: byId.get(id)?.name ?? id,
      })
    );
  };

  const isDefault =
    draft.hidden.length === 0 &&
    draft.order.every((id, index) => NAV_ITEMS[index] === id);

  // Rows are numbered from `start` in the whole order, so the arrows know
  // the first and last item across groups.
  const list = (items: NavEditorItem[], start: number, labelledBy?: string) => (
    <ul
      aria-label={labelledBy ? undefined : intl.formatMessage(messages.title)}
      aria-labelledby={labelledBy}
    >
      {items.map((item, index) => (
        <Row
          key={item.id}
          item={item}
          tab={tab}
          index={start + index}
          count={shown.length}
          hidden={canHideNavItem(item.id) && draft.hidden.includes(item.id)}
          phone={phone}
          dragging={dragging}
          before={shown[start + index - 1]?.id}
          after={shown[start + index + 1]?.id}
          helpId={`${groupId}-help`}
          onDragChange={setDragging}
          onMove={move}
          onDrop={place}
          onToggle={toggle}
          controlRef={(key, control) => {
            if (control) {
              controls.current.set(key, control);
            } else {
              controls.current.delete(key);
            }
          }}
          rowRef={(id, row) => {
            if (row) {
              rows.current.set(id, row);
            } else {
              rows.current.delete(id);
            }
          }}
        />
      ))}
    </ul>
  );

  const groupLabel = 'px-2 pb-1 text-xs font-medium text-muted';
  const view = (value: NavEditTab, label: string) => (
    <button
      type="button"
      data-view={value}
      aria-pressed={tab === value}
      onClick={() => onTabChange(value)}
      className={`rounded-md px-2 text-sm font-medium transition duration-150 ${focusRing} ${
        phone ? 'py-2' : 'py-1.5'
      } ${
        tab === value
          ? 'bg-surface-raised text-strong shadow-sm'
          : 'text-muted hover:text-strong'
      }`}
      data-testid={`nav-editor-view-${value}`}
    >
      {label}
    </button>
  );

  const tip =
    tab === 'reorder'
      ? phone
        ? intl.formatMessage(messages.reorderPhoneTip, { count: NAV_BAR_SIZE })
        : intl.formatMessage(messages.reorderTip)
      : locked.length === 1
        ? intl.formatMessage(messages.hideTipOne, { item: locked[0].name })
        : locked.length === 2
          ? intl.formatMessage(messages.hideTipTwo, {
              first: locked[0].name,
              second: locked[1].name,
            })
          : intl.formatMessage(messages.hideTip);

  const actions = (
    // Equal halves whatever the labels' length.
    <div className="grid grid-cols-2 gap-2" data-testid="nav-editor-actions">
      <Button
        buttonType="default"
        buttonSize={phone ? 'md' : 'sm'}
        className="w-full min-w-0"
        disabled={saving}
        onClick={onCancel}
        data-testid="nav-editor-cancel"
      >
        {intl.formatMessage(globalMessages.cancel)}
      </Button>
      <Button
        buttonType="primary"
        buttonSize={phone ? 'md' : 'sm'}
        className="w-full min-w-0"
        disabled={saving}
        onClick={onSave}
        data-testid="nav-editor-save"
      >
        {intl.formatMessage(
          saving ? globalMessages.saving : globalMessages.save
        )}
      </Button>
    </div>
  );

  return (
    // Escape anywhere in the editor cancels.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      ref={root}
      role="group"
      aria-labelledby={`${groupId}-title`}
      className="nav-editor"
      data-testid="nav-editor"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented && !saving) {
          onCancel();
        }
      }}
    >
      <div className="flex items-center justify-between gap-2 px-2">
        <h2
          id={`${groupId}-title`}
          className="text-sm font-semibold text-strong"
        >
          {intl.formatMessage(messages.title)}
        </h2>
        <button
          type="button"
          className={`-mr-1 rounded-md px-1 text-xs font-medium text-muted hover:text-strong disabled:pointer-events-none disabled:opacity-40 ${focusRing}`}
          disabled={isDefault}
          onClick={() => {
            onChange({ order: [...NAV_ITEMS], hidden: [] });
            setAnnouncement(intl.formatMessage(messages.resetDone));
          }}
          data-testid="nav-editor-reset"
        >
          {intl.formatMessage(messages.reset)}
        </button>
      </div>
      <div
        role="group"
        aria-label={intl.formatMessage(messages.views)}
        className="mt-3 grid grid-cols-2 gap-0.5 rounded-lg bg-page/60 p-0.5 ring-1 ring-subtle"
      >
        {view('reorder', intl.formatMessage(messages.reorder))}
        {view('visibility', intl.formatMessage(messages.showOrHide))}
      </div>
      <p className="mt-2.5 px-2 text-xs font-normal text-muted">{tip}</p>
      <p id={`${groupId}-help`} hidden>
        {intl.formatMessage(messages.moveHelp)}
      </p>
      <div className="mt-3">
        {phone && inMenu.length > 0 ? (
          <>
            <h3 id={`${groupId}-bar`} className={groupLabel}>
              {intl.formatMessage(messages.onBar)}
            </h3>
            {list(onBar, 0, `${groupId}-bar`)}
            <h3
              id={`${groupId}-menu`}
              className={`mt-3 border-t border-subtle pt-3 ${groupLabel}`}
            >
              {intl.formatMessage(messages.inMenu)}
            </h3>
            {list(inMenu, onBar.length, `${groupId}-menu`)}
          </>
        ) : (
          list(shown, 0)
        )}
      </div>
      {footer === undefined ? (
        <div className="mt-4">{actions}</div>
      ) : (
        footer && createPortal(actions, footer)
      )}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
};

export default NavEditor;
