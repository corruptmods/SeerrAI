import { mock } from 'node:test';

/**
 * Real time, not a number of ticks: a fast machine ran through any number of
 * them while the database was still answering.
 */
const GIVE_UP_MS = 60_000;

export async function runWithMockTimers<T>(
  runFn: () => Promise<T>,
  tickMs = 4000
): Promise<T> {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let settled = false;
    const runPromise = runFn();
    runPromise
      .catch(() => undefined)
      .finally(() => {
        settled = true;
      });
    const startedAt = Date.now();
    while (!settled && Date.now() - startedAt < GIVE_UP_MS) {
      await new Promise((resolve) => setImmediate(resolve));
      mock.timers.tick(tickMs);
    }
    // The final tick may have settled runPromise, but `settled` updates in a
    // microtask; yield once more so a resolve on the last iteration isn't
    // missed.
    await new Promise((resolve) => setImmediate(resolve));
    if (!settled) {
      throw new Error(
        `runWithMockTimers: promise did not settle in ${GIVE_UP_MS / 1000} s`
      );
    }
    return await runPromise;
  } finally {
    mock.timers.reset();
  }
}
