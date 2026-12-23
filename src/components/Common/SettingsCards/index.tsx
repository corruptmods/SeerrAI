import {
  Disclosure,
  DisclosureButton,
  DisclosurePanel,
  Radio,
  RadioGroup,
} from '@headlessui/react';
import { ChevronRightIcon } from '@heroicons/react/24/outline';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useEffect, useRef } from 'react';

/*
 * The parts a settings page is built from: a titled card of rows, and the
 * kinds of rows. Plain `form-row`s sit in the card as they are; the looks are
 * under "Settings pages" in globals.css.
 */

interface SettingsGroupProps {
  title?: ReactNode;
  description?: ReactNode;
  /** Beside the title, such as an Add button. */
  action?: ReactNode;
  children: ReactNode;
}

/** A titled card; its children are its rows. */
export const SettingsGroup = ({
  title,
  description,
  action,
  children,
}: SettingsGroupProps) => (
  <section className="settings-group">
    {(title || action) && (
      <div className="settings-group-header">
        <div className="min-w-0">
          {title && <h4 className="settings-group-title">{title}</h4>}
          {description && (
            <p className="settings-group-description">{description}</p>
          )}
        </div>
        {action}
      </div>
    )}
    <div className="settings-card">{children}</div>
  </section>
);

interface SettingsRowProps {
  title: ReactNode;
  description?: ReactNode;
  /** A logo or avatar before the title. */
  icon?: ReactNode;
  /** The row's control or state, at its end. */
  children?: ReactNode;
}

const RowText = ({
  title,
  description,
}: Pick<SettingsRowProps, 'title' | 'description'>) => (
  <span className="settings-row-text">
    <span className="settings-row-title">{title}</span>
    {description && (
      <span className="settings-row-description">{description}</span>
    )}
  </span>
);

/** A row that shows something, with its control or state at the end. */
export const SettingsRow = ({
  title,
  description,
  icon,
  children,
}: SettingsRowProps) => (
  <div className="settings-row">
    {icon}
    <RowText title={title} description={description} />
    {children && <div className="settings-row-end">{children}</div>}
  </div>
);

interface SettingsLinkRowProps extends SettingsRowProps {
  href?: string;
  onClick?: () => void;
}

/** A row that opens a page or a window. */
export const SettingsLinkRow = ({
  title,
  description,
  icon,
  children,
  href,
  onClick,
}: SettingsLinkRowProps) => {
  const content = (
    <>
      {icon}
      <RowText title={title} description={description} />
      {children && <span className="settings-row-end">{children}</span>}
      <ChevronRightIcon className="settings-row-chevron" aria-hidden="true" />
    </>
  );
  return href ? (
    <Link href={href} className="settings-row settings-row-open">
      {content}
    </Link>
  ) : (
    <button
      type="button"
      onClick={onClick}
      className="settings-row settings-row-open"
    >
      {content}
    </button>
  );
};

interface SettingsMoreProps extends SettingsRowProps {
  /** A field inside has an error: the row opens so it can be seen. */
  invalid?: boolean;
  /** Has its own card or list inside, so no rows are drawn around it. */
  plain?: boolean;
  /**
   * Always shown at the end, outside the part that opens, instead of the
   * arrow. OpenRowEnd shows something with an arrow.
   */
  end?: ReactNode;
}

/** A row that opens in place, for what is seldom changed. */
export const SettingsMore = ({
  title,
  description,
  icon,
  end,
  invalid,
  plain,
  children,
}: SettingsMoreProps) => {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (invalid && button.current?.getAttribute('aria-expanded') === 'false') {
      button.current.click();
    }
  }, [invalid]);

  return (
    <Disclosure as="div" className="settings-more">
      {({ open }) => (
        <>
          <div className="flex items-center">
            <DisclosureButton
              ref={button}
              className="settings-row settings-row-open"
            >
              {icon}
              <RowText title={title} description={description} />
              {!end && (
                <ChevronRightIcon
                  className={`settings-row-chevron ${open || invalid ? 'rotate-90' : ''}`}
                  aria-hidden="true"
                />
              )}
            </DisclosureButton>
            {end && <div className="settings-row-end pr-4">{end}</div>}
          </div>
          {/* Stays mounted while closed, so the form still submits it. */}
          <DisclosurePanel
            static
            className={
              // Stays in view until its error is put right.
              open || invalid
                ? plain
                  ? 'settings-more-plain'
                  : 'settings-more-rows'
                : 'hidden'
            }
          >
            {children}
          </DisclosurePanel>
        </>
      )}
    </Disclosure>
  );
};

/** Things that could be added, two to a line. */
export const SettingsTiles = ({
  title,
  children,
}: {
  title: ReactNode;
  children: ReactNode;
}) => (
  <section className="settings-group">
    <div className="settings-group-header">
      <h4 className="settings-group-title">{title}</h4>
    </div>
    <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">{children}</div>
  </section>
);

export const SettingsTile = ({
  title,
  description,
  icon,
  children,
}: SettingsRowProps) => (
  <div className="settings-tile">
    {icon}
    <RowText title={title} description={description} />
    {children}
  </div>
);

interface Choice<T extends string> {
  value: T;
  label: ReactNode;
  description?: ReactNode;
}

interface SettingsChoicesProps<T extends string> {
  /** Accessible name. */
  label: string;
  choices: Choice<T>[];
  value: T | undefined;
  disabled?: boolean;
  onChange: (value: T) => void;
}

/** A few short choices side by side, for the end of a row. */
export const SettingsSwitcher = <T extends string>({
  label,
  choices,
  value,
  disabled,
  onChange,
}: SettingsChoicesProps<T>) => (
  <RadioGroup
    value={value ?? null}
    onChange={(next: T | null) => next && onChange(next)}
    disabled={disabled}
    aria-label={label}
    className="flex max-w-full flex-none flex-wrap rounded-lg bg-field/70 p-0.5"
  >
    {choices.map((choice) => (
      <Radio
        key={choice.value}
        value={choice.value}
        className="cursor-pointer rounded-md px-2.5 py-1 text-[0.8125rem] whitespace-nowrap text-muted transition-colors focus:outline-hidden data-checked:bg-surface-raised data-checked:text-strong data-disabled:cursor-not-allowed data-disabled:opacity-50 data-focus:ring-2 data-focus:ring-indigo-500"
      >
        {choice.label}
      </Radio>
    ))}
  </RadioGroup>
);

/** Choices as cards, each saying what it means. */
export const SettingsPicker = <T extends string>({
  label,
  choices,
  value,
  disabled,
  onChange,
}: SettingsChoicesProps<T>) => (
  <RadioGroup
    value={value ?? null}
    onChange={(next: T | null) => next && onChange(next)}
    disabled={disabled}
    aria-label={label}
    className="grid grid-cols-2 gap-2.5 md:grid-cols-4"
  >
    {choices.map((choice) => (
      <Radio
        key={choice.value}
        value={choice.value}
        className="cursor-pointer rounded-xl border border-subtle px-3.5 py-3 transition-colors hover:border-strong focus:outline-hidden data-checked:border-accent data-checked:bg-accent/12 data-disabled:cursor-not-allowed data-disabled:opacity-60 data-focus:ring-2 data-focus:ring-indigo-500"
      >
        <span className="block font-semibold text-strong">{choice.label}</span>
        {choice.description && (
          <span className="mt-0.5 block text-[0.8125rem] text-muted">
            {choice.description}
          </span>
        )}
      </Radio>
    ))}
  </RadioGroup>
);

/** A coloured dot and a word: how something is doing. */
export const SettingsState = ({
  tone,
  children,
}: {
  tone: 'good' | 'warning' | 'bad' | 'off';
  children: ReactNode;
}) => (
  <span
    className={`flex items-center gap-1.5 text-[0.8125rem] whitespace-nowrap ${
      {
        good: 'text-success-text',
        warning: 'text-warning-text',
        bad: 'text-danger-text',
        off: 'text-gray-500 light:text-muted',
      }[tone]
    }`}
  >
    {tone !== 'off' && (
      <span
        className="h-2 w-2 flex-none rounded-full bg-current"
        aria-hidden="true"
      />
    )}
    {children}
  </span>
);
