import TitleCard from '@app/components/TitleCard';
import useCardTitle from '@app/hooks/useCardTitle';
import useNearScreen from '@app/hooks/useNearScreen';
import { Permission, useUser } from '@app/hooks/useUser';
import type { CardTitle } from '@server/interfaces/api/titlesInterfaces';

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
  /** Its title, when the row's list came with it. */
  sent?: CardTitle;
  /** It is on its way with the list: not to be read here meanwhile. */
  coming?: boolean;
}

const isMovie = (
  title: CardTitle
): title is Extract<CardTitle, { title: string }> => 'title' in title;

const TmdbTitleCard = ({
  id,
  tmdbId,
  tvdbId,
  type,
  canExpand,
  isAddedToWatchlist = false,
  mutateParent,
  deletingSoon,
  sent,
  coming = false,
}: TmdbTitleCardProps) => {
  const { hasPermission } = useUser();

  // Fetch once near the screen so the title and poster are ready when scrolled
  // to.
  const { ref, near } = useNearScreen();
  const url =
    type === 'movie' ? `/api/v1/movie/${tmdbId}` : `/api/v1/tv/${tmdbId}`;
  const { data: title, error } = useCardTitle(url, near && !coming, sent);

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
