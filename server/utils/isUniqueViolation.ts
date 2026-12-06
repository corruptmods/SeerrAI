/**
 * Whether a database error is a unique-constraint violation, on either engine.
 * Postgres and SQLite report it differently, and checking only one (e.g.
 * SQLite's error code) silently misclassifies the other.
 */
export const isUniqueViolation = (e: unknown): boolean => {
  if (!e || typeof e !== 'object') {
    return false;
  }

  const error = e as {
    code?: string;
    message?: string;
    driverError?: { code?: string; message?: string };
  };

  const driver = error.driverError ?? error;

  // Postgres: unique_violation
  if (driver.code === '23505') {
    return true;
  }

  // SQLite (better-sqlite3): the extended result code of a unique or primary
  // key violation
  if (
    driver.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    driver.code === 'SQLITE_CONSTRAINT_PRIMARYKEY'
  ) {
    return true;
  }

  const message = driver.message ?? error.message ?? '';

  return /UNIQUE constraint failed|duplicate key value/i.test(message);
};
