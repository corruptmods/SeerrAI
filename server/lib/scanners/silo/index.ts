import { getMetadataProvider } from '@server/api/metadata';
import type SiloAPI from '@server/api/silo/client';
import type { SiloCatalogItem } from '@server/api/silo/types';
import TheMovieDb from '@server/api/themoviedb';
import type {
  TmdbTvDetails,
  TmdbTvScanDetails,
} from '@server/api/themoviedb/interfaces';
import { detectAnime } from '@server/lib/animeDecision';
import { combineQuality, siloVersionQuality } from '@server/lib/mediaQuality';
import { isConnected } from '@server/lib/mediaServers';
import type {
  ProcessableSeason,
  RunnableScanner,
  StatusBase,
} from '@server/lib/scanners/baseScanner';
import BaseScanner, { unanswered } from '@server/lib/scanners/baseScanner';
import { LibraryItems } from '@server/lib/scanners/libraryItems';
import {
  countSeasons,
  episodeRowOf,
  episodesOf,
  forgetUnseenSince,
  saveEpisodes,
} from '@server/lib/scanners/silo/episodes';
import type { ItemLabel } from '@server/lib/scanners/unidentified';
import {
  NotIdentifiedError,
  UnidentifiedTitles,
  nameOf,
} from '@server/lib/scanners/unidentified';
import type { Library } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import type { SiloEpoch } from '@server/lib/silo';
import {
  SiloResettingError,
  isSilo4k,
  recordSiloInfo,
  siloClient,
  siloEpoch,
  siloEpochCurrent,
  siloResetPending,
} from '@server/lib/silo';

/*
 * Silo's scans. Silo lists movies, series and episodes separately and can't
 * list one series' episodes, so a scan lists the episodes too, keeps them in
 * silo_episode and counts each series' seasons from there.
 */

/** How far a recently added scan reaches back before the last one. */
const RECENT_OVERLAP_MS = 10 * 60 * 1000;
/** How far the first recently added scan of a library reaches back. */
const FIRST_RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;

const labelOf = (item: SiloCatalogItem): ItemLabel => ({
  name: item.title,
  ...(item.year ? { year: item.year } : {}),
  type: item.type,
  id: item.content_id,
});

const hasAnyId = (item: SiloCatalogItem): boolean =>
  !!(item.tmdb_id || item.imdb_id || item.tvdb_id);

interface SiloSyncStatus extends StatusBase {
  currentLibrary?: Library;
  libraries: Library[];
}

export class SiloScanner
  extends BaseScanner<SiloCatalogItem>
  implements RunnableScanner<SiloSyncStatus>
{
  private client: SiloAPI;
  private libraries: Library[] = [];
  /** Ids of the enabled libraries. */
  private enabled = new Set<string>();
  private currentLibrary?: Library;
  private isRecentOnly: boolean;
  private unidentified: UnidentifiedTitles;
  /** Titles in the current library that failed for a real reason. */
  private failures = 0;
  /** One of them failed for want of an answer: the next scan tries again. */
  private retry = false;
  /** The Silo this scan began on (siloEpoch). */
  private epoch?: SiloEpoch;

  constructor({
    isRecentOnly = false,
    updateRate,
  }: { isRecentOnly?: boolean; updateRate?: number } = {}) {
    super('Silo Sync', { updateRate });
    this.isRecentOnly = isRecentOnly;
    this.libraryItems = new LibraryItems('silo');
    this.unidentified = new UnidentifiedTitles({
      server: 'Silo',
      verb: 'matched',
      hint: 'use Match Item on the title',
    });
  }

  /**
   * Stops the scan before it writes anything once a different Silo's reset
   * was marked since it began: what it read is the old Silo's, and the
   * reset clears it.
   */
  private sameSilo(): void {
    if (!this.epoch || !siloEpochCurrent(this.epoch)) {
      throw new SiloResettingError();
    }
  }

  private failed(item: SiloCatalogItem, e: Error) {
    this.failures += 1;
    this.retry ||= unanswered(e);
    const label = labelOf(item);
    this.log(`Failed to process Silo item ${nameOf(label)}`, 'error', {
      errorMessage: e.message,
      item: label,
    });
  }

  /** The files of an item in the enabled libraries. */
  private versionsOf(item: SiloCatalogItem) {
    return (item.versions ?? []).filter((version) =>
      this.enabled.has(version.library_id)
    );
  }

  private async processSiloMovie(item: SiloCatalogItem): Promise<void> {
    let tmdbId = Number(item.tmdb_id || NaN);
    if (!tmdbId && item.imdb_id) {
      tmdbId = await this.tmdb.resolveImdbIdForScan({ imdbId: item.imdb_id });
    }
    if (!tmdbId) {
      if (!hasAnyId(item)) {
        throw new NotIdentifiedError('film', labelOf(item));
      }
      throw new Error('Unable to find TMDB ID');
    }

    const versions = this.versionsOf(item);
    if (!versions.length) {
      return;
    }
    const has4k = versions.some(isSilo4k);
    const hasStandard = versions.some((version) => !isSilo4k(version));
    const qualityOf = (fourK: boolean) =>
      combineQuality(
        versions
          .filter(
            (version) => !this.enable4kMovie || isSilo4k(version) === fourK
          )
          .map(siloVersionQuality)
      );
    const common = {
      mediaAddedAt: item.added_at ? new Date(item.added_at) : undefined,
      mediaServer: 'silo' as const,
      itemId: item.content_id,
      imdbId: item.imdb_id || undefined,
      title: item.title,
    };

    this.sameSilo();
    if (hasStandard || !this.enable4kMovie) {
      await this.processMovie(tmdbId, {
        ...common,
        is4k: false,
        quality: qualityOf(false),
      });
    }
    if (has4k && this.enable4kMovie) {
      this.sameSilo();
      await this.processMovie(tmdbId, {
        ...common,
        is4k: true,
        quality: qualityOf(true),
      });
    }
  }

  private async getTvShow(
    item: SiloCatalogItem
  ): Promise<TmdbTvScanDetails | TmdbTvDetails | undefined> {
    let tvShow: TmdbTvScanDetails | TmdbTvDetails | undefined;
    let failure: Error | undefined;
    const tmdbId = Number(item.tmdb_id || NaN);
    const tvdbId = Number(item.tvdb_id || NaN);
    if (tmdbId) {
      try {
        tvShow = await this.tmdb.getTvShowForScan({ tvId: tmdbId });
      } catch (e) {
        if (unanswered(e)) failure = e;
        this.log(
          `Couldn't find ${nameOf(labelOf(item))} on TMDB by its TMDB id`,
          'debug',
          { item: labelOf(item), errorMessage: e.message }
        );
      }
    }
    if (!tvShow && tvdbId) {
      try {
        tvShow = await this.tmdb.getShowByTvdbIdForScan({ tvdbId });
      } catch (e) {
        if (unanswered(e)) failure = e;
        this.log(
          `Couldn't find ${nameOf(labelOf(item))} on TMDB by its TVDB id`,
          'debug',
          { item: labelOf(item), errorMessage: e.message }
        );
      }
    }
    if (!tvShow) {
      // Not known to be missing from TMDB: a failure, not an unknown show.
      if (failure) throw failure;
      return undefined;
    }
    const provider = detectAnime(tvShow)
      ? await getMetadataProvider('anime')
      : await getMetadataProvider('tv');
    if (!(provider instanceof TheMovieDb)) {
      tvShow = await provider.getTvShow({ tvId: tvShow.id });
    }
    return tvShow;
  }

  private async processSiloShow(item: SiloCatalogItem): Promise<void> {
    if (!hasAnyId(item)) {
      throw new NotIdentifiedError('series', labelOf(item));
    }
    const tvShow = await this.getTvShow(item);
    if (!tvShow) {
      this.log(`No information found for the show: ${item.title}`, 'debug', {
        item: labelOf(item),
      });
      return;
    }

    const rows = await episodesOf(item.content_id, this.enabled);
    const { seasons: counts, qualities } = countSeasons(
      rows,
      this.enable4kShow
    );
    const settings = getSettings();
    const seasons: ProcessableSeason[] = tvShow.seasons
      .filter(
        (season) =>
          settings.main.enableSpecialEpisodes || season.season_number !== 0
      )
      .map((season) => ({
        seasonNumber: season.season_number,
        totalEpisodes: season.episode_count,
        episodes: counts.get(season.season_number)?.episodes ?? 0,
        episodes4k: counts.get(season.season_number)?.episodes4k ?? 0,
      }));

    this.sameSilo();
    await this.processShow(tvShow.id, tvShow.external_ids?.tvdb_id, seasons, {
      mediaAddedAt: item.added_at ? new Date(item.added_at) : undefined,
      mediaServer: 'silo',
      itemId: item.content_id,
      title: tvShow.name,
      qualities,
    });
  }

  private async processItem(item: SiloCatalogItem): Promise<void> {
    try {
      this.sameSilo();
      if (item.type === 'movie') {
        await this.processSiloMovie(item);
      } else if (item.type === 'series') {
        await this.processSiloShow(item);
      }
    } catch (e) {
      // The whole scan stops.
      if (e instanceof SiloResettingError) throw e;
      if (e instanceof NotIdentifiedError) {
        this.log(this.unidentified.add(e.kind, e.item), 'debug', {
          item: e.item,
        });
      } else {
        this.failed(item, e);
      }
    }
  }

  /** Stores listed episodes; returns the ids stored. */
  private async storeEpisodes(episodes: SiloCatalogItem[]): Promise<string[]> {
    const rows = new Map<
      string,
      NonNullable<ReturnType<typeof episodeRowOf>>
    >();
    for (const episode of episodes) {
      const row = episodeRowOf(episode, this.enabled);
      if (row) rows.set(row.contentId, row);
    }
    this.sameSilo();
    await saveEpisodes([...rows.values()]);
    return [...rows.keys()];
  }

  private async fullScan(sessionId: string): Promise<void> {
    // Episodes first, from every enabled library, so each series is counted
    // from all of them.
    const startedAt = Date.now();
    const episodes: SiloCatalogItem[] = [];
    const titles = new Map<string, SiloCatalogItem[]>();
    const asked = new Map<Library, number>();
    for (const library of this.libraries) {
      this.currentLibrary = library;
      this.log(`Listing Silo library: ${library.name}`, 'info');
      const askedAt = Date.now();
      const listed: SiloCatalogItem[] = [];
      if (library.type !== 'show') {
        listed.push(
          ...(await this.client.listCatalogItems({
            libraryId: library.id,
            type: 'movie',
          }))
        );
      }
      if (library.type !== 'movie') {
        listed.push(
          ...(await this.client.listCatalogItems({
            libraryId: library.id,
            type: 'series',
          }))
        );
        episodes.push(
          ...(await this.client.listCatalogItems({
            libraryId: library.id,
            type: 'episode',
          }))
        );
      }
      titles.set(library.id, listed);
      asked.set(library, askedAt);
    }
    await this.storeEpisodes(episodes);
    this.sameSilo();
    const forgotten = await forgetUnseenSince(startedAt);
    if (forgotten) {
      this.log(`Silo no longer lists ${forgotten} episode(s)`, 'info');
    }

    for (const library of this.libraries) {
      this.currentLibrary = library;
      this.log(`Beginning to process library: ${library.name}`, 'info');
      this.items = titles.get(library.id) ?? [];
      this.failures = 0;
      this.retry = false;
      this.sameSilo();
      await this.libraryItems?.begin(library.id);
      await this.loop(this.processItem.bind(this), { sessionId });
      await this.settleLibraryItems(library);
      // Only now: a scan stopped before would leave what was added since the
      // last one to the next full scan.
      if (!this.retry) library.lastScan = asked.get(library);
    }
    await getSettings().save();
  }

  private async recentScan(sessionId: string): Promise<void> {
    for (const library of this.libraries) {
      this.currentLibrary = library;
      this.log(
        `Beginning to process recently added for library: ${library.name}`,
        'info'
      );
      const askedAt = Date.now();
      const addedAfter = new Date(
        library.lastScan
          ? library.lastScan - RECENT_OVERLAP_MS
          : askedAt - FIRST_RECENT_WINDOW_MS
      );
      const items: SiloCatalogItem[] = [];
      if (library.type !== 'show') {
        items.push(
          ...(await this.client.listCatalogItems({
            libraryId: library.id,
            type: 'movie',
            addedAfter,
          }))
        );
      }
      if (library.type !== 'movie') {
        const episodes = await this.client.listCatalogItems({
          libraryId: library.id,
          type: 'episode',
          addedAfter,
        });
        await this.storeEpisodes(episodes);
        const series = new Set(
          (
            await this.client.listCatalogItems({
              libraryId: library.id,
              type: 'series',
              addedAfter,
            })
          ).map((item) => item.content_id)
        );
        for (const episode of episodes) {
          if (episode.series_id) series.add(episode.series_id);
        }
        // Each touched series is counted again from all its stored episodes.
        items.push(
          ...(await this.client.getCatalogItems([...series])).filter(
            (item) => item.type === 'series'
          )
        );
      }
      this.items = items;
      this.retry = false;
      this.sameSilo();
      await this.libraryItems?.begin(library.id);
      await this.loop(this.processItem.bind(this), { sessionId });
      this.libraryItems?.end();
      if (!this.retry) library.lastScan = askedAt;
    }
    await getSettings().save();
  }

  /** Scans under way, so a reset can wait for them to stop. */
  private scans = new Set<Promise<void>>();

  public run(): Promise<void> {
    const scan = this.scan();
    this.scans.add(scan);
    return scan.finally(() => this.scans.delete(scan));
  }

  /**
   * Stops any scan under way and waits (up to `waitMs`) until it has, so
   * nothing it read from the old Silo is written after a reset. Throws if
   * it hasn't stopped by then, so the reset waits and is tried again.
   */
  public async stop(waitMs = 60_000): Promise<void> {
    this.cancel();
    if (!this.scans.size) return;
    let timer: NodeJS.Timeout | undefined;
    const stopped = await Promise.race([
      Promise.allSettled([...this.scans]).then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), waitMs);
      }),
    ]);
    clearTimeout(timer);
    if (!stopped) {
      throw new Error('A Silo scan under way did not stop in time.');
    }
  }

  private async scan(): Promise<void> {
    // Not while a different Silo's reset is under way: it clears what a
    // scan would write.
    if (!isConnected('silo') || siloResetPending()) {
      return;
    }
    const sessionId = this.startRun();
    this.unidentified.clear();
    this.items = [];
    this.epoch = siloEpoch();
    try {
      this.client = siloClient();
      // Stops here, changing nothing, when Silo speaks another API major.
      const info = await this.client.getCompatibleInfo();
      await recordSiloInfo(info);

      this.libraries = getSettings().silo.libraries.filter(
        (library) => library.enabled
      );
      this.enabled = new Set(this.libraries.map((library) => library.id));

      if (this.isRecentOnly) {
        await this.recentScan(sessionId);
      } else {
        await this.fullScan(sessionId);
      }

      const skipped = this.unidentified.summary();
      if (skipped) {
        this.log(skipped.message, 'info', { examples: skipped.examples });
      }
      this.log(
        this.isRecentOnly
          ? 'Recently Added Scan Complete'
          : 'Full Scan Complete',
        'info'
      );
    } catch (e) {
      this.log('Sync interrupted', 'error', { errorMessage: e.message });
    } finally {
      this.libraryItems?.end();
      this.endRun(sessionId);
    }
  }

  /**
   * After a full pass of a library, forgets titles it no longer holds; not
   * after a pass with failures, where a title it missed would look gone.
   */
  private async settleLibraryItems(library: Library): Promise<void> {
    if (this.failures > 0) {
      this.libraryItems?.end();
      return;
    }
    this.sameSilo();
    const forgotten = (await this.libraryItems?.prune()) ?? 0;
    if (forgotten) {
      this.log(
        `${library.name} no longer holds ${forgotten} title(s) it held`,
        'info'
      );
    }
  }

  public status(): SiloSyncStatus {
    return {
      running: this.running,
      progress: this.progress,
      total: this.items.length,
      currentLibrary: this.currentLibrary,
      libraries: this.libraries,
    };
  }
}

export const siloFullScanner = new SiloScanner();
export const siloRecentScanner = new SiloScanner({ isRecentOnly: true });
