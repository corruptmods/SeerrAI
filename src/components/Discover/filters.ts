import {
  MAX_STREAMING_SERVICES,
  leftOutServices,
  readServiceIds,
} from '@server/constants/streamingServices';
import type { ParsedUrlQuery } from 'querystring';

/*
 * Discover filters read from the URL. Kept out of constants.ts (imported by
 * every slider) and free of a schema library, since every field is an
 * optional string and these pages are the most opened.
 */

/** In the order they go into the API request. */
const TEXT_FILTERS = [
  'sortBy',
  'primaryReleaseDateGte',
  'primaryReleaseDateLte',
  'firstAirDateGte',
  'firstAirDateLte',
  'studio',
  'genre',
  'status',
  'keywords',
  'excludeKeywords',
  'language',
  'withRuntimeGte',
  'withRuntimeLte',
  'voteAverageGte',
  'voteAverageLte',
  'voteCountGte',
  'voteCountLte',
  'watchProviders',
  'excludeWatchProviders',
  'watchRegion',
  'certification',
  'certificationGte',
  'certificationLte',
  'certificationCountry',
] as const;

export type FilterOptions = {
  [K in (typeof TEXT_FILTERS)[number]]?: string;
} & { certificationMode?: 'exact' | 'range' };

/** A URL filter value; a repeated parameter uses its first value. */
const textOf = (value: string | string[] | undefined): string | undefined => {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' ? first : undefined;
};

export const prepareFilterValues = (
  inputValues: ParsedUrlQuery
): FilterOptions => {
  const filterValues: FilterOptions = {};

  for (const name of TEXT_FILTERS) {
    let value = textOf(inputValues[name]);
    if (name === 'excludeWatchProviders') {
      // Drop invalid or also-included IDs so a mistyped link still opens.
      value = leftOutServices(filterValues.watchProviders, value).join('|');
    }
    if (value) {
      filterValues[name] = value;
    }
  }

  const mode = textOf(inputValues.certificationMode);
  if (mode === 'exact' || mode === 'range') {
    filterValues.certificationMode = mode;
  } else if (filterValues.certification) {
    filterValues.certificationMode = 'exact';
  } else if (filterValues.certificationGte || filterValues.certificationLte) {
    filterValues.certificationMode = 'range';
  }

  return filterValues;
};

export const countActiveFilters = (filterValues: FilterOptions): number => {
  let totalCount = 0;
  const clonedFilters = Object.assign({}, filterValues);

  if (clonedFilters.voteAverageGte || filterValues.voteAverageLte) {
    totalCount += 1;
    delete clonedFilters.voteAverageGte;
    delete clonedFilters.voteAverageLte;
  }

  if (clonedFilters.voteCountGte || filterValues.voteCountLte) {
    totalCount += 1;
    delete clonedFilters.voteCountGte;
    delete clonedFilters.voteCountLte;
  }

  if (clonedFilters.withRuntimeGte || filterValues.withRuntimeLte) {
    totalCount += 1;
    delete clonedFilters.withRuntimeGte;
    delete clonedFilters.withRuntimeLte;
  }

  // The region belongs to the service filters, not a filter of its own.
  delete clonedFilters.watchRegion;

  if (
    clonedFilters.certification ||
    clonedFilters.certificationGte ||
    clonedFilters.certificationLte ||
    clonedFilters.certificationCountry
  ) {
    totalCount += 1;
    delete clonedFilters.certification;
    delete clonedFilters.certificationGte;
    delete clonedFilters.certificationLte;
    delete clonedFilters.certificationCountry;
  }

  delete clonedFilters.certificationMode;
  totalCount += Object.keys(clonedFilters).length;

  return totalCount;
};

/* Streaming services: each is included, excluded or neither; a click cycles. */

export type ServiceChoice = 'on' | 'notOn' | undefined;

export interface ChosenServices {
  on: number[];
  notOn: number[];
}

export const servicesOf = (filters: FilterOptions): ChosenServices => ({
  on: readServiceIds(filters.watchProviders),
  notOn: leftOutServices(filters.watchProviders, filters.excludeWatchProviders),
});

export const serviceChoiceOf = (
  services: ChosenServices,
  id: number
): ServiceChoice =>
  services.on.includes(id)
    ? 'on'
    : services.notOn.includes(id)
      ? 'notOn'
      : undefined;

/** Cycles included → excluded → neither. */
export const nextServiceChoice = (choice: ServiceChoice): ServiceChoice =>
  choice === undefined ? 'on' : choice === 'on' ? 'notOn' : undefined;

export const chooseService = (
  services: ChosenServices,
  id: number,
  choice: ServiceChoice
): ChosenServices => {
  const on = services.on.filter((other) => other !== id);
  const notOn = services.notOn.filter((other) => other !== id);
  if (choice === 'on') on.push(id);
  if (choice === 'notOn') notOn.push(id);
  return { on, notOn };
};

/**
 * Select all: every listed service is shown, up to the most a filter keeps.
 * Services left out stay left out.
 */
export const chooseAllServices = (
  services: ChosenServices,
  listed: number[]
): ChosenServices => ({
  on: listed
    .filter((id) => !services.notOn.includes(id))
    .slice(0, MAX_STREAMING_SERVICES),
  notOn: services.notOn,
});

/** Whether select all would change anything. */
export const allServicesChosen = (
  services: ChosenServices,
  listed: number[]
): boolean => {
  const all = chooseAllServices(services, listed).on;
  return all.every((id) => services.on.includes(id));
};

/** URL service filters; the region is dropped when no service is chosen. */
export const serviceFilters = (
  region: string,
  { on, notOn }: ChosenServices
): Pick<
  FilterOptions,
  'watchRegion' | 'watchProviders' | 'excludeWatchProviders'
> => ({
  watchRegion: on.length || notOn.length ? region : undefined,
  watchProviders: on.length ? on.join('|') : undefined,
  excludeWatchProviders: notOn.length ? notOn.join('|') : undefined,
});
