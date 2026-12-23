import TitleCard from '@app/components/TitleCard';
import { NearRow, NearScreen, useNearObserver } from '@app/hooks/useNearScreen';
import globalMessages from '@app/i18n/globalMessages';
import { SCREENS_AHEAD } from '@app/utils/nearScreen';
import { cameBack, readRowScroll, saveRowScroll } from '@app/utils/pageReturn';
import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import { useSpring } from '@react-spring/web';
import debounce from 'lodash/debounce';
import { useRouter } from 'next/router';
import type { ReactNode } from 'react';
import {
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type JSX,
} from 'react';
import { useInView } from 'react-intersection-observer';
import { useIntl } from 'react-intl';

interface SliderProps {
  sliderKey: string;
  items?: JSX.Element[];
  isLoading: boolean;
  isEmpty?: boolean;
  emptyMessage?: React.ReactNode;
  placeholder?: React.ReactNode;
}

enum Direction {
  RIGHT,
  LEFT,
}

/** A card slot that tells its card when it nears the screen along the row, so upcoming cards preload. */
const Slot = ({ children }: { children: ReactNode }) => {
  const { ref, nearness } = useNearObserver();
  return (
    <div ref={ref} className="shrink-0 px-2">
      <NearScreen.Provider value={nearness}>{children}</NearScreen.Provider>
    </div>
  );
};

/**
 * A key for each card's slot: the card's own, so that one leaving the row
 * doesn't draw all those after it again. A title listed twice counts up.
 */
const slotKeys = (cards: JSX.Element[]): string[] => {
  const seen = new Map<string, number>();
  return cards.map((card, index) => {
    const key = card.key ?? `card-${index}`;
    const times = seen.get(key) ?? 0;
    seen.set(key, times + 1);
    return times ? `${key}-again-${times}` : key;
  });
};

/** A little under the narrowest card's width, with its gap. */
const CARD_WIDTH = 150;
/** Enough cards to fill the screen, with one more so the row can scroll. */
const cardsOnScreen = () => Math.ceil(window.innerWidth / CARD_WIDTH) + 1;
/** As drawn by the server, which doesn't know the screen. */
const CARDS_IN_PAGE = 10;
const nothingToWatch = () => () => undefined;

const Slider = ({
  sliderKey,
  items,
  isLoading,
  isEmpty = false,
  emptyMessage,
  placeholder = <TitleCard.Placeholder />,
}: SliderProps) => {
  const intl = useIntl();
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Cards are measured against the scroll container once the row is near.
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const setContainer = useCallback((element: HTMLDivElement | null) => {
    containerRef.current = element;
    setRoot(element);
  }, []);
  const { ref: rowRef, inView: rowNear } = useInView({
    triggerOnce: true,
    rootMargin: SCREENS_AHEAD,
    fallbackInView: true,
  });
  const row = useMemo(() => ({ root, near: rowNear }), [root, rowNear]);
  const [scrollPos, setScrollPos] = useState({ isStart: true, isEnd: false });

  const router = useRouter();
  const rowKey = `${router.asPath.split('#')[0]}:${sliderKey}`;

  // The cards on screen first, so that every row on it shows sooner; the rest
  // straight after, without holding up the page. A row put back where it was
  // scrolled needs them all.
  const hasItems = !!items?.length;
  const [showAll, setShowAll] = useState(
    () => cameBack() && readRowScroll(rowKey) !== undefined
  );
  useEffect(() => {
    if (hasItems) {
      startTransition(() => setShowAll(true));
    }
  }, [hasItems]);
  // A page sent with its cards starts as the server drew it.
  const started = useSyncExternalStore(
    nothingToWatch,
    () => true,
    () => false
  );
  const cards =
    !hasItems || (started && showAll)
      ? items
      : items.slice(0, started ? cardsOnScreen() : CARDS_IN_PAGE);

  // The parent passes a new items array each render; only the count (and
  // placeholders) affect the arrows. Measuring forces layout, so only re-measure
  // when those change.
  const itemCount = cards?.length ?? 0;
  const keys = slotKeys(cards ?? []);

  const handleScroll = useCallback(() => {
    const margin = 5;
    const scrollWidth = containerRef.current?.scrollWidth ?? 0;
    const clientWidth =
      containerRef.current?.getBoundingClientRect().width ?? 0;
    const scrollPosition = containerRef.current?.scrollLeft ?? 0;

    let next: { isStart: boolean; isEnd: boolean };
    if (itemCount === 0) {
      next = { isStart: true, isEnd: true };
    } else if (clientWidth >= scrollWidth) {
      next = { isStart: true, isEnd: true };
    } else if (scrollPosition >= scrollWidth - clientWidth - margin) {
      next = { isStart: false, isEnd: true };
    } else if (scrollPosition > margin) {
      next = { isStart: false, isEnd: false };
    } else {
      next = { isStart: true, isEnd: false };
    }

    // Keep the same object when unchanged, to avoid a re-render.
    setScrollPos((current) =>
      current.isStart === next.isStart && current.isEnd === next.isEnd
        ? current
        : next
    );
  }, [itemCount]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const debouncedScroll = useCallback(
    debounce(() => handleScroll(), 50),
    [handleScroll]
  );

  // Cancel a pending measurement on unmount.
  useEffect(() => () => debouncedScroll.cancel(), [debouncedScroll]);

  useEffect(() => {
    const handleResize = () => {
      debouncedScroll();
    };

    window.addEventListener('resize', handleResize, { passive: true });

    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, [debouncedScroll]);

  // Loading toggles placeholders, which changes the width.
  useEffect(() => {
    handleScroll();
  }, [handleScroll, isLoading]);

  // Sideways scroll, kept per page and row for this tab: going back to the
  // page puts the row where it was. A fresh visit starts at the beginning.
  const returnX = useRef<number | undefined>(undefined);
  // Where it was last put, to tell its own scroll events from the person's.
  const placedX = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    returnX.current = cameBack() ? readRowScroll(rowKey) : undefined;
    if (returnX.current === undefined) {
      saveRowScroll(rowKey, 0);
    }
  }, [rowKey]);
  // Before paint, as soon as there are cards; rows load as they near the
  // screen. Only sideways, so the page's own scroll is left alone.
  useLayoutEffect(() => {
    const x = returnX.current;
    const container = containerRef.current;
    if (x === undefined || !container || itemCount === 0) {
      return;
    }
    container.scrollLeft = x;
    placedX.current = container.scrollLeft;
    // Done once there; until then, cards still to come may make the room.
    if (container.scrollLeft >= x - 1) {
      returnX.current = undefined;
    }
  }, [rowKey, itemCount, isLoading, root]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const debouncedSave = useCallback(
    debounce((x: number) => saveRowScroll(rowKey, x), 150),
    [rowKey]
  );
  useEffect(() => () => debouncedSave.flush(), [debouncedSave]);

  const onScroll = () => {
    debouncedScroll();
    const x = containerRef.current?.scrollLeft ?? 0;
    if (returnX.current !== undefined) {
      // The person scrolled before it was back in place: leave it to them.
      if (Math.abs(x - (placedX.current ?? 0)) <= 1) {
        return;
      }
      returnX.current = undefined;
    }
    debouncedSave(x);
  };

  const [, setX] = useSpring(() => ({
    from: { x: 0 },
    to: { x: 0 },
  }));

  const slide = async (direction: Direction) => {
    const clientWidth =
      containerRef.current?.getBoundingClientRect().width ?? 0;
    const cardWidth =
      containerRef.current?.firstElementChild?.getBoundingClientRect().width ??
      0;
    const scrollPosition = containerRef.current?.scrollLeft ?? 0;
    const visibleItems = Math.floor(clientWidth / cardWidth);
    const scrollOffset = scrollPosition % cardWidth;

    if (direction === Direction.LEFT) {
      const newX = Math.max(
        scrollPosition - scrollOffset - visibleItems * cardWidth,
        0
      );
      await setX.start({
        from: { x: scrollPosition },
        to: { x: newX },
        onChange: (results) => {
          if (containerRef.current) {
            containerRef.current.scrollLeft = results.value.x;
          }
        },
        reset: true,
        config: { friction: 60, tension: 500, velocity: 20 },
      })[0];

      if (newX === 0) {
        setScrollPos({ isStart: true, isEnd: false });
      } else {
        setScrollPos({ isStart: false, isEnd: false });
      }
    } else if (direction === Direction.RIGHT) {
      const newX = Math.min(
        scrollPosition - scrollOffset + visibleItems * cardWidth,
        (containerRef.current?.scrollWidth ?? 0) - clientWidth
      );
      await setX.start({
        from: { x: scrollPosition },
        to: { x: newX },
        onChange: (results) => {
          if (containerRef.current) {
            containerRef.current.scrollLeft = results.value.x;
          }
        },
        reset: true,
        config: { friction: 60, tension: 500, velocity: 20 },
      })[0];

      if (newX >= (containerRef.current?.scrollWidth ?? 0) - clientWidth) {
        setScrollPos({ isStart: false, isEnd: true });
      } else {
        setScrollPos({ isStart: false, isEnd: false });
      }
    }
  };

  return (
    <div
      className="relative"
      data-testid="media-slider"
      data-seerr="slider"
      ref={rowRef}
    >
      <div className="absolute right-0 -mt-10 flex text-muted">
        <button
          className={`${
            scrollPos.isStart ? 'text-gray-800' : 'hover:text-strong'
          }`}
          onClick={() => slide(Direction.LEFT)}
          disabled={scrollPos.isStart}
          type="button"
          aria-label={intl.formatMessage(globalMessages.previous)}
        >
          <ChevronLeftIcon className="h-6 w-6" />
        </button>
        <button
          className={`${
            scrollPos.isEnd ? 'text-gray-800' : 'hover:text-strong'
          }`}
          onClick={() => slide(Direction.RIGHT)}
          disabled={scrollPos.isEnd}
          type="button"
          aria-label={intl.formatMessage(globalMessages.next)}
        >
          <ChevronRightIcon className="h-6 w-6" />
        </button>
      </div>
      <div
        className="relative -my-2 -mr-4 -ml-4 hide-scrollbar flex overflow-x-scroll overflow-y-auto overscroll-x-contain px-2 py-2 whitespace-nowrap"
        ref={setContainer}
        onScroll={onScroll}
      >
        <NearRow.Provider value={row}>
          {cards?.map((item, index) => (
            <Slot key={keys[index]}>{item}</Slot>
          ))}
        </NearRow.Provider>
        {isLoading &&
          [...Array(10)].map((_item, i) => (
            <div key={`placeholder-${i}`} className="shrink-0 px-2">
              {placeholder}
            </div>
          ))}
        {isEmpty && (
          <div className="mt-16 mb-16 w-full text-center font-medium text-muted">
            {emptyMessage
              ? emptyMessage
              : intl.formatMessage(globalMessages.noresults)}
          </div>
        )}
      </div>
    </div>
  );
};

export default Slider;
