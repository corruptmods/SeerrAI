import type { Crew } from '@server/models/common';
import groupBy from 'lodash/groupBy';

const priorityJobs = [
  'Director',
  'Creator',
  'Screenplay',
  'Writer',
  'Composer',
  'Editor',
  'Producer',
  'Co-Producer',
  'Executive Producer',
  'Animation',
];

export const sortCrewPriority = (crew: Crew[]): Crew[] => {
  return crew
    .filter((person) => priorityJobs.includes(person.job))
    .sort((a, b) => {
      const aScore = priorityJobs.findIndex((job) => job.includes(a.job));
      const bScore = priorityJobs.findIndex((job) => job.includes(b.job));

      return aScore - bScore;
    });
};

/** Someone who made a film or series. */
export interface Maker {
  id: number;
  name: string;
}

/** More than this many is a team, whose other titles have little in common. */
const MOST_MAKERS = 3;

/**
 * Who to offer more from: a series' creators or a film's directors; without
 * any (or with a whole team of them), who wrote it.
 */
export const makersOf = (
  crew: Pick<Crew, 'id' | 'name' | 'job'>[],
  createdBy: Maker[] = []
): Maker[] => {
  const doing = (...jobs: string[]) =>
    crew.filter((person) => jobs.includes(person.job));
  for (const group of [
    createdBy,
    doing('Creator'),
    doing('Director'),
    doing('Writer', 'Screenplay'),
  ]) {
    const people = [
      ...new Map(group.map(({ id, name }) => [id, { id, name }])).values(),
    ];
    if (people.length && people.length <= MOST_MAKERS) {
      return people;
    }
  }
  return [];
};

/**
 * A person's titles, most voted first, each once with its parts or jobs
 * (`field`) joined. By type too: a film and a series can share a TMDB id.
 */
export const mergeCredits = <
  K extends string,
  T extends { id: number; mediaType?: string; voteCount?: number } & {
    [P in K]?: string;
  },
>(
  credits: T[],
  mediaType: 'all' | 'movie' | 'tv',
  field: K
): T[] =>
  Object.values(
    groupBy(
      credits.filter(
        (media) => mediaType === 'all' || media.mediaType === mediaType
      ),
      (media) => `${media.mediaType}:${media.id}`
    )
  )
    .map((same) => ({
      ...same[0],
      [field]: same.map((credit) => credit[field]).join(', '),
    }))
    .sort((a, b) => (b.voteCount ?? 0) - (a.voteCount ?? 0));
