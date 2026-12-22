import Button from '@app/components/Common/Button';
import CachedImage from '@app/components/Common/CachedImage';
import RequestModal from '@app/components/RequestModal';
import StatusBadge from '@app/components/StatusBadge';
import useSettings from '@app/hooks/useSettings';
import useTitleRequested from '@app/hooks/useTitleRequested';
import { Permission, useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { SPOTLIGHT_URL } from '@app/utils/homeRows';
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
import { useEffect, useState } from 'react';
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

/** How long each title stays before the next. */
const TURN_MS = 9_000;

const FRAME =
  'relative mt-2 h-[20.5rem] overflow-hidden rounded-2xl ring-1 ring-subtle sm:h-[18.75rem]';

type Title = MovieResult | TvResult;

const nameOf = (title: Title) =>
  title.mediaType === 'movie' ? title.title : title.name;

/** The first of a title's genres, by name. */
const useGenre = (title: Title | undefined) => {
  const { data } = useSWR<{ id: number; name: string }[]>(
    title ? `/api/v1/genres/${title.mediaType}` : null,
    { revalidateOnFocus: false }
  );
  return data?.find((genre) => genre.id === title?.genreIds?.[0])?.name;
};

/**
 * A few trending titles shown large at the top of the home page, one at a
 * time. Each person can switch it off, like any row.
 */
const Spotlight = () => {
  const intl = useIntl();
  const { currentSettings } = useSettings();
  const { hasPermission } = useUser();
  const titleRequested = useTitleRequested();
  const { data, error } = useSWR<{ results: (Title | PersonResult)[] }>(
    SPOTLIGHT_URL,
    { revalidateOnFocus: false }
  );
  const titles = spotlightTitles(data?.results ?? [], currentSettings);

  const [position, setPosition] = useState(0);
  // Someone who picks a title, or points at one, is reading it.
  const [picked, setPicked] = useState(false);
  const [held, setHeld] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const { ref, inView } = useInView();
  const current = titles.length ? position % titles.length : 0;
  const title: Title | undefined = titles[current];
  const genre = useGenre(title);

  const turning =
    titles.length > 1 && inView && !picked && !held && !requesting;
  useEffect(() => {
    if (
      !turning ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const timer = setInterval(() => {
      if (!document.hidden) {
        setPosition((now) => now + 1);
      }
    }, TURN_MS);
    return () => clearInterval(timer);
  }, [turning]);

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
    <section
      ref={ref}
      className={`${FRAME} bg-page`}
      aria-label={intl.formatMessage(messages.trendingNow)}
      data-testid="spotlight"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <RequestModal
        tmdbId={title.id}
        type={title.mediaType}
        show={requesting}
        onCancel={() => setRequesting(false)}
        onComplete={() => {
          setRequesting(false);
          titleRequested(title.id, title.mediaType);
        }}
      />
      {titles.map((item, index) =>
        // This one and the next, so it is there when its turn comes.
        index === current || index === (current + 1) % titles.length ? (
          <div
            key={`${item.mediaType}-${item.id}`}
            className={`absolute inset-0 transition-opacity duration-700 ${
              index === current ? 'opacity-100' : 'opacity-0'
            }`}
            aria-hidden="true"
          >
            <CachedImage
              type="tmdb"
              alt=""
              src={titleBackdrop(item.backdropPath as string)}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                objectPosition: 'center 25%',
              }}
              fill
              priority={index === current && position === 0}
            />
          </div>
        ) : null
      )}
      <div className="spotlight-shade absolute inset-0" aria-hidden="true" />
      <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 p-5 sm:p-8">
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
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            {requestable ? (
              <Button buttonType="primary" onClick={() => setRequesting(true)}>
                <ArrowDownTrayIcon />
                <span>{intl.formatMessage(globalMessages.request)}</span>
              </Button>
            ) : (
              <StatusBadge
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
              <Button as="a">
                <span>{intl.formatMessage(messages.details)}</span>
              </Button>
            </Link>
          </div>
        </div>
        {titles.length > 1 && (
          <div className="absolute right-5 bottom-5 flex sm:static sm:flex-none">
            {titles.map((item, index) => (
              <button
                key={`${item.mediaType}-${item.id}`}
                type="button"
                className="group px-[3px] py-3 focus:outline-hidden"
                aria-label={intl.formatMessage(messages.show, {
                  title: nameOf(item),
                })}
                aria-current={index === current}
                onClick={() => {
                  setPicked(true);
                  setPosition(index);
                }}
              >
                <span
                  className={`block h-[7px] rounded-full bg-gray-100 transition-all group-focus-visible:ring-2 group-focus-visible:ring-indigo-500 sm:bg-white sm:shadow-[0_0_3px_rgb(0_0_0_/_0.8)] ${
                    index === current
                      ? 'w-5'
                      : 'w-[7px] opacity-40 group-hover:opacity-80'
                  }`}
                />
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};

export default Spotlight;
