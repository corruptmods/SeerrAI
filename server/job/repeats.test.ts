import schedule from 'node-schedule';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// node-schedule is patched to read schedules with a newer cron-parser. What it
// checks to tell a repeating job from a one-time one is part of that patch.
describe('a scheduled job', () => {
  it('runs again after its first run', { timeout: 10_000 }, async () => {
    let runs = 0;
    const job = await new Promise<schedule.Job>((resolve) => {
      const repeating = schedule.scheduleJob('* * * * * *', () => {
        runs += 1;
        if (runs === 2) {
          resolve(repeating);
        }
      });
    });
    const next = job.nextInvocation();
    job.cancel();
    assert.ok(next, 'it has a next run');
    assert.equal(runs, 2);
  });

  it('runs once when it is given a date', { timeout: 10_000 }, async () => {
    let runs = 0;
    const job = schedule.scheduleJob(new Date(Date.now() + 100), () => {
      runs += 1;
    });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(runs, 1);
    assert.equal(job.nextInvocation() ?? null, null);
  });
});
