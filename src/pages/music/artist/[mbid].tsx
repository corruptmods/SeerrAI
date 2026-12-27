import ArtistDetails from '@app/components/Music/ArtistDetails';
import { segment, serverAnswers } from '@app/utils/titlePageProps';
import type { NextPage } from 'next';
import { useRouter } from 'next/router';
import { SWRConfig } from 'swr';

interface ArtistPageProps {
  /** What was known at once, by address; the page reads the rest itself. */
  answers?: Record<string, unknown>;
}

const ArtistPage: NextPage<ArtistPageProps> = ({ answers }) => {
  const mbid = String(useRouter().query.mbid);
  return (
    <SWRConfig value={{ fallback: answers ?? {} }}>
      <ArtistDetails key={mbid} artistId={mbid} />
    </SWRConfig>
  );
};

ArtistPage.getInitialProps = async (ctx) => {
  if (!ctx.req) {
    return {};
  }
  const url = `/api/v1/music/artist/${segment(ctx.query.mbid)}`;
  return { answers: await serverAnswers(ctx, [url], `${url}/albums?page=1`) };
};

export default ArtistPage;
