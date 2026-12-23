import { MediaRequestStatus, MediaStatus } from '@server/constants/media';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { airedEpisodes, seasonState } from './seasonState';

describe('where a season stands', () => {
  it("goes by the season's own status first", () => {
    const { APPROVED, PENDING, DECLINED } = MediaRequestStatus;
    assert.equal(seasonState(MediaStatus.AVAILABLE, APPROVED), 'available');
    assert.equal(
      seasonState(MediaStatus.PARTIALLY_AVAILABLE, APPROVED),
      'partial'
    );
    assert.equal(seasonState(MediaStatus.PROCESSING, undefined), 'requested');
    assert.equal(seasonState(MediaStatus.PENDING, undefined), 'pending');
    assert.equal(seasonState(MediaStatus.DELETED, undefined), 'deleted');
    assert.equal(seasonState(MediaStatus.DELETED, APPROVED), 'requested');
    assert.equal(seasonState(undefined, APPROVED), 'requested');
    assert.equal(seasonState(undefined, PENDING), 'pending');
    assert.equal(seasonState(undefined, DECLINED), 'none');
    assert.equal(seasonState(undefined, undefined), 'none');
  });
});

describe('episodes of a season that have aired', () => {
  const now = Date.parse('2026-06-01');
  const season = (seasonNumber: number, airDate: string | null = null) => ({
    seasonNumber,
    episodeCount: 10,
    airDate,
  });
  const last = { seasonNumber: 3, episodeNumber: 4 };

  it('stops at the last one aired', () => {
    assert.equal(airedEpisodes(season(2, '2024-01-01'), last, now), 10);
    assert.equal(airedEpisodes(season(3, '2026-05-01'), last, now), 4);
    assert.equal(airedEpisodes(season(4, '2027-01-01'), last, now), 0);
    assert.equal(airedEpisodes(season(4), last, now), 0);
  });

  it("goes by the episodes' own dates where known", () => {
    const dated = { ...season(4), episodesAired: 7 };
    assert.equal(airedEpisodes(dated, last, now), 7);
    assert.equal(airedEpisodes({ ...dated, episodesAired: 0 }, last, now), 0);
  });

  it('counts all of a season without a date that has episodes here', () => {
    assert.equal(
      airedEpisodes({ ...season(4), episodesHere: 6 }, last, now),
      10
    );
  });

  it('counts all when the last one aired says nothing about it', () => {
    assert.equal(airedEpisodes(season(3), undefined, now), 10);
    assert.equal(airedEpisodes(season(0), last, now), 10);
    // Numbered by another source: it has started, so it isn't to come.
    assert.equal(airedEpisodes(season(4, '2026-01-01'), last, now), 10);
  });
});
