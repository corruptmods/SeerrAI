import { DiscoverSliderType } from '@server/constants/discover';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  firstRowUrls,
  posterRow,
  RECENTLY_ADDED_URL,
  recentRequestsUrl,
  rowPageUrl,
} from './homeRows';

const TODAY = '2026-11-05';
const sees = {
  today: TODAY,
  music: true,
  suggested: true,
  recentlyAdded: true,
};
const row = (type: DiscoverSliderType, data?: string) => ({
  id: 7,
  type,
  data,
  enabled: true,
});

describe('home page rows', () => {
  it('asks for what each poster row shows', () => {
    const asks = (type: DiscoverSliderType, data?: string) => {
      const found = posterRow(row(type, data), TODAY);
      assert.ok(found);
      return [rowPageUrl(found, 1), found.linkUrl];
    };
    assert.deepEqual(asks(DiscoverSliderType.TRENDING), [
      '/api/v1/discover/trending?page=1',
      '/discover/trending',
    ]);
    assert.deepEqual(asks(DiscoverSliderType.UPCOMING_TV), [
      `/api/v1/discover/tv?page=1&firstAirDateGte=${TODAY}`,
      `/discover/tv?firstAirDateGte=${TODAY}`,
    ]);
    assert.deepEqual(asks(DiscoverSliderType.ANIME), [
      '/api/v1/discover/anime?page=1&show=airing&season=2026-fall',
      '/discover/anime',
    ]);
    assert.deepEqual(asks(DiscoverSliderType.TMDB_MOVIE_KEYWORD, '12,34'), [
      '/api/v1/discover/movies?page=1&keywords=12%2C34',
      '/discover/movies?keywords=12,34',
    ]);
    assert.deepEqual(asks(DiscoverSliderType.TMDB_TV_GENRE, '18'), [
      '/api/v1/discover/tv?page=1&genre=18',
      '/discover/tv?genre=18',
    ]);
    assert.deepEqual(asks(DiscoverSliderType.TMDB_NETWORK, '213'), [
      '/api/v1/discover/tv/network/213?page=1',
      '/discover/tv/network/213',
    ]);
    assert.deepEqual(asks(DiscoverSliderType.TMDB_PERSON, '7,8'), [
      '/api/v1/discover/people?page=1&ids=7%2C8&first=tv',
      '/discover/people?ids=7%2C8&first=tv',
    ]);
    assert.deepEqual(asks(DiscoverSliderType.TMDB_SEARCH, 'lantern song'), [
      '/api/v1/search?page=1&query=lantern%20song',
      '/search?query=lantern%20song',
    ]);
    assert.equal(posterRow(row(DiscoverSliderType.STUDIOS), TODAY), undefined);
  });

  it('starts early only on the first rows the person sees', () => {
    const sliders = [
      row(DiscoverSliderType.DELETING_SOON),
      row(DiscoverSliderType.SUGGESTED),
      row(DiscoverSliderType.RECENTLY_ADDED),
      row(DiscoverSliderType.MUSIC_TRENDING),
      row(DiscoverSliderType.RECENT_REQUESTS),
      row(DiscoverSliderType.TRENDING),
    ];
    assert.deepEqual(firstRowUrls(sliders, sees), [
      '/api/v1/discover/suggested?page=1',
      RECENTLY_ADDED_URL,
    ]);
    assert.deepEqual(
      firstRowUrls(sliders, {
        ...sees,
        music: false,
        suggested: false,
        recentlyAdded: false,
      }),
      [recentRequestsUrl(), '/api/v1/discover/trending?page=1']
    );
  });

  it('asks once for the big title and the Trending row', () => {
    assert.deepEqual(
      firstRowUrls(
        [
          row(DiscoverSliderType.SPOTLIGHT),
          row(DiscoverSliderType.TRENDING),
          row(DiscoverSliderType.RECENTLY_ADDED),
        ],
        sees
      ),
      [
        rowPageUrl(posterRow(row(DiscoverSliderType.TRENDING), TODAY)!, 1),
        RECENTLY_ADDED_URL,
      ]
    );
  });
});
