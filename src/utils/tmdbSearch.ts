import type { Keyword } from '@server/models/common';
import type { PersonDetails } from '@server/models/Person';
import axios from 'axios';

/** encodeURIComponent, plus the reserved characters it leaves and the API rejects. */
export const encodeURIExtraParams = (text: string): string =>
  encodeURIComponent(text).replace(
    /[()!*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`
  );

/**
 * Where to search TMDB keywords, companies or people. In the address, not axios
 * `params`, which would encode it again.
 */
export const tmdbSearchUrl = (
  kind: 'keyword' | 'company' | 'person',
  text: string
): string => `/api/v1/search/${kind}?query=${encodeURIExtraParams(text)}`;

/**
 * A keyword by its ID; null when TMDB has none. When it can't be looked up,
 * its ID stands in for the name, so a saved keyword is never dropped.
 */
export const fetchKeyword = async (
  id: string
): Promise<Pick<Keyword, 'id' | 'name'> | null> => {
  try {
    return (await axios.get<Keyword | null>(`/api/v1/keyword/${id}`)).data;
  } catch {
    return { id: Number(id), name: `#${id}` };
  }
};

/** The saved keywords TMDB still has. */
export const loadKeywords = async (ids: string[]) =>
  (await Promise.all(ids.filter(Boolean).map(fetchKeyword))).filter(
    (keyword) => keyword !== null
  );

/** Select options for a saved comma-separated list of keyword IDs. */
export const keywordOptions = async (
  ids: string
): Promise<{ label: string; value: number }[]> =>
  (await loadKeywords(ids.split(','))).map(({ id, name }) => ({
    label: name,
    value: id,
  }));

/**
 * Select options for a saved comma-separated list of person IDs. Someone who
 * can't be looked up keeps their ID as the name, so they aren't dropped.
 */
export const personOptions = (
  ids: string
): Promise<{ label: string; value: number }[]> =>
  Promise.all(
    ids
      .split(',')
      .filter(Boolean)
      .map(async (id) => {
        try {
          const { data } = await axios.get<PersonDetails>(
            `/api/v1/person/${id}`
          );
          return { label: data.name, value: data.id };
        } catch {
          return { label: `#${id}`, value: Number(id) };
        }
      })
  );
