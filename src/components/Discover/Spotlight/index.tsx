import Button from '@app/components/Common/Button';
import CachedImage from '@app/components/Common/CachedImage';
import RequestModal from '@app/components/RequestModal';
import StatusBadge from '@app/components/StatusBadge';
import useSettings from '@app/hooks/useSettings';
import useSwipe from '@app/hooks/useSwipe';
import useTitleRequested from '@app/hooks/useTitleRequested';
import { Permission, useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { GENRES_URL, SPOTLIGHT_URL } from '@app/utils/homeRows';
import { titleBackdrop } from '@app/utils/imageSources';
import { cardRequestable } from '@app/utils/outsideLibraries';
import { spotlightTitles } from '@app/utils/visibleTitles';
import { StarIcon } from '@heroicons/react/20/solid';
import { ArrowDownTrayIcon } from '@heroicons/react/24/outline';
import type {
  MovieResult,
  PersonResult,
  TvResult,
} from '@server/models/Search';
import Link from 'next/link';
import type { CSSProperties } from 'react';
import { useState } from 'react';
import { useInView } from 'react-intersection-observer';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Discover.Spotlight', {
  trendingNow: 'Trending now',
  details: 'Details',
  show: 'Show {title}',
});

/** Smaller letters for a longer name, so that all of it fits. */
const titleSize = (name: string) =>
  name.length > 80
    ? 'text-lg leading-6 sm:text-xl'
    : name.length > 32
      ? 'text-2xl sm:text-3xl'
      : 'text-3xl sm:text-4xl';

const FRAME =
  'spotlight-frame relative h-[20.5rem] overflow-hidden rounded-2xl ring-1 ring-subtle sm:h-[18.75rem]';

type Title = MovieResult | TvResult;

const nameOf = (title: Title) =>
  title.mediaType === 'movie' ? title.title : title.name;

/** The first of a title's genres, by name. */
const useGenre = (title: Title) => {
  const { data } = useSWR<{ id: number; name: string }[]>(
    GENRES_URL[title.mediaType],
    { revalidateOnFocus: false }
  );
  return data?.find((genre) => genre.id === title.genreIds?.[0])?.name;
};

interface SlideProps {
  title: Title;
  /** The one showing; the others wait beside it for a swipe. */
  current: boolean;
  /** Which side it comes in from: 1 the next, -1 the one before. */
  side: string;
  priority: boolean;
  onRequest: () => void;
}

const Slide = ({ title, current, side, priority, onRequest }: SlideProps) => {
  const intl = useIntl();
  const { hasPermission } = useUser();
  const genre = useGenre(title);

  const name = nameOf(title);
  const date =
    title.mediaType === 'movie' ? title.releaseDate : title.firstAirDate;
  const details = [
    date?.slice(0, 4),
    intl.formatMessage(
      title.mediaType === 'movie' ? globalMessages.movie : globalMessages.tvshow
    ),
    genre,
  ].filter(Boolean);
  const status = title.mediaInfo?.status;
  const requestable =
    cardRequestable(status, title.mediaInfo?.outsideLibraries) &&
    hasPermission(
      [
        Permission.REQUEST,
        title.mediaType === 'movie'
          ? Permission.REQUEST_MOVIE
          : Permission.REQUEST_TV,
      ],
      { type: 'or' }
    );
  const downloads = title.mediaInfo?.downloadStatus ?? [];

  return (
    <div
      className={`spotlight-slide absolute inset-0 ${current ? 'z-10' : ''}`}
      style={{ '--side': side } as CSSProperties}
      inert={!current}
      data-testid={current ? 'spotlight-current' : undefined}
    >
      <CachedImage
        type="tmdb"
        alt=""
        src={titleBackdrop(title.backdropPath as string)}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          objectPosition: 'center 25%',
        }}
        fill
        priority={priority}
        draggable={false}
      />
      <div className="spotlight-shade absolute inset-0" aria-hidden="true" />
      <div className="spotlight-words absolute inset-x-0 bottom-0 p-5 pb-8 sm:p-8">
        <div className="max-w-xl min-w-0">
          <p className="text-xs font-semibold tracking-wider text-default uppercase">
            {intl.formatMessage(messages.trendingNow)}
          </p>
          <h2
            // A long name gets smaller letters: it is never cut off.
            className={`mt-1 font-extrabold tracking-tight break-words text-strong ${titleSize(name)}`}
            data-testid="spotlight-title"
          >
            {name}
          </h2>
          <p className="mt-1.5 flex flex-wrap items-center font-medium text-default">
            <span>{details.join(' · ')}</span>
            {!!title.voteAverage && (
              <span className="flex items-center">
                <span className="mx-1.5">·</span>
                <StarIcon className="mr-1 h-4 w-4 text-yellow-400 light:text-yellow-600" />
                {title.voteAverage.toFixed(1)}
              </span>
            )}
          </p>
          {title.overview && (
            <p className="mt-2 hidden text-default sm:line-clamp-2">
              {title.overview}
            </p>
          )}
          <div className="mt-4 flex items-center gap-2 sm:gap-2.5">
            {requestable ? (
              <Button
                buttonType="primary"
                className="min-w-30"
                onClick={onRequest}
              >
                <ArrowDownTrayIcon />
                <span>{intl.formatMessage(globalMessages.request)}</span>
              </Button>
            ) : (
              <StatusBadge
                asButton
                status={status}
                downloadItem={downloads}
                inProgress={downloads.length > 0}
                tmdbId={title.id}
                mediaType={title.mediaType}
                title={name}
              />
            )}
            <Link
              href={`/${title.mediaType}/${title.id}`}
              passHref
              legacyBehavior
            >
              <Button as="a" className="flex-none">
                <span>{intl.formatMessage(messages.details)}</span>
              </Button>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};

/**
 * A few trending titles shown large at the top of the home page, one at a
 * time. Each person can switch it off, like any row.
 */
const Spotlight = () => {
  const intl = useIntl();
  const { currentSettings } = useSettings();
  const titleRequested = useTitleRequested();
  const { data, error } = useSWR<{ results: (Title | PersonResult)[] }>(
    SPOTLIGHT_URL,
    { revalidateOnFocus: false }
  );
  // Asked for along with the titles, so a title is never without its genre.
  useSWR(GENRES_URL.movie, { revalidateOnFocus: false });
  useSWR(GENRES_URL.tv, { revalidateOnFocus: false });
  const titles = spotlightTitles(data?.results ?? [], currentSettings);

  const [position, setPosition] = useState(0);
  // The one shown before stays, so the new one fades in over it.
  const [last, setLast] = useState({ position, before: position });
  if (last.position !== position) {
    setLast({ position, before: last.position });
  }
  // Someone who points at a title, or is on it with the keyboard, is reading
  // it. A touch doesn't count: it has no end that says they are done.
  const [pointed, setPointed] = useState(false);
  const [focused, setFocused] = useState(false);
  // The title asked for, whatever the list does meanwhile.
  const [requesting, setRequesting] = useState<Title>();
  const { ref, inView } = useInView();
  const count = titles.length;
  const indexOf = (at: number) => (count ? ((at % count) + count) % count : 0);
  const current = indexOf(position);
  const leaving = indexOf(last.before);
  const title: Title | undefined = titles[current];
  const { touched, swiping, swipe } = useSwipe(
    (step) => setPosition((now) => now + step),
    count > 1
  );

  const turning =
    count > 1 && inView && !pointed && !focused && !swiping && !requesting;

  if (!title) {
    // Its place is kept while loading, so the rows below don't move.
    return data || error ? null : (
      <div
        className={`${FRAME} animate-pulse bg-surface`}
        aria-busy="true"
        data-testid="spotlight-loading"
      />
    );
  }

  return (
    <>
      {/* Outside the section: touches in the window aren't swipes on it. */}
      <RequestModal
        tmdbId={(requesting ?? title).id}
        type={(requesting ?? title).mediaType}
        show={!!requesting}
        onCancel={() => setRequesting(undefined)}
        onComplete={() => {
          setRequesting(undefined);
          if (requesting) titleRequested(requesting.id, requesting.mediaType);
        }}
      />
      <section
        ref={ref}
        className={`spotlight ${FRAME} bg-page`}
        aria-label={intl.formatMessage(messages.trendingNow)}
        data-testid="spotlight"
        {...swipe}
        onPointerEnter={(e) => setPointed(e.pointerType === 'mouse')}
        onPointerLeave={() => setPointed(false)}
        onFocus={(e) => setFocused(e.target.matches(':focus-visible'))}
        onBlur={() => setFocused(false)}
      >
        {titles.map((item, index) => {
          const next = index === (current + 1) % count;
          const before = index === (current - 1 + count) % count;
          // This one and the next, so it is there when its turn comes; the one
          // that was showing; the one before too, once someone touches it.
          return index === current ||
            next ||
            index === leaving ||
            (before && touched) ? (
            <Slide
              key={`${item.mediaType}-${item.id}`}
              title={item}
              current={index === current}
              // Of two titles, the other comes in from either side.
              side={count === 2 ? 'var(--toward)' : next ? '1' : '-1'}
              priority={index === current && position === 0}
              onRequest={() => setRequesting(item)}
            />
          ) : null;
        })}
        {titles.length > 1 && (
          <div className="spotlight-dots absolute right-5 bottom-0 z-20 flex transition-opacity sm:right-8 sm:bottom-8">
            {titles.map((item, index) => (
              <button
                key={`${item.mediaType}-${item.id}`}
                type="button"
                className="group px-[3px] py-3 focus:outline-hidden"
                aria-label={intl.formatMessage(messages.show, {
                  title: nameOf(item),
                })}
                aria-current={index === current}
                onClick={() => setPosition(index)}
              >
                <span
                  className={`block h-[7px] overflow-hidden rounded-full transition-[width,opacity] group-focus-visible:ring-2 group-focus-visible:ring-indigo-500 sm:shadow-[0_0_3px_rgb(0_0_0_/_0.8)] ${
                    index === current
                      ? 'w-8 bg-gray-100/35 sm:bg-white/35'
                      : 'w-[7px] bg-gray-100 opacity-40 group-hover:opacity-80 sm:bg-white'
                  }`}
                >
                  {index === current && (
                    // Fills up while the title shows; full, the next one comes.
                    // Anew for each title, so one picked or swiped to stays its
                    // full time. As wide as the whole pill from the start: it
                    // starts empty while the pill is still growing.
                    <span
                      key={position}
                      className="spotlight-timer block h-full w-8 rounded-full bg-gray-100 sm:bg-white"
                      style={{
                        animationPlayState: turning ? 'running' : 'paused',
                      }}
                      onAnimationEnd={() => setPosition((now) => now + 1)}
                      data-testid="spotlight-timer"
                    />
                  )}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
    </>
  );
};

export default Spotlight;
