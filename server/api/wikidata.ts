import ExternalAPI from '@server/api/externalapi';
import cacheManager from '@server/lib/cache';

/*
 * Wikidata: which films and series share a universe. TMDB groups only films,
 * in collections; Wikidata records a "media franchise" for both, with TMDB's
 * ids. Free, no key; all it is sent is a TMDB id.
 */

export const WIKIDATA_URL = 'https://query.wikidata.org';

/** Universes change when something new is announced. */
const TTL_SECONDS = 3 * 24 * 3600;
/** The row can do without it. */
const TIMEOUT_MS = 10_000;

/** Wikidata's property for a TMDB id. */
const TMDB_ID = { movie: 'P4947', tv: 'P4983' } as const;

/**
 * How titles belong together, the best first: a media franchise, a fictional
 * universe, and for a series the anthology it is part of (for a film that is
 * its collection, which its page shows already).
 */
const FRANCHISE = 'P8345';
const FICTIONAL_UNIVERSE = 'P1434';
const PART_OF_SERIES = 'P179';

export interface UniverseTitle {
  type: 'movie' | 'tv';
  id: number;
  /** How many Wikipedias have an article on it: how well known it is. */
  known: number;
}

export interface Universe {
  name: string;
  titles: UniverseTitle[];
}

interface Value {
  value: string;
}

export interface WikidataAnswer {
  results?: {
    bindings?: {
      link: Value;
      group: Value;
      groupLabel?: Value;
      movie?: Value;
      tv?: Value;
      known?: Value;
    }[];
  };
}

const questionFor = (type: 'movie' | 'tv', tmdbId: number) => {
  const links = [
    FRANCHISE,
    FICTIONAL_UNIVERSE,
    ...(type === 'tv' ? [PART_OF_SERIES] : []),
  ];
  return `SELECT ?link ?group ?groupLabel ?movie ?tv (MAX(?links) AS ?known) WHERE {
  ?item wdt:${TMDB_ID[type]} "${tmdbId}" .
  VALUES ?link { ${links.map((link) => `wdt:${link}`).join(' ')} }
  ?item ?link ?group .
  ?title ?link ?group .
  { ?title wdt:${TMDB_ID.movie} ?movie } UNION { ?title wdt:${TMDB_ID.tv} ?tv }
  ?title wikibase:sitelinks ?links .
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul" }
} GROUP BY ?link ?group ?groupLabel ?movie ?tv LIMIT 500`;
};

/**
 * What to call it: "Glasswing universe" and "Static Garden franchise" by their
 * own names, as the row's title says the rest. Undefined for a group without
 * a name in English (its label is then its Wikidata number).
 */
const nameOf = (label: string | undefined): string | undefined => {
  if (!label || /^Q\d+$/.test(label)) return undefined;
  return (
    label
      .replace(/\s+(television |cinematic )?(universe|franchise)$/i, (tail) =>
        /cinematic/i.test(tail) ? ' Cinematic' : ''
      )
      .trim() || undefined
  );
};

/**
 * The universe in an answer: of the best link, the largest group with a name
 * and at least one other title.
 */
export const universeIn = (answer: WikidataAnswer): Universe | null => {
  const groups = new Map<
    string,
    { link: string; name?: string; titles: Map<string, UniverseTitle> }
  >();
  for (const row of answer.results?.bindings ?? []) {
    const type = row.tv ? 'tv' : 'movie';
    const id = Number((row.tv ?? row.movie)?.value);
    if (!Number.isInteger(id) || id <= 0) continue;
    const link = row.link.value.split('/').at(-1) ?? '';
    const key = `${link}:${row.group.value}`;
    const group = groups.get(key) ?? {
      link,
      name: nameOf(row.groupLabel?.value),
      titles: new Map<string, UniverseTitle>(),
    };
    groups.set(key, group);
    group.titles.set(`${type}:${id}`, {
      type,
      id,
      known: Number(row.known?.value) || 0,
    });
  }
  const order = [FRANCHISE, FICTIONAL_UNIVERSE, PART_OF_SERIES];
  const best = [...groups.values()]
    .filter((group) => group.name && group.titles.size > 1)
    .sort(
      (a, b) =>
        order.indexOf(a.link) - order.indexOf(b.link) ||
        b.titles.size - a.titles.size
    )[0];
  return best?.name
    ? { name: best.name, titles: [...best.titles.values()] }
    : null;
};

class WikidataAPI extends ExternalAPI {
  constructor() {
    super(
      WIKIDATA_URL,
      {},
      {
        nodeCache: cacheManager.getCache('wikidata').data,
        timeout: TIMEOUT_MS,
        headers: { Accept: 'application/sparql-results+json' },
        // It asks for restraint; answers are kept for days.
        rateLimit: { maxRequests: 5, maxRPS: 5 },
      }
    );
  }

  /** The universe a title is in, or null when it is in none. */
  public async getUniverse(
    type: 'movie' | 'tv',
    tmdbId: number
  ): Promise<Universe | null> {
    return universeIn(
      await this.get<WikidataAnswer>(
        '/sparql',
        { params: { query: questionFor(type, tmdbId), format: 'json' } },
        TTL_SECONDS,
        { keep: (data) => Array.isArray(data?.results?.bindings) }
      )
    );
  }
}

export default WikidataAPI;
