import TheMovieDb from '@server/api/themoviedb';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import { User } from '@server/entity/User';
import { homeTitles, readyHomeTitles } from '@server/lib/homeTitles';
import { whenHomeTitlesChange } from '@server/lib/homeTitlesChanged';
import { setupTestDb } from '@server/test/db';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

/*
 * The home page's own rows know their titles only by id: their details are
 * read ahead, so the first to open the page doesn't wait for them.
 */

setupTestDb();

const addMedia = (values: Partial<Media>) =>
  getRepository(Media).save(new Media({ tvdbId: values.tmdbId, ...values }));

describe('home page titles kept ready', () => {
  it('reads what was added and requested, each title once', async () => {
    const added = await addMedia({
      mediaType: MediaType.MOVIE,
      tmdbId: 101,
      status: MediaStatus.AVAILABLE,
      mediaAddedAt: new Date('2026-01-02'),
    });
    await addMedia({
      mediaType: MediaType.TV,
      tmdbId: 102,
      status: MediaStatus.PARTIALLY_AVAILABLE,
      mediaAddedAt: new Date('2026-01-03'),
    });
    const requested = await addMedia({
      mediaType: MediaType.MOVIE,
      tmdbId: 103,
      status: MediaStatus.PROCESSING,
    });
    // Neither added nor requested: in no row.
    await addMedia({
      mediaType: MediaType.MOVIE,
      tmdbId: 104,
      status: MediaStatus.UNKNOWN,
    });
    const requestedBy = await getRepository(User).findOneOrFail({ where: {} });
    // Written directly: saving would send them to Radarr.
    for (const media of [added, requested]) {
      await getRepository(MediaRequest)
        .createQueryBuilder()
        .insert()
        .values({
          type: MediaType.MOVIE,
          status: MediaRequestStatus.PENDING,
          media,
          requestedBy,
          is4k: false,
        })
        .callListeners(false)
        .execute();
    }

    const ids = (await homeTitles()).map(({ tmdbId }) => tmdbId);
    // One from each row in turn, so every row starts with its posters.
    assert.deepEqual(ids, [102, 103, 101]);

    const read: number[] = [];
    Object.defineProperty(TheMovieDb.prototype, 'getMovie', {
      configurable: true,
      set() {},
      get() {
        return async ({ movieId }: { movieId: number }) => {
          read.push(movieId);
          throw new Error('TMDB unreachable');
        };
      },
    });
    Object.defineProperty(TheMovieDb.prototype, 'getTvShow', {
      configurable: true,
      set() {},
      get() {
        return async ({ tvId }: { tvId: number }) => {
          read.push(tvId);
          throw new Error('TMDB unreachable');
        };
      },
    });
    let trending = 0;
    Object.defineProperty(TheMovieDb.prototype, 'getAllTrending', {
      configurable: true,
      set() {},
      get() {
        return async () => {
          trending += 1;
          throw new Error('TMDB unreachable');
        };
      },
    });
    // TMDB being down is no error here: the cards read them later.
    await readyHomeTitles();
    assert.deepEqual([...new Set(read)].sort(), [101, 102, 103]);
    // What the big title at the top picks from.
    assert.ok(trending > 0);
  });
  it('hears of a title that arrives, but not of every save', async () => {
    let changes = 0;
    whenHomeTitlesChange(() => {
      changes += 1;
    });
    try {
      // Known, but nowhere yet.
      const media = await addMedia({
        mediaType: MediaType.MOVIE,
        tmdbId: 201,
        status: MediaStatus.PROCESSING,
      });
      assert.equal(changes, 0);
      media.status = MediaStatus.AVAILABLE;
      media.mediaAddedAt = new Date();
      await getRepository(Media).save(media);
      assert.equal(changes, 1);
      media.ratingKey = '5';
      await getRepository(Media).save(media);
      assert.equal(changes, 1);
      // Added straight to the media server.
      await addMedia({
        mediaType: MediaType.MOVIE,
        tmdbId: 202,
        status: MediaStatus.AVAILABLE,
        mediaAddedAt: new Date(),
      });
      assert.equal(changes, 2);
    } finally {
      whenHomeTitlesChange(() => undefined);
    }
  });
});
