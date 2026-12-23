/**
 * Something worked out from a response, once per response however many
 * components ask: every card on a page shares the same one.
 */
export const derivedFrom = <Source extends object, Result>(
  make: (source: Source | undefined) => Result
): ((source: Source | undefined) => Result) => {
  const made = new WeakMap<Source, Result>();
  const empty = make(undefined);
  return (source) => {
    if (!source) {
      return empty;
    }
    let result = made.get(source);
    if (result === undefined) {
      result = make(source);
      made.set(source, result);
    }
    return result;
  };
};
