import Discover from '@app/components/Discover';
import type { DeletingResponse } from '@app/hooks/useDeletingSoon';
import {
  DELETING_KEY,
  DELETING_PAGE_URL,
  DELETING_ROW_KEY,
} from '@app/hooks/useDeletingSoon';
import { GENRES_URL } from '@app/utils/homeRows';
import { rowNotesFrom } from '@app/utils/rowNotes';
import { serverDetails, serverExtra } from '@app/utils/titlePageProps';
import type DiscoverSlider from '@server/entity/DiscoverSlider';
import { localDay } from '@server/lib/seasons';
import type { NextPage } from 'next';
import { SWRConfig } from 'swr';

interface HomePageProps {
  firstRows?: React.ComponentProps<typeof Discover>['firstRows'];
  /** Answers sent with the page, by address: drawn at once, nothing moves. */
  answers?: Record<string, unknown>;
}

const Index: NextPage<HomePageProps> = ({ firstRows, answers }) => (
  <SWRConfig value={{ fallback: answers ?? {} }}>
    <Discover firstRows={firstRows} />
  </SWRConfig>
);

Index.getInitialProps = async (ctx) => {
  const [sliders, deleting, movieGenres, tvGenres] = await Promise.all([
    // Without them the page asks for its rows itself.
    serverDetails<DiscoverSlider[]>(ctx, 'settings/discover').catch(
      () => undefined
    ),
    serverExtra<DeletingResponse>(ctx, DELETING_PAGE_URL),
    serverExtra(ctx, GENRES_URL.movie),
    serverExtra(ctx, GENRES_URL.tv),
  ]);
  if (!sliders) {
    return {};
  }
  const answers = Object.fromEntries(
    Object.entries({
      [DELETING_ROW_KEY]: deleting,
      [DELETING_KEY]: deleting && { ...deleting, titles: undefined },
      [GENRES_URL.movie]: movieGenres,
      [GENRES_URL.tv]: tvGenres,
    }).filter(([, answer]) => answer !== undefined)
  );
  return {
    firstRows: {
      sliders,
      today: localDay(new Date()),
      notes: rowNotesFrom(ctx.req?.headers.cookie),
    },
    answers,
  };
};

export default Index;
