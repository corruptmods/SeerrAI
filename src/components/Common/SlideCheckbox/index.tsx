type SlideCheckboxProps = {
  onClick: () => void;
  checked?: boolean;
  /** Accessible name. */
  label?: string;
};

const SlideCheckbox = ({
  onClick,
  checked = false,
  label,
}: SlideCheckboxProps) => {
  return (
    <span
      role="checkbox"
      tabIndex={0}
      aria-checked={checked}
      aria-label={label}
      onClick={() => {
        onClick();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
      className={`relative inline-flex h-6 w-10 shrink-0 cursor-pointer rounded-full transition-colors duration-150 ease-in-out focus:outline-hidden focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 focus-visible:ring-offset-page ${
        checked ? 'bg-accent' : 'bg-gray-600'
      }`}
    >
      <span
        aria-hidden="true"
        className={`${
          checked ? 'translate-x-[19px]' : 'translate-x-[3px]'
        } absolute top-[3px] left-0 h-[18px] w-[18px] rounded-full bg-white transition-transform duration-150 ease-in-out`}
      />
    </span>
  );
};

export default SlideCheckbox;
