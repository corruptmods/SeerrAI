import AlbumDetails from '@app/components/Music/AlbumDetails';
import { segment, serverAnswers } from '@app/utils/titlePageProps';
import type { NextPage } from 'next';
import { useRouter } from 'next/router';
import { SWRConfig } from 'swr';

interface AlbumPageProps {
  /** What was known at once, by address; the page reads the rest itself. */
  answers?: Record<string, unknown>;
}

const AlbumPage: NextPage<AlbumPageProps> = ({ answers }) => {
  const mbid = String(useRouter().query.mbid);
  return (
    <SWRConfig value={{ fallback: answers ?? {} }}>
      <AlbumDetails key={mbid} albumId={mbid} />
    </SWRConfig>
  );
};

AlbumPage.getInitialProps = async (ctx) => {
  if (!ctx.req) {
    return {};
  }
  const url = `/api/v1/music/album/${segment(ctx.query.mbid)}`;
  return { answers: await serverAnswers(ctx, [url, `${url}/tracks`]) };
};

export default AlbumPage;
