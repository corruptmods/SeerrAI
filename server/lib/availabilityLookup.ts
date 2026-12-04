import type JellyfinAPI from '@server/api/jellyfin';
import type PlexAPI from '@server/api/plexapi';
import type SiloAPI from '@server/api/silo/client';
import type { SiloCatalogItem } from '@server/api/silo/types';
import { jellyfinIds, plexIds, sameTitle } from '@server/lib/plexMatchCheck';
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
  /** Items by "tmdb:1", "tvdb:2", "imdb:tt3". */
  byId: Map<string, IndexedItem[]>;
}

/** Items read per page. */
const PAGE_SIZE = 200;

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

/**
 * Whether an item's ids name another title, by each side's primary id first
 * (TMDB for films, TVDB for series), as Match Check compares them. Undefined
 * when they share no kind of id.
 */
export const namesAnotherTitle = (
  kind: 'movie' | 'tv',
  title: TitleIds,
  item: TitleIds
): boolean | undefined => {
  const same = sameTitle(kind === 'movie' ? 'movie' : 'series', title, item);
  return same === undefined ? undefined : !same;
};

const add = (byId: Map<string, IndexedItem[]>, item: IndexedItem): void => {
  for (const key of keysOf(item.ids)) {
    byId.set(key, [...(byId.get(key) ?? []), item]);
  }
};

/** The items of an index naming this title, and none naming another. */
export const findIn = (
  index: LibraryIndex,
  kind: 'movie' | 'tv',
  title: TitleIds
): IndexedItem[] => {
  const found = new Map<string, IndexedItem>();
  for (const key of keysOf(title)) {
    for (const item of index.byId.get(key) ?? []) {
      if (namesAnotherTitle(kind, title, item.ids) === false) {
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
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { items, totalSize } = await plex.getLibraryContents(library.id, {
      offset,
      size: PAGE_SIZE,
    });
    for (const item of items) {
      count += 1;
      add(byId, {
        itemId: String(item.ratingKey),
        libraryId: library.id,
        ids: plexIds(item),
      });
    }
    if (!items.length || offset + PAGE_SIZE >= (totalSize ?? 0)) break;
  }
  return { library, count, byId };
};

/** A Jellyfin or Emby library's movies or series, by id. */
export const indexJellyfinLibrary = async (
  client: JellyfinAPI,
  library: Library
): Promise<LibraryIndex> => {
  const byId = new Map<string, IndexedItem[]>();
  let count = 0;
  for (let start = 0; ; start += PAGE_SIZE) {
    const { Items, TotalRecordCount } = await client.getLibraryPage(
      library.id,
      library.type === 'show' ? 'Series' : 'Movie',
      start,
      PAGE_SIZE
    );
    for (const item of Items) {
      count += 1;
      add(byId, {
        itemId: item.Id,
        libraryId: library.id,
        ids: jellyfinIds(item),
      });
    }
    if (!Items.length || start + PAGE_SIZE >= TotalRecordCount) break;
  }
  return { library, count, byId };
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
  for await (const page of client.catalogItemPages({
    libraryId: library.id,
    type: kind === 'show' ? 'series' : 'movie',
  })) {
    for (const item of page) {
      count += 1;
      items.set(item.content_id, item);
      add(byId, {
        itemId: item.content_id,
        libraryId: library.id,
        ids: siloIds(item),
      });
    }
  }
  return { library, count, byId, items };
};
