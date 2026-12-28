import Header from '@app/components/Common/Header';
import ListView from '@app/components/Common/ListView';
import PageTitle from '@app/components/Common/PageTitle';
import useDiscover from '@app/hooks/useDiscover';
import ErrorPage from '@app/pages/_error';
import defineMessages from '@app/utils/defineMessages';
import { personOptions } from '@app/utils/tmdbSearch';
import type { MovieResult, TvResult } from '@server/models/Search';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Discover.DiscoverPeople', {
  from: 'From {names}',
  fromthem: 'Films and Series',
  subtitle: 'Series they created, and films they directed or wrote.',
});

/** Everything one or more people made: behind "More from …" and admins' rows. */
const DiscoverPeople = () => {
  const intl = useIntl();
  const router = useRouter();
  const ids = typeof router.query.ids === 'string' ? router.query.ids : '';
  const first = router.query.first === 'movie' ? 'movie' : 'tv';

  const {
    isLoadingInitialData,
    isEmpty,
    isLoadingMore,
    isReachingEnd,
    titles,
    fetchMore,
    error,
  } = useDiscover<MovieResult | TvResult>('/api/v1/discover/people', {
    ids,
    first,
  });
  const { data: people } = useSWR(ids ? `people:${ids}` : null, () =>
    personOptions(ids)
  );

  if (error) {
    return <ErrorPage statusCode={500} />;
  }

  const title = people?.length
    ? intl.formatMessage(messages.from, {
        names: intl.formatList(people.map(({ label }) => label)),
      })
    : intl.formatMessage(messages.fromthem);

  return (
    <>
      <PageTitle title={title} />
      <div className="mb-4">
        <Header
          subtext={
            people?.length === 1 ? (
              <Link
                href={`/person/${people[0].value}`}
                className="hover:underline"
              >
                {intl.formatMessage(messages.subtitle)}
              </Link>
            ) : (
              intl.formatMessage(messages.subtitle)
            )
          }
        >
          {title}
        </Header>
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

export default DiscoverPeople;
