import Tag from '@app/components/Common/Tag';
import defineMessages from '@app/utils/defineMessages';
import Link from 'next/link';
import { useState } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.TitlePage.Keywords', {
  more: '+{count} more',
  less: 'Show less',
});

/** Shown before "more": on a phone, and on anything wider. */
const PHONE = 4;
const WIDE = 6;

/** A title's TMDB keywords, the first few until the rest are asked for. */
const Keywords = ({
  keywords,
  path,
}: {
  keywords: { id: number; name: string }[];
  path: '/discover/movies' | '/discover/tv';
}) => {
  const intl = useIntl();
  const [all, setAll] = useState(false);

  if (!keywords.length) {
    return null;
  }

  const toggle = (className: string, count: number) =>
    count > 0 && (
      <button
        type="button"
        className={`cursor-pointer px-2 py-1 text-sm text-accent-soft hover:underline light:text-accent-text ${className}`}
        aria-expanded={all}
        onClick={() => setAll(!all)}
      >
        {all
          ? intl.formatMessage(messages.less)
          : intl.formatMessage(messages.more, { count })}
      </button>
    );

  return (
    <div className="mt-6 mb-2 flex flex-wrap gap-2">
      {keywords.map((keyword, i) => (
        <Link
          href={`${path}?keywords=${keyword.id}`}
          key={`keyword-id-${keyword.id}`}
          className={
            all || i < PHONE
              ? 'inline-flex'
              : i < WIDE
                ? 'hidden sm:inline-flex'
                : 'hidden'
          }
        >
          <Tag>{keyword.name}</Tag>
        </Link>
      ))}
      {toggle('sm:hidden', keywords.length - PHONE)}
      {toggle('max-sm:hidden', keywords.length - WIDE)}
    </div>
  );
};

export default Keywords;
