import type {
  TmdbMovieDetails,
  TmdbTvDetails,
} from '@server/api/themoviedb/interfaces';
import { MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import OverrideRule from '@server/entity/OverrideRule';
import { User } from '@server/entity/User';
import { refreshAnimeRules } from '@server/lib/animeRules';
import overrideRules, {
  formatRuleCountries,
  titleCertification,
  titleCountries,
} from '@server/lib/overrideRules';
import type { RadarrSettings, SonarrSettings } from '@server/lib/settings';
import { getSettings, setAnimeRulesSetUp } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

/*
 * Override rules matching a title's age rating (TMDB's for the server's
 * Discover region, else the US rating), and rules naming TMDB's anime
 * keyword, which follow whether Seerr decides the title is anime rather than
 * the keyword itself.
 */

setupTestDb();

const settings = getSettings();
const saved = {
  radarr: settings.radarr,
  sonarr: settings.sonarr,
  region: settings.main.discoverRegion,
  leaveOut: settings.main.animeExcludedCountries,
  anime: settings.main.anime,
};

after(() => {
  settings.radarr = saved.radarr;
  settings.sonarr = saved.sonarr;
  settings.main.discoverRegion = saved.region;
  settings.main.animeExcludedCountries = saved.leaveOut;
  settings.main.anime = saved.anime;
});

/**
 * A film with the given ratings by country; an empty rating is TMDB's "none".
 */
const film = (ratings: Record<string, string[]>) =>
  ({
    id: 1,
    genres: [],
    original_language: 'en',
    keywords: { keywords: [] },
    release_dates: {
      results: Object.entries(ratings).map(([iso_3166_1, certs]) => ({
        iso_3166_1,
        release_dates: certs.map((certification, i) => ({
          certification,
          release_date: '2020-01-01T00:00:00.000Z',
          type: i + 3,
        })),
      })),
    },
  }) as unknown as TmdbMovieDetails;

const series = (ratings: Record<string, string>) =>
  ({
    id: 2,
    genres: [],
    original_language: 'en',
    keywords: { results: [] },
    content_ratings: {
      results: Object.entries(ratings).map(([iso_3166_1, rating]) => ({
        iso_3166_1,
        rating,
      })),
    },
  }) as unknown as TmdbTvDetails;

let requester: User;

const rule = (init: Partial<OverrideRule>) =>
  getRepository(OverrideRule).save(new OverrideRule(init));

const movieFolder = async (tmdbMedia: TmdbMovieDetails) =>
  (
    await overrideRules({
      mediaType: MediaType.MOVIE,
      is4k: false,
      tmdbMedia,
      requestUser: requester,
      serviceId: 0,
    })
  ).rootFolder;

beforeEach(async () => {
  settings.main.discoverRegion = '';
  settings.main.animeExcludedCountries = [];
  // Anime on; the servers here have no anime library for auto to see.
  settings.main.anime = 'on';
  settings.radarr = [{ id: 0, isDefault: true, is4k: false } as RadarrSettings];
  settings.sonarr = [{ id: 0, isDefault: true, is4k: false } as SonarrSettings];
  requester = await getRepository(User).findOneOrFail({
    where: { email: 'friend@seerr.dev' },
  });
});

describe('an override rule on age ratings', () => {
  it('sends a film rated as the rule says where the rule says', async () => {
    await rule({
      radarrServiceId: 0,
      certification: 'US:G,US:PG',
      rootFolder: '/kids',
    });

    assert.equal(await movieFolder(film({ US: ['PG'] })), '/kids');
    assert.equal(await movieFolder(film({ US: ['R'] })), null);
  });

  it("reads the film's rating as its page does: the first one given", async () => {
    await rule({
      radarrServiceId: 0,
      certification: 'US:PG',
      rootFolder: '/kids',
    });

    assert.equal(await movieFolder(film({ US: ['', 'PG', 'R'] })), '/kids');
    assert.equal(await movieFolder(film({ US: ['', 'R', 'PG'] })), null);
  });

  it("goes by the server's Discover region", async () => {
    settings.main.discoverRegion = 'GB';
    await rule({
      radarrServiceId: 0,
      certification: 'GB:12A',
      rootFolder: '/teens',
    });
    await rule({
      radarrServiceId: 0,
      certification: 'US:PG-13',
      rootFolder: '/us-teens',
    });

    assert.equal(
      await movieFolder(film({ GB: ['12A'], US: ['PG-13'] })),
      '/teens'
    );
    // Rated in the region, so its US rating is ignored.
    assert.equal(await movieFolder(film({ GB: ['15'], US: ['PG-13'] })), null);
  });

  it('falls back to the US rating when the region has none', async () => {
    settings.main.discoverRegion = 'GB';
    await rule({
      radarrServiceId: 0,
      certification: 'GB:PG,US:PG',
      rootFolder: '/kids',
    });

    assert.equal(await movieFolder(film({ GB: [''], US: ['PG'] })), '/kids');
    assert.equal(await movieFolder(film({ US: ['PG'] })), '/kids');
  });

  it('matches a rating only in its own country', async () => {
    settings.main.discoverRegion = 'GB';
    await rule({
      radarrServiceId: 0,
      certification: 'GB:PG',
      rootFolder: '/kids',
    });

    // US "PG" is not British PG.
    assert.equal(await movieFolder(film({ US: ['PG'] })), null);
  });

  it('never matches a title with no rating at all', async () => {
    await rule({
      radarrServiceId: 0,
      certification: 'US:NR',
      rootFolder: '/unrated',
    });

    assert.equal(await movieFolder(film({})), null);
    assert.equal(await movieFolder(film({ US: [''] })), null);
  });

  it('matches a series by its content rating', async () => {
    await rule({
      sonarrServiceId: 0,
      certification: 'US:TV-Y,US:TV-Y7',
      rootFolder: '/kids-tv',
    });

    const folderFor = async (tmdbMedia: TmdbTvDetails) =>
      (
        await overrideRules({
          mediaType: MediaType.TV,
          is4k: false,
          tmdbMedia,
          requestUser: requester,
          serviceId: 0,
        })
      ).rootFolder;

    assert.equal(await folderFor(series({ US: 'TV-Y7' })), '/kids-tv');
    assert.equal(await folderFor(series({ US: 'TV-MA' })), null);
  });

  it('needs every other condition of the rule to match too', async () => {
    await rule({
      radarrServiceId: 0,
      certification: 'US:PG',
      genre: '16',
      rootFolder: '/kids-animation',
    });

    assert.equal(await movieFolder(film({ US: ['PG'] })), null);
    assert.equal(
      await movieFolder({
        ...film({ US: ['PG'] }),
        genres: [{ id: 16, name: 'Animation' }],
      }),
      '/kids-animation'
    );
  });

  it('counts as a condition when choosing the most specific rule', async () => {
    await rule({
      radarrServiceId: 0,
      users: String(requester.id),
      rootFolder: '/friend',
    });
    await rule({
      radarrServiceId: 0,
      users: String(requester.id),
      certification: 'US:G',
      rootFolder: '/friend-kids',
    });

    assert.equal(await movieFolder(film({ US: ['G'] })), '/friend-kids');
    assert.equal(await movieFolder(film({ US: ['R'] })), '/friend');
  });
});

describe("a title's age rating", () => {
  it('is read for the region asked, or else the US', () => {
    const both = film({ DE: ['12'], US: ['PG-13'] });

    assert.deepEqual(titleCertification(both, 'DE'), {
      country: 'DE',
      certification: '12',
    });
    assert.deepEqual(titleCertification(both, 'FR'), {
      country: 'US',
      certification: 'PG-13',
    });
    assert.equal(titleCertification(film({ DE: ['12'] }), 'FR'), undefined);
  });
});

describe("an override rule naming TMDB's anime keyword", () => {
  const ANIME_KEYWORD = { id: 210024, name: 'anime' };
  const ANIMATION = { id: 16, name: 'Animation' };

  /** A series as TMDB describes it. */
  const show = (init: Partial<TmdbTvDetails>) =>
    ({
      id: 3,
      genres: [],
      original_language: 'en',
      origin_country: ['US'],
      keywords: { results: [] },
      ...init,
    }) as unknown as TmdbTvDetails;

  const folderFor = async (
    tmdbMedia: TmdbTvDetails,
    animeSetting: boolean | null = null
  ) =>
    (
      await overrideRules({
        mediaType: MediaType.TV,
        is4k: false,
        tmdbMedia,
        requestUser: requester,
        serviceId: 0,
        animeSetting,
      })
    ).rootFolder;

  beforeEach(async () => {
    await rule({
      sonarrServiceId: 0,
      keywords: '210024',
      rootFolder: '/anime-rule',
    });
    await rule({
      sonarrServiceId: 0,
      genre: '16',
      rootFolder: '/cartoons',
    });
  });

  it('takes anime TMDB tags as anime', async () => {
    assert.equal(
      await folderFor(
        show({
          original_language: 'ja',
          origin_country: ['JP'],
          keywords: { results: [ANIME_KEYWORD] },
        })
      ),
      '/anime-rule'
    );
  });

  it('takes Japanese animation without the keyword as anime too', async () => {
    assert.equal(
      await folderFor(
        show({
          genres: [ANIMATION],
          original_language: 'ja',
          origin_country: ['JP'],
        })
      ),
      '/anime-rule'
    );
  });

  it('takes a title set as anime as anime, keyword or not', async () => {
    assert.equal(
      await folderFor(show({ genres: [ANIMATION] }), true),
      '/anime-rule'
    );
  });

  it('leaves out a title set as not anime, though TMDB tags it', async () => {
    assert.equal(
      await folderFor(
        show({ genres: [ANIMATION], keywords: { results: [ANIME_KEYWORD] } }),
        false
      ),
      '/cartoons'
    );
  });

  it('leaves out anime from a country the server leaves out', async () => {
    settings.main.animeExcludedCountries = ['US'];
    assert.equal(
      await folderFor(
        show({ genres: [ANIMATION], keywords: { results: [ANIME_KEYWORD] } })
      ),
      '/cartoons'
    );
  });

  it('matches nothing while anime is off, and anime goes by the other rules', async () => {
    settings.main.anime = 'off';
    const tagged = show({
      genres: [ANIMATION],
      original_language: 'ja',
      origin_country: ['JP'],
      keywords: { results: [ANIME_KEYWORD] },
    });
    assert.equal(await folderFor(tagged), '/cartoons');
    assert.equal(await folderFor(tagged, true), '/cartoons');
  });

  it('sets no anime type while anime is off, but keeps a daily one', async () => {
    await rule({ sonarrServiceId: 0, language: 'ko', seriesType: 'anime' });
    await rule({ sonarrServiceId: 0, language: 'fr', seriesType: 'daily' });
    const typeFor = async (language: string) =>
      (
        await overrideRules({
          mediaType: MediaType.TV,
          is4k: false,
          tmdbMedia: show({ original_language: language }),
          requestUser: requester,
          serviceId: 0,
        })
      ).seriesType;

    assert.equal(await typeFor('ko'), 'anime');
    settings.main.anime = 'off';
    assert.equal(await typeFor('ko'), null);
    assert.equal(await typeFor('fr'), 'daily');
  });

  it('turns auto on by itself, with no anime library on any server, and matches', async () => {
    settings.main.anime = 'auto';
    assert.equal(settings.animeOn, true);
    assert.equal(
      await folderFor(
        show({
          genres: [ANIMATION],
          original_language: 'ja',
          origin_country: ['JP'],
        })
      ),
      '/anime-rule'
    );

    // Deleted, auto is off again and anime goes by the other rules.
    const repository = getRepository(OverrideRule);
    await repository.remove(
      await repository.findOneByOrFail({ keywords: '210024' })
    );
    assert.equal(settings.animeOn, false);
    assert.equal(
      await folderFor(
        show({
          genres: [ANIMATION],
          original_language: 'ja',
          origin_country: ['JP'],
        })
      ),
      '/cartoons'
    );
  });

  it('turns auto on for a rule setting the anime type, until it is changed', async () => {
    settings.main.anime = 'auto';
    const repository = getRepository(OverrideRule);
    await repository.remove(await repository.find());
    assert.equal(settings.animeOn, false);

    const typed = await rule({
      sonarrServiceId: 0,
      language: 'ko',
      seriesType: 'anime',
    });
    assert.equal(settings.animeOn, true);
    assert.equal(
      (
        await overrideRules({
          mediaType: MediaType.TV,
          is4k: false,
          tmdbMedia: show({ original_language: 'ko' }),
          requestUser: requester,
          serviceId: 0,
        })
      ).seriesType,
      'anime'
    );

    typed.seriesType = 'daily';
    await repository.save(typed);
    assert.equal(settings.animeOn, false);
  });

  it('is read again at startup', async () => {
    settings.main.anime = 'auto';
    setAnimeRulesSetUp(false);
    assert.equal(settings.animeOn, false);
    assert.equal(await refreshAnimeRules(), true);
    assert.equal(settings.animeOn, true);
  });

  it('still matches on its other keywords for anything else', async () => {
    await rule({
      sonarrServiceId: 0,
      keywords: '210024,9951',
      rootFolder: '/anime-or-mecha',
    });
    assert.equal(
      await folderFor(
        show({ keywords: { results: [{ id: 9951, name: 'mecha' }] } })
      ),
      '/anime-or-mecha'
    );
  });

  it('goes by the decision for a movie on a server without anime settings', async () => {
    await rule({
      radarrServiceId: 0,
      keywords: '210024',
      rootFolder: '/anime-movies',
    });
    const japanese = {
      ...film({}),
      genres: [ANIMATION],
      original_language: 'ja',
    } as TmdbMovieDetails;
    assert.equal(await movieFolder(japanese), '/anime-movies');
    assert.equal(
      await movieFolder({
        ...film({}),
        production_countries: [{ iso_3166_1: 'US', name: 'United States' }],
        keywords: { keywords: [ANIME_KEYWORD] },
      } as TmdbMovieDetails),
      '/anime-movies'
    );
    settings.main.animeExcludedCountries = ['US'];
    assert.equal(
      await movieFolder({
        ...film({}),
        production_countries: [{ iso_3166_1: 'US', name: 'United States' }],
        keywords: { keywords: [ANIME_KEYWORD] },
      } as TmdbMovieDetails),
      null
    );
  });
});

describe('an override rule on production countries', () => {
  const madeIn = (codes: string[], origin?: string[]) =>
    ({
      ...film({}),
      production_countries: codes.map((iso_3166_1) => ({
        iso_3166_1,
        name: iso_3166_1,
      })),
      ...(origin ? { origin_country: origin } : {}),
    }) as TmdbMovieDetails;

  it('sends a film made in any chosen country where the rule says', async () => {
    await rule({ radarrServiceId: 0, country: 'KR,FR', rootFolder: '/world' });

    assert.equal(await movieFolder(madeIn(['FR'])), '/world');
    assert.equal(await movieFolder(madeIn(['US', 'KR'])), '/world');
    assert.equal(await movieFolder(madeIn(['US'])), null);
  });

  it('never matches a title with no country', async () => {
    await rule({ radarrServiceId: 0, country: 'FR', rootFolder: '/world' });

    assert.equal(await movieFolder(madeIn([])), null);
  });

  it("matches a series by its origin country as well as where it's made", async () => {
    await rule({ sonarrServiceId: 0, country: 'GB', rootFolder: '/british' });

    const folderFor = async (tmdbMedia: TmdbTvDetails) =>
      (
        await overrideRules({
          mediaType: MediaType.TV,
          is4k: false,
          tmdbMedia,
          requestUser: requester,
          serviceId: 0,
        })
      ).rootFolder;

    assert.equal(
      await folderFor({
        ...series({}),
        origin_country: ['GB'],
        production_countries: [],
      } as TmdbTvDetails),
      '/british'
    );
    assert.equal(
      await folderFor({
        ...series({}),
        origin_country: ['US'],
        production_countries: [{ iso_3166_1: 'GB', name: 'United Kingdom' }],
      } as TmdbTvDetails),
      '/british'
    );
    assert.equal(
      await folderFor({
        ...series({}),
        origin_country: ['US'],
        production_countries: [],
      } as TmdbTvDetails),
      null
    );
  });

  it('needs every other condition of the rule to match too', async () => {
    await rule({
      radarrServiceId: 0,
      country: 'FR',
      genre: '99',
      rootFolder: '/french-documentaries',
    });

    assert.equal(await movieFolder(madeIn(['FR'])), null);
    assert.equal(
      await movieFolder({
        ...madeIn(['FR']),
        genres: [{ id: 99, name: 'Documentary' }],
      }),
      '/french-documentaries'
    );
  });

  it('counts as a condition when choosing the most specific rule', async () => {
    await rule({
      radarrServiceId: 0,
      users: String(requester.id),
      rootFolder: '/friend',
    });
    await rule({
      radarrServiceId: 0,
      users: String(requester.id),
      country: 'JP',
      rootFolder: '/friend-japan',
    });

    assert.equal(await movieFolder(madeIn(['JP'])), '/friend-japan');
    assert.equal(await movieFolder(madeIn(['DE'])), '/friend');
  });
});

describe("a title's production countries", () => {
  it('combine where it was made and its origin countries', () => {
    assert.deepEqual(
      [
        ...titleCountries({
          ...film({}),
          production_countries: [{ iso_3166_1: 'FR', name: 'France' }],
          origin_country: ['BE', 'FR'],
        } as TmdbMovieDetails),
      ],
      ['FR', 'BE']
    );
  });
});

describe("a rule's countries as saved", () => {
  it('are two-letter codes in capitals, each once', () => {
    assert.equal(formatRuleCountries(' jp, KR,jp,,Korea,K1 '), 'JP,KR');
  });

  it('are none when nothing valid is given', () => {
    assert.equal(formatRuleCountries(''), null);
    assert.equal(formatRuleCountries(null), null);
    assert.equal(formatRuleCountries('Nowhere'), null);
  });
});

describe("an override rule's tags", () => {
  const tagsFor = async (
    tmdbMedia: TmdbTvDetails,
    {
      tags = null as number[] | null,
      animeSetting = null as boolean | null,
    } = {}
  ) =>
    (
      await overrideRules({
        mediaType: MediaType.TV,
        is4k: false,
        tmdbMedia,
        requestUser: requester,
        serviceId: 0,
        tags,
        animeSetting,
      })
    ).tags;

  beforeEach(async () => {
    settings.sonarr = [
      {
        id: 0,
        isDefault: true,
        is4k: false,
        tags: [1, 2],
        animeTags: [5],
      } as SonarrSettings,
    ];
    await rule({ sonarrServiceId: 0, language: 'en', tags: '2,9' });
  });

  it("add to the server's tags rather than replacing them", async () => {
    assert.deepEqual(await tagsFor(series({})), [1, 2, 9]);
  });

  it("add to the server's anime tags for anime", async () => {
    await rule({ sonarrServiceId: 0, keywords: '210024', tags: '9' });
    assert.deepEqual(await tagsFor(series({}), { animeSetting: true }), [5, 9]);
  });

  it('add to the tags the requester chose instead, when they chose some', async () => {
    assert.deepEqual(await tagsFor(series({}), { tags: [7] }), [7, 2, 9]);
  });
});
