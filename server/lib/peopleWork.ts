import type {
  TmdbPersonCombinedCredits,
  TmdbPersonCreditCrew,
} from '@server/api/themoviedb/interfaces';

/**
 * What a person made, by TMDB's credits: series they created, films they
 * directed or wrote. Producers and episode writers are left out: a long series
 * credits dozens, whose other titles have little to do with it.
 */
const MADE_BY = {
  tv: ['Creator'],
  movie: ['Director', 'Writer', 'Screenplay'],
} as const;

/** Fewer votes than this is mostly shorts, student films and mistakes. */
const FEWEST_VOTES = 10;
/** New titles have had no time to be voted on. */
const NEW_FOR_MS = 90 * 24 * 60 * 60 * 1000;

export type WorkType = 'movie' | 'tv';

export interface TitleRef {
  type: WorkType;
  id: number;
}

const typeOf = (credit: TmdbPersonCreditCrew): WorkType | undefined =>
  credit.media_type === 'movie' || credit.media_type === 'tv'
    ? credit.media_type
    : undefined;

const dateOf = (credit: TmdbPersonCreditCrew) =>
  (credit.media_type === 'tv' ? credit.first_air_date : credit.release_date) ||
  '';

/**
 * The titles these people made, each once, newest first; those of the type
 * `first` before the rest, and without `except` (the page they are shown on).
 */
export const worksOf = (
  people: Pick<TmdbPersonCombinedCredits, 'crew'>[],
  { first, except }: { first?: WorkType; except?: TitleRef } = {},
  now = Date.now()
): TmdbPersonCreditCrew[] => {
  const works = new Map<string, TmdbPersonCreditCrew>();
  for (const credit of people.flatMap((person) => person.crew)) {
    const type = typeOf(credit);
    const date = dateOf(credit);
    if (
      !type ||
      credit.adult ||
      !credit.poster_path ||
      !date ||
      !(MADE_BY[type] as readonly string[]).includes(credit.job) ||
      (except?.type === type && except.id === credit.id) ||
      (credit.vote_count < FEWEST_VOTES && Date.parse(date) < now - NEW_FOR_MS)
    ) {
      continue;
    }
    works.set(`${type}:${credit.id}`, credit);
  }
  return [...works.values()].sort(
    (a, b) =>
      Number(typeOf(b) === first) - Number(typeOf(a) === first) ||
      dateOf(b).localeCompare(dateOf(a))
  );
};
