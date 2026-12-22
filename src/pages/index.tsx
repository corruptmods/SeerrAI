import Discover from '@app/components/Discover';
import { serverDetails } from '@app/utils/titlePageProps';
import type DiscoverSlider from '@server/entity/DiscoverSlider';
import { localDay } from '@server/lib/seasons';
import type { NextPage } from 'next';

interface HomePageProps {
  firstRows?: React.ComponentProps<typeof Discover>['firstRows'];
}

const Index: NextPage<HomePageProps> = ({ firstRows }) => (
  <Discover firstRows={firstRows} />
);

Index.getInitialProps = async (ctx) => {
  // Without them the page asks for its rows itself.
  const sliders = await serverDetails<DiscoverSlider[]>(
    ctx,
    'settings/discover'
  ).catch(() => undefined);
  return sliders ? { firstRows: { sliders, today: localDay(new Date()) } } : {};
};

export default Index;
