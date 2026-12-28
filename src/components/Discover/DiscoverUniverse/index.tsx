import Header from '@app/components/Common/Header';
import ListView from '@app/components/Common/ListView';
import PageTitle from '@app/components/Common/PageTitle';
import useDiscover from '@app/hooks/useDiscover';
import useUniverseTitle from '@app/hooks/useUniverseTitle';
import ErrorPage from '@app/pages/_error';
import type { MovieResult, TvResult } from '@server/models/Search';
import { useRouter } from 'next/router';

/** Every film and series of one title's universe. */
const DiscoverUniverse = () => {
  const router = useRouter();
  const universeTitle = useUniverseTitle();

  const {
    isLoadingInitialData,
    isEmpty,
    isLoadingMore,
    isReachingEnd,
    titles,
    fetchMore,
    error,
    firstResultData,
  } = useDiscover<MovieResult | TvResult, { name: string | null }>(
    '/api/v1/discover/universe',
    { type: router.query.type, id: router.query.id, whole: true },
    // A title TMDB no longer has leaves its page short.
    { shortPages: true }
  );

  if (error) {
    return <ErrorPage statusCode={500} />;
  }

  const title = firstResultData?.name
    ? universeTitle(firstResultData.name)
    : ' ';

  return (
    <>
      <PageTitle title={title.trim()} />
      <div className="mb-4">
        <Header>{title}</Header>
      </div>
      <ListView
        items={titles}
        isEmpty={isEmpty}
        isReachingEnd={isReachingEnd}
        isLoading={
          isLoadingInitialData || (isLoadingMore && (titles?.length ?? 0) > 0)
        }
        onScrollBottom={fetchMore}
      />
    </>
  );
};

export default DiscoverUniverse;
