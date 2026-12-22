import TitleCard from '@app/components/TitleCard';
import useNearScreen, { useLoadWhenNear } from '@app/hooks/useNearScreen';
import { freshTitle } from '@app/hooks/useTitleBatch';
import { Permission, useUser } from '@app/hooks/useUser';
import type { MovieDetails } from '@server/models/Movie';
import type { TvDetails } from '@server/models/Tv';
import useSWR from 'swr';

export interface TmdbTitleCardProps {
  id: number;
  tmdbId: number;
  tvdbId?: number;
  type: 'movie' | 'tv';
  canExpand?: boolean;
  isAddedToWatchlist?: boolean;
  mutateParent?: () => void;
  /** See TitleCard. */
  deletingSoon?: boolean;
}

const isMovie = (movie: MovieDetails | TvDetails): movie is MovieDetails => {
  return (movie as MovieDetails).title !== undefined;
};

const TmdbTitleCard = ({
  id,
  tmdbId,
  tvdbId,
  type,
  canExpand,
  isAddedToWatchlist = false,
  mutateParent,
  deletingSoon,
}: TmdbTitleCardProps) => {
  const { hasPermission } = useUser();

  // Fetch once near the screen so the title and poster are ready when scrolled
  // to.
  const { ref, near } = useNearScreen();
  const url =
    type === 'movie' ? `/api/v1/movie/${tmdbId}` : `/api/v1/tv/${tmdbId}`;
  const titleKey = useLoadWhenNear(url, near);
  const { data: title, error } = useSWR<MovieDetails | TvDetails>(titleKey, {
    // A row that just read its titles together needn't read each again.
    revalidateOnMount: !freshTitle(titleKey),
  });

  if (!title && !error) {
    return (
      <div ref={ref}>
        <TitleCard.Placeholder canExpand={canExpand} />
      </div>
    );
  }

  if (!title) {
    return hasPermission(Permission.ADMIN) ? (
      <TitleCard.ErrorCard
        id={id}
        tmdbId={tmdbId}
        tvdbId={tvdbId}
        type={type}
      />
    ) : null;
  }

  return isMovie(title) ? (
    <TitleCard
      key={title.id}
      id={title.id}
      isAddedToWatchlist={
        title.mediaInfo?.watchlists?.length || isAddedToWatchlist
      }
      image={title.posterPath}
      backdrop={title.backdropPath}
      status={title.mediaInfo?.status}
      outsideLibraries={title.mediaInfo?.outsideLibraries}
      summary={title.overview}
      title={title.title}
      userScore={title.voteAverage}
      year={title.releaseDate}
      mediaType={'movie'}
      canExpand={canExpand}
      mutateParent={mutateParent}
      deletingSoon={deletingSoon}
    />
  ) : (
    <TitleCard
      key={title.id}
      id={title.id}
      isAddedToWatchlist={
        title.mediaInfo?.watchlists?.length || isAddedToWatchlist
      }
      image={title.posterPath}
      backdrop={title.backdropPath}
      status={title.mediaInfo?.status}
      outsideLibraries={title.mediaInfo?.outsideLibraries}
      summary={title.overview}
      title={title.name}
      userScore={title.voteAverage}
      year={title.firstAirDate}
      mediaType={'tv'}
      canExpand={canExpand}
      mutateParent={mutateParent}
      deletingSoon={deletingSoon}
    />
  );
};

export default TmdbTitleCard;
