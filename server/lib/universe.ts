import type { Universe, UniverseTitle } from '@server/api/wikidata';
import WikidataAPI from '@server/api/wikidata';
import type { TitleRef, WorkType } from '@server/lib/peopleWork';
import logger from '@server/logger';

/** After Wikidata fails, how long titles do without it. */
const REST_MS = 10 * 60 * 1000;
let restUntil = 0;

/** The universe a title is in; null for none, and while Wikidata is away. */
export const universeOf = async (
  { type, id }: TitleRef,
  now = Date.now()
): Promise<Universe | null> => {
  if (now < restUntil) return null;
  try {
    return await new WikidataAPI().getUniverse(type, id);
  } catch (e) {
    restUntil = now + REST_MS;
    logger.debug('Could not ask Wikidata which titles share a universe', {
      label: 'API',
      errorMessage: e instanceof Error ? e.message : String(e),
    });
    return null;
  }
};

/** The page's own kind first, each the best known first, without the page's title. */
export const universeTitles = (
  universe: Universe,
  { first, except }: { first: WorkType; except?: TitleRef }
): UniverseTitle[] =>
  universe.titles
    .filter((title) => title.type !== except?.type || title.id !== except.id)
    .sort(
      (a, b) =>
        Number(b.type === first) - Number(a.type === first) || b.known - a.known
    );
