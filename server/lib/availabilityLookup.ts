import type JellyfinAPI from '@server/api/jellyfin';
import type PlexAPI from '@server/api/plexapi';
import type { PlexLibraryItem } from '@server/api/plexapi';
import type SiloAPI from '@server/api/silo/client';
import type { SiloCatalogItem } from '@server/api/silo/types';
import { jellyfinIds, plexIds } from '@server/lib/plexMatchCheck';
import type { Library } from '@server/lib/settings';

/*
 * Finding a title on a media server by its own ids (TMDB, TVDB, IMDb) rather
 * than by the item id stored for it, for the availability sync. A server can
 * give a title a new item id (Plex: a refresh after files were briefly
 * missing, Plex Dance, split or merged items; Jellyfin and Emby: a rescan
 * after a path change), and the stored id then answers 404 although the
 * title never left.
 *
 * Each enabled library of the title's type is read once per sync, with the
 * same listings the scans and Match Check read, and indexed by id.
 */

export interface TitleIds {
  tmdbId?: number;
  tvdbId?: number;
  imdbId?: string;
}

/** One item a library holds, with the ids its server matched it to. */
export interface IndexedItem {
  itemId: string;
  libraryId: string;
  ids: TitleIds;
}

export interface LibraryIndex {
  library: Library;
  /** Items in the library: how many the server listed. */
  count: number;
  /**
   * Items without an id to look them up by, added lately (or of unknown
   * date): an item the server just created again isn't matched yet, and a
   * title can be one of them, so "not found" in this library is no answer.
   * Older ones (local media, an agent whose ids aren't read here) were
   * there before the title went missing, so they aren't it.
   */
  unmatched: number;
  /** Items by "tmdb:1", "tvdb:2", "imdb:tt3". */
  byId: Map<string, IndexedItem[]>;
}

/** Items read per page. */
const PAGE_SIZE = 200;

/** How lately an item without ids was added to count as possibly a title. */
export const RECENT_UNMATCHED_DAYS = 3;

/** Whether an item added then (ms; NaN or undefined: unknown) is recent. */
const addedLately = (at: number | undefined): boolean =>
  at === undefined ||
  !Number.isFinite(at) ||
  Date.now() - at < RECENT_UNMATCHED_DAYS * 24 * 60 * 60 * 1000;

const keysOf = (ids: TitleIds): string[] => [
  ...(ids.tmdbId ? [`tmdb:${ids.tmdbId}`] : []),
  ...(ids.tvdbId ? [`tvdb:${ids.tvdbId}`] : []),
  ...(ids.imdbId ? [`imdb:${ids.imdbId}`] : []),
];

/** A title's own ids, as Seerr AI has them. */
export const titleIds = (media: {
  tmdbId?: number | null;
  tvdbId?: number | null;
  imdbId?: string | null;
}): TitleIds => ({
  ...(media.tmdbId ? { tmdbId: media.tmdbId } : {}),
  ...(media.tvdbId ? { tvdbId: media.tvdbId } : {}),
  ...(media.imdbId ? { imdbId: media.imdbId } : {}),
});

const hamaTvdbRegex = /hama:\/\/tvdb[0-9]?-([0-9]+)/;

/**
 * A Plex item's ids, from its new or legacy agent (as Match Check reads
 * them), and the TVDB id the HAMA agent's guid carries, as the scans read it.
 */
export const plexItemIds = (
  item: Pick<PlexLibraryItem, 'guid' | 'Guid'>
): TitleIds => {
  const ids: TitleIds = plexIds(item as PlexLibraryItem);
  const hama = (item.guid ?? '').match(hamaTvdbRegex);
  if (hama && !ids.tvdbId) ids.tvdbId = Number(hama[1]);
  return ids;
};

/**
 * Whether an item's ids name another title. TMDB decides when both have it,
 * as the scans file a title by its TMDB id; a TVDB or IMDb id that differs
 * alongside it is the agent's own choice of entry, not another title.
 * Otherwise only when no id both sides have agrees. Undefined when they
 * share no kind of id.
 */
export const namesAnotherTitle = (
  title: TitleIds,
  item: TitleIds
): boolean | undefined => {
  if (title.tmdbId && item.tmdbId) {
    return title.tmdbId !== item.tmdbId;
  }
  const kinds = (['tvdbId', 'imdbId'] as const).filter(
    (kind) => title[kind] && item[kind]
  );
  if (!kinds.length) return undefined;
  return !kinds.some((kind) => title[kind] === item[kind]);
};

/** Indexes an item; false when it has no id to index it by. */
const add = (byId: Map<string, IndexedItem[]>, item: IndexedItem): boolean => {
  const keys = keysOf(item.ids);
  for (const key of keys) {
    byId.set(key, [...(byId.get(key) ?? []), item]);
  }
  return keys.length > 0;
};

/** The items of an index naming this title, and none naming another. */
export const findIn = (index: LibraryIndex, title: TitleIds): IndexedItem[] => {
  const found = new Map<string, IndexedItem>();
  for (const key of keysOf(title)) {
    for (const item of index.byId.get(key) ?? []) {
      if (namesAnotherTitle(title, item.ids) === false) {
        found.set(item.itemId, item);
      }
    }
  }
  return [...found.values()];
};

/** A Plex library's movies or shows, by id. Throws when Plex can't list it. */
export const indexPlexLibrary = async (
  plex: PlexAPI,
  library: Library
): Promise<LibraryIndex> => {
  const byId = new Map<string, IndexedItem[]>();
  let count = 0;
  let unmatched = 0;
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { items, totalSize } = await plex.getLibraryContents(library.id, {
      offset,
      size: PAGE_SIZE,
    });
    for (const item of items) {
      count += 1;
      const indexed = add(byId, {
        itemId: String(item.ratingKey),
        libraryId: library.id,
        ids: plexItemIds(item),
      });
      if (
        !indexed &&
        addedLately(item.addedAt ? item.addedAt * 1000 : undefined)
      ) {
        unmatched += 1;
      }
    }
    if (!items.length || offset + PAGE_SIZE >= (totalSize ?? 0)) break;
  }
  return { library, count, unmatched, byId };
};

/** A Jellyfin or Emby library's movies or series, by id. */
export const indexJellyfinLibrary = async (
  client: JellyfinAPI,
  library: Library
): Promise<LibraryIndex> => {
  const byId = new Map<string, IndexedItem[]>();
  let count = 0;
  let unmatched = 0;
  for (let start = 0; ; start += PAGE_SIZE) {
    const { Items, TotalRecordCount } = await client.getLibraryPage(
      library.id,
      library.type === 'show' ? 'Series' : 'Movie',
      start,
      PAGE_SIZE
    );
    for (const item of Items) {
      count += 1;
      const indexed = add(byId, {
        itemId: item.Id,
        libraryId: library.id,
        ids: jellyfinIds(item),
      });
      if (
        !indexed &&
        addedLately(item.DateCreated ? Date.parse(item.DateCreated) : undefined)
      ) {
        unmatched += 1;
      }
    }
    if (!Items.length || start + PAGE_SIZE >= TotalRecordCount) break;
  }
  return { library, count, unmatched, byId };
};

const siloIds = (item: SiloCatalogItem): TitleIds => {
  const ids: TitleIds = {};
  const tmdb = Number(item.tmdb_id);
  const tvdb = Number(item.tvdb_id);
  if (Number.isInteger(tmdb) && tmdb > 0) ids.tmdbId = tmdb;
  if (Number.isInteger(tvdb) && tvdb > 0) ids.tvdbId = tvdb;
  if (item.imdb_id && /^tt\d+$/.test(item.imdb_id)) ids.imdbId = item.imdb_id;
  return ids;
};

/**
 * A Silo library's films or series (a mixed library holds both), by id; the
 * items are kept for their files.
 */
export const indexSiloLibrary = async (
  client: SiloAPI,
  library: Library,
  kind: 'movie' | 'show'
): Promise<LibraryIndex & { items: Map<string, SiloCatalogItem> }> => {
  const byId = new Map<string, IndexedItem[]>();
  const items = new Map<string, SiloCatalogItem>();
  let count = 0;
  let unmatched = 0;
  for await (const page of client.catalogItemPages({
    libraryId: library.id,
    type: kind === 'show' ? 'series' : 'movie',
  })) {
    for (const item of page) {
      count += 1;
      items.set(item.content_id, item);
      const indexed = add(byId, {
        itemId: item.content_id,
        libraryId: library.id,
        ids: siloIds(item),
      });
      if (
        !indexed &&
        addedLately(item.added_at ? Date.parse(item.added_at) : undefined)
      ) {
        unmatched += 1;
      }
    }
  }
  return { library, count, unmatched, byId, items };
};
