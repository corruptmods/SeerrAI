import MusicCard from '@app/components/Music/MusicCard';
import MusicImage from '@app/components/Music/MusicImage';
import MusicStatusBadge from '@app/components/Music/MusicStatusBadge';
import {
  artistImageUrl,
  requestable,
} from '@app/components/Music/musicHelpers';
import type { KnownMusic } from '@app/utils/knownMusic';

/*
 * An album's or artist's page while it loads, in its own layout, so it fills
 * in rather than jumping from a spinner.
 */

const Bar = ({ className }: { className: string }) => (
  <div className={`animate-pulse rounded-md bg-gray-700 ${className}`} />
);

/** A button's place. Not empty: a row of buttons leaves no room for those. */
const ButtonBar = ({ className }: { className: string }) => (
  <div
    className={`h-[2.375rem] animate-pulse rounded-md bg-gray-700 ${className}`}
  >
    &nbsp;
  </div>
);

/** An album's tracks: rows as tall as the real ones. */
export const TracksSkeleton = ({ tracks = 10 }: { tracks?: number }) => (
  <>
    {/* Where a phone has its button to fold them. */}
    <div className="mt-2 h-5 sm:hidden" />
    <ol
      className="mt-3 divide-y divide-subtle overflow-hidden rounded-lg border border-subtle bg-page"
      aria-busy="true"
    >
      {Array.from({ length: tracks }, (_, track) => (
        <li key={track} className="px-4 py-2">
          <div className="flex h-7 items-center gap-3">
            <Bar className="ml-4 h-3 w-4" />
            <Bar className={`h-3 ${track % 3 ? 'w-40' : 'w-56'} max-w-full`} />
            <Bar className="ml-auto h-3 w-8" />
          </div>
        </li>
      ))}
    </ol>
  </>
);

/** An artist's albums. */
export const DiscographySkeleton = () => (
  <div className="mt-12" aria-busy="true">
    <Bar className="h-7 w-32 sm:h-8" />
    <ul className="cards-vertical mt-4">
      {Array.from({ length: 12 }, (_, card) => (
        <li key={card}>
          <MusicCard.Placeholder canExpand />
        </li>
      ))}
    </ul>
  </div>
);

/** The page's head, with what the card pressed already showed (`known`). */
export const MusicHeadSkeleton = ({
  known,
  artistId,
  canRequest,
  canManage,
}: {
  known?: KnownMusic;
  /** The buttons this person will have, so that those keep their place. */
  canRequest?: boolean;
  canManage?: boolean;
  /** On an artist's page. */
  artistId?: string;
}) => (
  <div className="media-header" aria-busy="true" aria-live="polite">
    <div className="media-poster">
      <div
        className={`relative w-full overflow-hidden ${
          artistId ? 'rounded-full' : ''
        } ${known ? '' : 'animate-pulse bg-gray-700'}`}
        style={{ paddingBottom: '100%' }}
      >
        {known && (
          <MusicImage
            src={artistId ? artistImageUrl(artistId) : known.coverUrl}
            fallback={artistId ? 'artist' : 'album'}
            priority
            sizes="13rem"
          />
        )}
      </div>
    </div>
    {known ? (
      <div className="media-title">
        <div className="media-status">
          <MusicStatusBadge status={known.status} />
        </div>
        <h1>
          {known.title}{' '}
          {known.year && <span className="media-year">({known.year})</span>}
        </h1>
        <span className="media-attributes">
          <span>{known.artistName ?? '\u00a0'}</span>
        </span>
      </div>
    ) : (
      <div className="media-title w-full items-center 2xl:items-start">
        <Bar className="mb-3 h-8 w-3/4 max-w-md sm:h-10" />
        <Bar className="h-5 w-1/2 max-w-xs" />
      </div>
    )}
    <div className="media-actions">
      {canManage && known?.status && (
        <div className="media-action-icon">
          <ButtonBar className="w-[3.375rem]" />
        </div>
      )}
      {canRequest && (artistId || requestable(known?.status)) && (
        <div>
          <ButtonBar className="w-full sm:w-32" />
        </div>
      )}
    </div>
  </div>
);

/** The box of facts beside the tracks or biography. */
export const FactsSkeleton = () => (
  <div className="media-overview-right">
    <div className="media-facts">
      {['w-20', 'w-24', 'w-28'].map((width) => (
        <div key={width} className="media-fact">
          <Bar className="my-0.5 h-4 w-12" />
          <Bar className={`my-0.5 h-4 ${width}`} />
        </div>
      ))}
    </div>
  </div>
);

/** An artist's biography, six lines at most, as the page folds it. */
export const BiographySkeleton = () => (
  <div className="media-overview" aria-busy="true">
    <div className="media-overview-left">
      <Bar className="h-7 w-36" />
      <div className="mt-3 flex flex-col gap-2">
        {Array.from({ length: 6 }, (_, line) => (
          <Bar
            key={line}
            className={`h-4 ${line === 5 ? 'w-2/3' : 'w-full'}`}
          />
        ))}
      </div>
    </div>
    <FactsSkeleton />
  </div>
);
