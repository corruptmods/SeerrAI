import type { ButtonType } from '@app/components/Common/Button';
import Button from '@app/components/Common/Button';
import CachedImage from '@app/components/Common/CachedImage';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import useClickOutside from '@app/hooks/useClickOutside';
import useDialogFocus from '@app/hooks/useDialogFocus';
import { useLockBodyScroll } from '@app/hooks/useLockBodyScroll';
import useSheetDrag from '@app/hooks/useSheetDrag';
import globalMessages from '@app/i18n/globalMessages';
import { Transition, TransitionChild } from '@headlessui/react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import type { MouseEvent } from 'react';
import React, { Fragment, useEffect, useId, useRef } from 'react';
import ReactDOM from 'react-dom';
import { useIntl } from 'react-intl';

interface ModalProps {
  title?: string;
  subTitle?: string;
  onCancel?: (e?: MouseEvent<HTMLElement>) => void;
  onOk?: (e?: MouseEvent<HTMLButtonElement>) => void;
  onSecondary?: (e?: MouseEvent<HTMLButtonElement>) => void;
  onTertiary?: (e?: MouseEvent<HTMLButtonElement>) => void;
  cancelText?: string;
  okText?: string;
  secondaryText?: string;
  tertiaryText?: string;
  okDisabled?: boolean;
  cancelButtonType?: ButtonType;
  okButtonType?: ButtonType;
  secondaryButtonType?: ButtonType;
  secondaryDisabled?: boolean;
  tertiaryDisabled?: boolean;
  tertiaryButtonType?: ButtonType;
  okButtonProps?: React.ButtonHTMLAttributes<HTMLButtonElement>;
  cancelButtonProps?: React.ButtonHTMLAttributes<HTMLButtonElement>;
  secondaryButtonProps?: React.ButtonHTMLAttributes<HTMLButtonElement>;
  tertiaryButtonProps?: React.ButtonHTMLAttributes<HTMLButtonElement>;
  disableScrollLock?: boolean;
  backgroundClickable?: boolean;
  loading?: boolean;
  backdrop?: string;
  children?: React.ReactNode;
  dialogClass?: string;
  /** A corner X that cancels, so a long dialog closes without scrolling. */
  showCloseButton?: boolean;
}

const Modal = React.forwardRef<HTMLDivElement, ModalProps>(
  (
    {
      title,
      subTitle,
      onCancel,
      onOk,
      cancelText,
      okText,
      okDisabled = false,
      cancelButtonType = 'default',
      okButtonType = 'primary',
      children,
      disableScrollLock,
      backgroundClickable = true,
      secondaryButtonType = 'default',
      secondaryDisabled = false,
      onSecondary,
      secondaryText,
      tertiaryButtonType = 'default',
      tertiaryDisabled = false,
      tertiaryText,
      loading = false,
      onTertiary,
      backdrop,
      dialogClass,
      showCloseButton = false,
      okButtonProps,
      cancelButtonProps,
      secondaryButtonProps,
      tertiaryButtonProps,
    },
    parentRef
  ) => {
    const intl = useIntl();
    const modalRef = useRef<HTMLDivElement>(null);
    // Latest value for the outside-click and Escape handlers.
    const backgroundClickableRef = useRef(backgroundClickable);
    useEffect(() => {
      backgroundClickableRef.current = backgroundClickable;
    }, [backgroundClickable]);
    useClickOutside(modalRef, () => {
      if (onCancel && backgroundClickableRef.current) {
        onCancel();
      }
    });
    useLockBodyScroll(true, disableScrollLock);
    // Escape acts as a click outside; a dialog that ignores stray clicks
    // (unsaved work) ignores Escape too.
    useDialogFocus(modalRef, {
      onEscape: () => {
        if (onCancel && backgroundClickableRef.current) {
          onCancel();
        }
      },
      ready: !loading,
    });
    // Dragged down on a phone: again as a click outside.
    const draggable = !!onCancel && backgroundClickable;
    const drag = useSheetDrag(
      modalRef,
      draggable ? () => onCancel() : undefined
    );
    const titleId = useId();
    const subTitleId = useId();

    return ReactDOM.createPortal(
      <TransitionChild
        as="div"
        className="sheet-overlay fixed top-0 right-0 bottom-0 left-0 z-50 flex h-full w-full items-end justify-center overflow-hidden sm:items-center"
        ref={parentRef}
      >
        <Transition
          appear
          as={Fragment}
          enter="transition duration-300"
          enterFrom="opacity-0 scale-75"
          enterTo="opacity-100 scale-100"
          leave="transition-opacity duration-300"
          leaveFrom="opacity-100"
          leaveTo="opacity-0"
          show={loading}
        >
          <div className="absolute inset-0 flex items-center justify-center">
            <LoadingSpinner />
          </div>
        </Transition>
        <Transition
          className={`sheet sheet-middle relative hide-scrollbar inline-block w-full overflow-auto rounded-t-3xl bg-surface px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] text-left align-bottom shadow-xl ring-1 ring-subtle focus:outline-hidden sm:my-8 sm:max-w-3xl sm:rounded-2xl sm:pt-4 sm:pb-4 sm:align-middle ${draggable ? '' : 'pt-4'} ${dialogClass ?? ''}`}
          role="dialog"
          data-seerr="modal"
          aria-modal="true"
          aria-labelledby={title ? titleId : subTitle ? subTitleId : undefined}
          aria-describedby={title && subTitle ? subTitleId : undefined}
          tabIndex={-1}
          style={{
            maxHeight: 'calc(100% - env(safe-area-inset-top) * 2 - 1.5rem)',
          }}
          appear
          as="div"
          show={!loading}
          ref={modalRef}
        >
          {draggable && (
            <div
              className="sheet-grab sticky top-0 z-20 -mx-4"
              aria-hidden="true"
              {...drag}
            />
          )}
          {/*
            Sticky in a zero-height strip at the top of the scrolling panel,
            so the X stays in reach.
          */}
          {showCloseButton && onCancel && (
            <div className="sticky top-0 z-20 flex h-0 justify-end">
              <button
                type="button"
                onClick={onCancel}
                aria-label={intl.formatMessage(globalMessages.close)}
                className="-mt-1 -mr-1 h-8 w-8 rounded-md bg-surface/panel p-1 text-muted transition duration-150 hover:text-strong focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              >
                <XMarkIcon className="h-6 w-6" />
              </button>
            </div>
          )}
          {backdrop && (
            <div className="absolute top-0 right-0 left-0 z-0 h-64 max-h-full w-full">
              <CachedImage
                type="tmdb"
                alt=""
                src={backdrop}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                fill
                priority
                // The dialog is at most 48rem wide.
                sizes="(min-width: 640px) 768px, 100vw"
              />
              {/* Fades into the dialog's colour in either theme. */}
              <div
                className="absolute inset-0"
                style={{
                  backgroundImage:
                    'linear-gradient(180deg, rgb(var(--surface) / 0.75) 0%, rgb(var(--surface)) 100%)',
                }}
              />
            </div>
          )}
          <div
            className={`relative -mx-4 overflow-x-hidden px-4 pt-0.5 sm:flex sm:items-center ${draggable ? 'sheet-heading' : ''}`}
            {...drag}
          >
            <div
              className={`mt-3 min-w-0 text-center text-strong sm:mt-0 sm:text-left ${
                showCloseButton ? 'px-8 sm:pr-10 sm:pl-0' : ''
              }`}
            >
              {(title || subTitle) && (
                <div className="space-y-1 flex flex-col">
                  {title && (
                    <span
                      className="text-overseerr pb-0.5 text-2xl leading-7 font-bold wrap-break-word"
                      id={titleId}
                      data-testid="modal-title"
                    >
                      {title}
                    </span>
                  )}
                  {subTitle && (
                    <span
                      className="text-lg leading-6 font-semibold wrap-break-word text-gray-200"
                      id={subTitleId}
                      data-testid="modal-title"
                    >
                      {subTitle}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
          {children && (
            <div
              className={`relative mt-4 text-sm leading-5 text-default ${
                !(onCancel || onOk || onSecondary || onTertiary) ? 'mb-3' : ''
              }`}
            >
              {children}
            </div>
          )}
          {(onCancel || onOk || onSecondary || onTertiary) && (
            <div className="relative mt-5 flex flex-row-reverse justify-center sm:mt-4 sm:justify-start">
              {typeof onOk === 'function' && (
                <Button
                  buttonType={okButtonType}
                  onClick={onOk}
                  className="ml-3"
                  disabled={okDisabled}
                  data-testid="modal-ok-button"
                  {...okButtonProps}
                >
                  {okText ? okText : 'Ok'}
                </Button>
              )}
              {typeof onSecondary === 'function' && secondaryText && (
                <Button
                  buttonType={secondaryButtonType}
                  onClick={onSecondary}
                  className="ml-3"
                  disabled={secondaryDisabled}
                  data-testid="modal-secondary-button"
                  {...secondaryButtonProps}
                >
                  {secondaryText}
                </Button>
              )}
              {typeof onTertiary === 'function' && tertiaryText && (
                <Button
                  buttonType={tertiaryButtonType}
                  onClick={onTertiary}
                  className="ml-3"
                  disabled={tertiaryDisabled}
                  {...tertiaryButtonProps}
                >
                  {tertiaryText}
                </Button>
              )}
              {typeof onCancel === 'function' && (
                <Button
                  buttonType={cancelButtonType}
                  onClick={onCancel}
                  className="ml-3 sm:ml-0"
                  data-testid="modal-cancel-button"
                  {...cancelButtonProps}
                >
                  {cancelText
                    ? cancelText
                    : intl.formatMessage(globalMessages.cancel)}
                </Button>
              )}
            </div>
          )}
        </Transition>
      </TransitionChild>,
      document.body
    );
  }
);

Modal.displayName = 'Modal';

export default Modal;
