/* eslint-disable jsx-a11y/click-events-have-key-events */
import { useLockBodyScroll } from '@app/hooks/useLockBodyScroll';
import useSheetDrag from '@app/hooks/useSheetDrag';
import globalMessages from '@app/i18n/globalMessages';
import { Transition, TransitionChild } from '@headlessui/react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { Fragment, useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { useIntl } from 'react-intl';

interface SlideOverProps {
  show?: boolean;
  title: React.ReactNode;
  subText?: string;
  onClose: () => void;
  children: React.ReactNode;
  /** Fixed below the scrolling content, such as a message box. */
  footer?: React.ReactNode;
}

const SlideOver = ({
  show = false,
  title,
  subText,
  onClose,
  children,
  footer,
}: SlideOverProps) => {
  const intl = useIntl();
  const [isMounted, setIsMounted] = useState(false);
  const slideoverRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const drag = useSheetDrag(sheetRef, onClose);
  useLockBodyScroll(show);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // The keyboard moves into the panel, so Escape closes it. After a moment:
  // a menu that opened it first gives the focus back to its own button.
  useEffect(() => {
    if (!show || !isMounted) {
      return;
    }
    const timer = setTimeout(() => {
      const panel = slideoverRef.current;
      if (panel && !panel.contains(document.activeElement)) {
        panel.focus({ preventScroll: true });
      }
    }, 100);
    return () => clearTimeout(timer);
  }, [show, isMounted]);

  if (!isMounted) {
    return null;
  }

  return ReactDOM.createPortal(
    <Transition as={Fragment} show={show} appear>
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        className="sheet-overlay fixed inset-0 z-50 overflow-hidden"
        onClick={() => onClose()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            onClose();
          }
        }}
      >
        <div className="absolute inset-0 overflow-hidden">
          <section className="absolute inset-y-0 right-0 flex max-w-full">
            <TransitionChild
              as="div"
              ref={sheetRef}
              className="sheet sheet-side flex"
            >
              {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
              <div
                className="slideover relative w-screen outline-none sm:max-w-md sm:px-3"
                ref={slideoverRef}
                tabIndex={-1}
                onClick={(e) => e.stopPropagation()}
              >
                <div
                  className="flex h-full flex-col rounded-t-3xl bg-surface/panel pb-[env(safe-area-inset-bottom)] shadow-xl ring-1 ring-subtle backdrop-blur-sm sm:rounded-2xl sm:pb-0"
                  data-seerr="slide-over"
                >
                  <div className="sheet-grab" aria-hidden="true" {...drag} />
                  <header
                    className="sheet-heading space-y-1 border-b border-subtle px-4 pt-1 pb-4 sm:pt-4"
                    {...drag}
                  >
                    <div className="space-x-3 flex items-center justify-between">
                      <h2 className="text-overseerr text-2xl leading-7 font-bold">
                        {title}
                      </h2>
                      <div className="flex h-7 items-center">
                        <button
                          aria-label={intl.formatMessage(globalMessages.close)}
                          className="text-gray-200 transition duration-150 ease-in-out hover:text-strong"
                          onClick={() => onClose()}
                        >
                          <XMarkIcon className="h-6 w-6" />
                        </button>
                      </div>
                    </div>
                    {subText && (
                      <div>
                        <p className="leading-5 font-semibold text-default">
                          {subText}
                        </p>
                      </div>
                    )}
                  </header>
                  <div className="hide-scrollbar flex flex-1 flex-col overflow-y-auto">
                    <div className="flex-1 px-4 py-6 text-strong">
                      {children}
                    </div>
                  </div>
                  {footer && (
                    <div className="border-t border-subtle px-4 py-3">
                      {footer}
                    </div>
                  )}
                </div>
              </div>
            </TransitionChild>
          </section>
        </div>
      </div>
    </Transition>,
    document.body
  );
};

export default SlideOver;
