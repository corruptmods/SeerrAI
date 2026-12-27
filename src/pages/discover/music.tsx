import DiscoverMusic from '@app/components/Music/DiscoverMusic';
import { PAGE_MUSIC_ROWS, musicRowUrl } from '@app/components/Music/musicRows';
import { rowNotesFrom } from '@app/utils/rowNotes';
import { serverAnswers } from '@app/utils/titlePageProps';
import type { NextPage } from 'next';
import { SWRConfig } from 'swr';

interface MusicPageProps {
  /** Answers sent with the page, by address: drawn at once, nothing moves. */
  answers?: Record<string, unknown>;
  /** Which rows had something last time (see rowNotes). */
  notes?: string[];
}

const DiscoverMusicPage: NextPage<MusicPageProps> = ({ answers, notes }) => (
  <SWRConfig value={{ fallback: answers ?? {} }}>
    <DiscoverMusic notes={notes} />
  </SWRConfig>
);

DiscoverMusicPage.getInitialProps = async (ctx) => {
  if (!ctx.req) {
    return {};
  }
  const row = PAGE_MUSIC_ROWS.find(({ show }) => show === ctx.query.show);
  if (row) {
    return {
      answers: await serverAnswers(ctx, [], `${musicRowUrl(row)}?page=1`),
    };
  }
  return {
    answers: await serverAnswers(ctx, PAGE_MUSIC_ROWS.map(musicRowUrl)),
    notes: rowNotesFrom(ctx.req.headers.cookie),
  };
};

export default DiscoverMusicPage;
