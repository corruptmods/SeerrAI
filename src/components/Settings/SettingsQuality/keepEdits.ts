/**
 * `now` as loaded, except values edited since `before` was loaded and not saved
 * yet: a check or an undo must not wipe them.
 */
export const keepEdits = <T extends object>(
  mine: T | null,
  before: T | undefined,
  now: T
): T => {
  const kept = { ...now };
  for (const key of Object.keys(now) as (keyof T)[]) {
    if (
      mine &&
      before &&
      key in mine &&
      key in before &&
      JSON.stringify(mine[key]) !== JSON.stringify(before[key])
    ) {
      kept[key] = mine[key];
    }
  }
  return kept;
};
