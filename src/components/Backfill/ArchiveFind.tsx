import Badge from '@app/components/Common/Badge';
import defineMessages from '@app/utils/defineMessages';
import { ArrowTopRightOnSquareIcon } from '@heroicons/react/24/outline';
import type { ArchiveFind as Find } from '@server/lib/backfill/archive';
import type { ReactNode } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Backfill.ArchiveFind', {
  source: 'archive.org',
  itemPage: 'Item page',
  licence: 'Licence',
  noLicence: 'None given',
  rights: 'Rights',
  collections: 'Collections',
  confidence: 'Confidence',
  high: 'High',
  medium: 'Medium',
  why: 'Why it’s this title',
  resolution: 'Resolution',
  format: 'Format',
  approvalNote:
    'Found on the Internet Archive. Check the licence before approving: whatever it is, the files are downloaded only once you approve.',
});

/** An item link that only ever points at archive.org. */
const safeUrl = (url: string): string | undefined => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === 'archive.org'
      ? parsed.toString()
      : undefined;
  } catch {
    return undefined;
  }
};

/** Sites a licence is linked to; any other address is shown as text. */
const LICENCE_HOSTS = [
  'creativecommons.org',
  'rightsstatements.org',
  'archive.org',
];

/** A licence link, shown as text unless it is on a known licence site. */
const LicenceText = ({ licence }: { licence: string }) => {
  const intl = useIntl();
  let href: string | undefined;
  try {
    const parsed = new URL(licence);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      LICENCE_HOSTS.includes(host)
    ) {
      href = parsed.toString();
    }
  } catch {
    href = undefined;
  }
  if (!licence) return <>{intl.formatMessage(messages.noLicence)}</>;
  return href ? (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="break-all text-indigo-400 hover:underline light:text-accent-text"
    >
      {licence}
    </a>
  ) : (
    <span className="break-all">{licence}</span>
  );
};

/** The source badge for an archive.org find, linking to its item page. */
export const ArchiveBadge = ({ find }: { find: Find }) => {
  const intl = useIntl();
  const href = safeUrl(find.url);
  return href ? (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="inline-flex items-center gap-1 text-indigo-400 hover:underline light:text-accent-text"
    >
      <Badge badgeType="primary">{intl.formatMessage(messages.source)}</Badge>
      <ArrowTopRightOnSquareIcon className="h-3 w-3" />
    </a>
  ) : (
    <Badge badgeType="primary">{intl.formatMessage(messages.source)}</Badge>
  );
};

/** What an admin sees of an archive.org find before approving it. */
const ArchiveFind = ({ find }: { find: Find }) => {
  const intl = useIntl();
  const href = safeUrl(find.url);
  const rows: [string, ReactNode][] = [
    [
      intl.formatMessage(messages.licence),
      find.licence ? (
        <LicenceText licence={find.licence} />
      ) : (
        intl.formatMessage(messages.noLicence)
      ),
    ],
    ...(find.rights
      ? ([[intl.formatMessage(messages.rights), find.rights]] as [
          string,
          ReactNode,
        ][])
      : []),
    [
      intl.formatMessage(messages.collections),
      find.collections.join(', ') || '—',
    ],
    [
      intl.formatMessage(messages.confidence),
      intl.formatMessage(
        find.confidence === 'high' ? messages.high : messages.medium
      ),
    ],
    ...(find.resolution
      ? ([[intl.formatMessage(messages.resolution), find.resolution]] as [
          string,
          ReactNode,
        ][])
      : []),
    ...(find.format
      ? ([[intl.formatMessage(messages.format), find.format]] as [
          string,
          ReactNode,
        ][])
      : []),
  ];
  return (
    <div className="space-y-3 rounded-md border border-indigo-500/40 bg-indigo-600/10 p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <ArchiveBadge find={find} />
        <span className="font-semibold break-all text-strong">
          {find.title}
          {find.year ? ` (${find.year})` : ''}
        </span>
        {href && (
          <a
            href={href}
            target="_blank"
            rel="noreferrer noopener"
            className="text-indigo-400 hover:underline light:text-accent-text"
          >
            {intl.formatMessage(messages.itemPage)}
          </a>
        )}
      </div>
      <p className="text-gray-300">
        {intl.formatMessage(messages.approvalNote)}
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-gray-400">{label}</dt>
            <dd className="text-gray-200">{value}</dd>
          </div>
        ))}
      </dl>
      {!!find.reasons.length && (
        <div>
          <div className="text-gray-400">
            {intl.formatMessage(messages.why)}
          </div>
          <ul className="ml-5 list-disc text-gray-200">
            {find.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default ArchiveFind;
