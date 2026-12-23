import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';

/**
 * How many of a query's rows meet each condition, in one query. Conditions are
 * SQL and must not hold anything a person sent.
 */
export const countEach = async <Name extends string>(
  query: SelectQueryBuilder<ObjectLiteral>,
  conditions: Record<Name, string>
): Promise<Record<Name, number>> => {
  const names = Object.keys(conditions) as Name[];
  for (const name of names) {
    query.addSelect(`COUNT(CASE WHEN ${conditions[name]} THEN 1 END)`, name);
  }
  // PostgreSQL answers counts as text.
  const row = await query.getRawOne<Record<Name, string | number>>();
  return Object.fromEntries(
    names.map((name) => [name, Number(row?.[name] ?? 0)])
  ) as Record<Name, number>;
};
