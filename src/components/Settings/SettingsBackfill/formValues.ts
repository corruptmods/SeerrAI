import type { BackfillSettings } from '@server/lib/settings';
import { get, omit } from 'lodash';

export interface ShownBackfillSettings extends Omit<
  BackfillSettings,
  'prowlarr'
> {
  prowlarr: BackfillSettings['prowlarr'] & { hasApiKey: boolean };
  torrentClients: { id: number; name: string }[];
  usenetClients: { id: number; name: string }[];
}

/**
 * The chosen client, or "Not used" for none or a removed one, so the form can
 * still be saved.
 */
const chosen = (id: number | null, clients: { id: number }[]): number | '' =>
  id !== null && clients.some((c) => c.id === id) ? id : '';

/**
 * The form's own values. Blocked Groups, Download Check, Prowlarr and the
 * clients are saved elsewhere: here, a change to them would reset the form.
 */
export const backfillFormValues = (data: ShownBackfillSettings) => ({
  ...omit(data, [
    'blockedGroups',
    'downloadCheck',
    'prowlarr',
    'torrentClients',
    'usenetClients',
  ]),
  torrentClientId: chosen(data.torrentClientId, data.torrentClients),
  usenetClientId: chosen(data.usenetClientId, data.usenetClients),
  catchNewRecheck: data.catchNew.recheckHours.join(', '),
});

export type BackfillFormValues = ReturnType<typeof backfillFormValues>;

/** Lowest, highest, and whether only whole numbers do; as the server checks. */
type Limit = readonly [min: number, max: number, whole?: boolean];

const LIMITS = {
  stuckAfterHours: [1, 720, true],
  newReleaseWaitHours: [0, 720, true],
  searchesPerScan: [1, 50, true],
  researchAfterDays: [1, 365, true],
  'autoApprove.minScore': [-10_000_000, 10_000_000, true],
  'autoApprove.maxSizeGb': [1, 10_000],
  maxActiveJobs: [1, 10, true],
  maxMovieJobs: [1, 10, true],
  maxMusicJobs: [1, 10, true],
  minFreeSpaceGb: [0, 100_000],
  stallHours: [0, 720, true],
  slowHours: [0, 2160, true],
  failedPerDay: [1, 50, true],
  historyDays: [0, 3650, true],
  'stepDown.days': [7, 365, true],
  'catchNew.firstCheckHours': [0, 48],
  'catchNew.aiAfterHours': [1, 168],
  'agent.maxAutoRunsPerDay': [0, 200, true],
  'agent.maxGrabsPerDay': [0, 200, true],
  'agent.failedReplacementsPerDay': [1, 20, true],
  'agent.maxSteps': [5, 80, true],
  'agent.autoContinue': [0, 10, true],
  'agent.maxSizeGb': [1, 10_000],
  'agent.keepDays': [0, 3650, true],
} as const satisfies Record<string, Limit>;

export type NumberField = keyof typeof LIMITS;

export type BackfillProblem =
  | { kind: 'number'; min: number; max: number; whole: boolean }
  | { kind: 'category' }
  | { kind: 'recheck' };

/** The recheck hours as typed: numbers with commas or spaces between. */
export const recheckHours = (typed: string): number[] =>
  typed
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);

/**
 * What the server would refuse, by field, so the page can show where. A value
 * that was never sent is left to the server's default.
 */
export const backfillProblems = (
  values: BackfillFormValues
): Record<string, BackfillProblem> => {
  const problems: Record<string, BackfillProblem> = {};
  for (const [name, limit] of Object.entries(LIMITS) as [
    NumberField,
    Limit,
  ][]) {
    const value: unknown = get(values, name);
    if (value === undefined || value === null) continue;
    const [min, max, whole = false] = limit;
    const n = Number(value);
    if (!(n >= min && n <= max) || (whole && !Number.isInteger(n))) {
      problems[name] = { kind: 'number', min, max, whole };
    }
  }
  if (
    values.category !== undefined &&
    !/^[\w.-]{1,60}$/.test(values.category.trim())
  ) {
    problems.category = { kind: 'category' };
  }
  const hours = recheckHours(values.catchNewRecheck);
  if (hours.length > 6 || hours.some((h) => !(h >= 0 && h <= 168))) {
    problems.catchNewRecheck = { kind: 'recheck' };
  }
  return problems;
};
