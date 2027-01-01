import type { TmdbPersonCreditCrew } from '@server/api/themoviedb/interfaces';
import { worksOf } from '@server/lib/peopleWork';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const NOW = Date.parse('2026-06-01');

const credit = (
  id: number,
  media_type: 'movie' | 'tv',
  job: string,
  date: string,
  more: Partial<TmdbPersonCreditCrew> = {}
) =>
  ({
    id,
    media_type,
    job,
    [media_type === 'tv' ? 'first_air_date' : 'release_date']: date,
    poster_path: '/p.jpg',
    vote_count: 500,
    adult: false,
    ...more,
  }) as TmdbPersonCreditCrew;

const ids = (
  crew: TmdbPersonCreditCrew[],
  options?: Parameters<typeof worksOf>[1]
) =>
  worksOf([{ crew }], options, NOW).map((work) => [work.media_type, work.id]);

describe('what a person made', () => {
  it('is series created, and films directed or written, newest first', () => {
    assert.deepEqual(
      ids([
        credit(1, 'tv', 'Creator', '2018-10-12'),
        credit(2, 'tv', 'Creator', '2023-10-12'),
        credit(3, 'movie', 'Director', '2019-11-08'),
        credit(4, 'movie', 'Screenplay', '2016-04-08'),
        // A guest on someone else's.
        credit(5, 'tv', 'Writer', '2021-01-01'),
        credit(6, 'movie', 'Executive Producer', '2025-01-01'),
        credit(7, 'movie', 'Thanks', '2025-01-01'),
      ]),
      [
        ['tv', 2],
        ['movie', 3],
        ['tv', 1],
        ['movie', 4],
      ]
    );
  });

  it('lists each title once, whatever its jobs', () => {
    assert.deepEqual(
      ids([
        credit(3, 'movie', 'Director', '2019-11-08'),
        credit(3, 'movie', 'Writer', '2019-11-08'),
        // A series can have a film's number.
        credit(3, 'tv', 'Creator', '2018-11-08'),
      ]),
      [
        ['movie', 3],
        ['tv', 3],
      ]
    );
  });

  it('puts the page’s own kind first, without the page’s own title', () => {
    const crew = [
      credit(1, 'tv', 'Creator', '2018-10-12'),
      credit(2, 'tv', 'Creator', '2020-10-12'),
      credit(1, 'movie', 'Director', '2025-11-08'),
    ];
    assert.deepEqual(
      ids(crew, { first: 'tv', except: { type: 'tv', id: 1 } }),
      [
        ['tv', 2],
        ['movie', 1],
      ]
    );
    assert.deepEqual(
      ids(crew, { first: 'movie', except: { type: 'movie', id: 1 } }),
      [
        ['tv', 2],
        ['tv', 1],
      ]
    );
  });

  it('leaves out what is barely known, but not what is new or to come', () => {
    assert.deepEqual(
      ids([
        credit(1, 'movie', 'Director', '2001-01-01', { vote_count: 2 }),
        credit(2, 'movie', 'Director', '2026-05-20', { vote_count: 0 }),
        credit(3, 'movie', 'Director', '2027-03-12', { vote_count: 0 }),
        credit(4, 'movie', 'Director', '', { vote_count: 0 }),
        credit(5, 'movie', 'Director', '2020-01-01', {
          poster_path: undefined,
        }),
        credit(6, 'movie', 'Director', '2020-01-01', { adult: true }),
      ]),
      [
        ['movie', 3],
        ['movie', 2],
      ]
    );
  });
});
