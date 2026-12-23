import useFeature from '@app/hooks/useFeature';
import { derivedFrom } from '@app/utils/derived';
import type { ListedTitle } from '@server/interfaces/api/titlesInterfaces';
import axios from 'axios';
import useSWR, { useSWRConfig } from 'swr';

export interface DeletingItem {
  mediaId: number | null;
  tmdbId: number;
  mediaType: string;
  deleteAt: string;
  /** Each follows the settings of the server(s) about to delete the title. */
  showBadge: boolean;
  showInRow: boolean;
  canKeep: boolean;
}

export interface DeletingResponse {
  enabled: boolean;
  items: DeletingItem[];
  /** What the row's cards show, when asked for with them. */
  titles?: ListedTitle[];
}

export const DELETING_KEY = '/api/v1/maintainerr/deleting';
/** With the titles in the home page row, so its cards come drawn. */
export const DELETING_ROW_KEY = `${DELETING_KEY}?titles=true`;

const OPTIONS = {
  revalidateOnFocus: false,
  refreshInterval: 15 * 60 * 1000,
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days until deletion; 0 once due. */
export const daysUntil = (deleteAt: Date): number =>
  Math.max(0, Math.ceil((deleteAt.getTime() - Date.now()) / DAY_MS));

const dueOf = derivedFrom((data: DeletingResponse | undefined) => {
  const items = data?.items ?? [];
  const byKey = new Map(
    items.map((item) => [`${item.mediaType}:${item.tmdbId}`, item])
  );
  return {
    find: (tmdbId: number, mediaType: string): DeletingItem | undefined =>
      byKey.get(`${mediaType}:${tmdbId}`),
  };
});

/** As sent with the page itself, which isn't held back for the titles. */
export const DELETING_PAGE_URL = `${DELETING_ROW_KEY}&quick=true`;

/**
 * The home page row: what is in it, and whether that is known yet. That is
 * answered at once; the titles for its cards come all together a moment later.
 */
export const useDeletingRow = (shown = true) => {
  const on = useFeature('deletingSoon') && shown;
  const {
    data: withTitles,
    error,
    isValidating,
  } = useSWR<DeletingResponse>(on ? DELETING_ROW_KEY : null, OPTIONS);
  const { data: plain } = useSWR<DeletingResponse>(
    on ? DELETING_KEY : null,
    OPTIONS
  );
  const data = withTitles ?? plain;
  return {
    items: on ? (data?.items ?? []).filter((item) => item.showInRow) : [],
    titles: withTitles?.titles,
    // The page can come with some of them; the rest are being asked for.
    titlesComing: on && !error && (!withTitles || isValidating),
    known: !on || !!data || !!error,
  };
};

/** What Maintainerr is about to delete; one shared request for all posters. */
export const useDeletingSoon = () => {
  // Off: no fetch, so no row, badge or Keep button.
  const on = useFeature('deletingSoon');
  const { data } = useSWR<DeletingResponse>(on ? DELETING_KEY : null, OPTIONS);
  const { mutate } = useSWRConfig();

  return {
    ...dueOf(data),
    keep: async (tmdbId: number, mediaType: string) => {
      await axios.post('/api/v1/maintainerr/keep', { tmdbId, mediaType });
      await Promise.all([mutate(DELETING_KEY), mutate(DELETING_ROW_KEY)]);
    },
  };
};

export default useDeletingSoon;
