import type { Keyword } from '@server/models/common';
import axios from 'axios';

/**
 * The names of saved keyword ids. One TMDB no longer has is left out; one that
 * could not be looked up keeps its id, so saving again doesn't drop it.
 */
export const loadKeywords = async (ids: string[]): Promise<Keyword[]> => {
  const keywords = await Promise.all(
    ids.filter(Boolean).map(async (id) => {
      try {
        const { data } = await axios.get<Keyword | null>(
          `/api/v1/keyword/${id}`
        );
        return data;
      } catch {
        return { id: Number(id), name: `#${id}` };
      }
    })
  );

  return keywords.filter((keyword): keyword is Keyword => keyword !== null);
};
