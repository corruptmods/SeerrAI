import defineMessages from '@app/utils/defineMessages';
import { ChevronDownIcon } from '@heroicons/react/24/outline';
import { useState, type ReactNode } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.TitlePage.MoreFacts', {
  more: 'Show more details',
  less: 'Show fewer details',
});

/** The details seldom looked up, at the end of a title's side panel. */
const MoreFacts = ({ children }: { children: ReactNode }) => {
  const intl = useIntl();
  const [open, setOpen] = useState(false);

  return (
    <>
      {open && children}
      <button
        type="button"
        className="flex w-full cursor-pointer items-center justify-center gap-1.5 border-b border-subtle px-4 py-2 font-medium text-accent-soft transition hover:bg-surface-raised light:text-accent-text"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {intl.formatMessage(open ? messages.less : messages.more)}
        <ChevronDownIcon className={`h-4 w-4 ${open ? 'rotate-180' : ''}`} />
      </button>
    </>
  );
};

export default MoreFacts;
