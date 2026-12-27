import { PageBackdrop, PagePoster } from '@app/components/Common/TitlePictures';
import TitleCardPlaceholder from '@app/components/TitleCard/Placeholder';
import type { KnownTitle } from '@app/utils/knownTitle';

/*
 * Loading placeholders in the content's own layout and classes, so a page
 * fills in rather than jumping from a spinner.
 *
 * Class names are written in full: names assembled at runtime are purged
 * from the production stylesheet.
 */

const Bar = ({ className }: { className: string }) => (
  <div className={`animate-pulse rounded-md bg-gray-700 ${className}`} />
);

/** The home page: rows of poster sliders. */
export const SliderRowsSkeleton = ({ rows = 3 }: { rows?: number }) => (
  <div aria-busy="true" aria-live="polite">
    {Array.from({ length: rows }, (_, row) => (
      <div key={`slider-skeleton-${row}`}>
        <div className="slider-header">
          <Bar className="h-7 w-44 sm:h-9 sm:w-56" />
        </div>
        <div className="space-x-4 flex overflow-hidden">
          {Array.from({ length: 8 }, (_, card) => (
            <div key={`slider-skeleton-${row}-${card}`} className="flex-none">
              <TitleCardPlaceholder />
            </div>
          ))}
        </div>
      </div>
    ))}
  </div>
);

/**
 * A movie or series page: poster, title and buttons, then the overview. Opened
 * from a card, it has the title and pictures the card had (`known`).
 */
export const MediaPageSkeleton = ({ known }: { known?: KnownTitle }) => (
  <div
    className="media-page"
    style={{ height: 493 }}
    aria-busy="true"
    aria-live="polite"
  >
    <PageBackdrop path={known?.backdropPath} />
    <div className="media-header">
      {known ? (
        <PagePoster path={known.posterPath} />
      ) : (
        <div className="media-poster">
          <div
            className="w-full animate-pulse bg-gray-700"
            style={{ paddingBottom: '150%' }}
          />
        </div>
      )}
      {known ? (
        <div className="media-title">
          <div className="media-status" />
          <h1>
            {known.title}{' '}
            {known.year && <span className="media-year">({known.year})</span>}
          </h1>
          <span className="media-attributes">&nbsp;</span>
        </div>
      ) : (
        <div className="media-title w-full items-center 2xl:items-start">
          <Bar className="mb-3 h-8 w-3/4 max-w-md sm:h-10" />
          <Bar className="h-5 w-1/2 max-w-xs" />
        </div>
      )}
      <div className="title-actions">
        <div className="title-action title-action-play">
          <Bar className="h-[2.375rem] w-36" />
        </div>
        <div className="title-action title-action-list">
          <Bar className="h-[2.375rem] w-32" />
        </div>
        <div className="title-action title-action-more">
          <Bar className="h-[2.375rem] w-10" />
        </div>
      </div>
    </div>
    <div className="media-overview">
      <div className="space-y-3 flex-1">
        <Bar className="mb-2 h-7 w-40" />
        <Bar className="h-4 w-full" />
        <Bar className="h-4 w-full" />
        <Bar className="h-4 w-11/12" />
        <Bar className="h-4 w-2/3" />
      </div>
    </div>
  </div>
);

/** Requests and issues: a page heading over a column of cards. */
export const CardListSkeleton = ({ cards = 6 }: { cards?: number }) => (
  <div aria-busy="true" aria-live="polite">
    <div className="mt-1 mb-4 flex flex-col justify-between lg:flex-row lg:items-end">
      <Bar className="h-9 w-40" />
      <Bar className="mt-2 h-10 w-full lg:mt-0 lg:w-96" />
    </div>
    {Array.from({ length: cards }, (_, card) => (
      <div
        key={`card-skeleton-${card}`}
        className="mb-4 h-64 w-full animate-pulse rounded-xl bg-gray-800 xl:h-28"
      />
    ))}
  </div>
);

/** The watch lists page: a grid of list cards. */
export const ListCardsSkeleton = ({ cards = 6 }: { cards?: number }) => (
  <div aria-busy="true" aria-live="polite">
    <div className="mt-1 mb-4 flex items-end justify-between">
      <Bar className="h-9 w-40" />
      <Bar className="h-10 w-28" />
    </div>
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: cards }, (_, card) => (
        <li key={`list-card-skeleton-${card}`}>
          <div className="aspect-[16/10] animate-pulse rounded-xl border border-gray-700 bg-gray-800" />
        </li>
      ))}
    </ul>
  </div>
);

/** One watch list: its heading over a grid of posters. */
export const PosterGridSkeleton = ({ cards = 12 }: { cards?: number }) => (
  <div aria-busy="true" aria-live="polite">
    <div className="mt-1 mb-6">
      <Bar className="h-9 w-56" />
    </div>
    <ul className="cards-vertical">
      {Array.from({ length: cards }, (_, card) => (
        <li key={`poster-skeleton-${card}`}>
          <TitleCardPlaceholder canExpand />
        </li>
      ))}
    </ul>
  </div>
);
