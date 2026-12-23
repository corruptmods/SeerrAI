import { scheduledJobs } from '@server/job/schedule';
import { getSettings } from '@server/lib/settings';
import settingsRoutes from '@server/routes/settings';
import express from 'express';
import { scheduleJob } from 'node-schedule';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, it } from 'node:test';
import request from 'supertest';

/* Settings → Jobs & Cache: changing when a job runs. */

const app = express();
app.use(express.json());
app.use('/api/v1/settings', settingsRoutes);
app.use(
  (
    err: { status?: number; message: string },
    _req: express.Request,
    res: express.Response,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _next: express.NextFunction
  ) => {
    res.status(err.status ?? 500).json({ message: err.message });
  }
);

const NIGHTLY = '0 0 3 * * *';

beforeEach(() => {
  scheduledJobs.length = 0;
  scheduledJobs.push({
    id: 'radarr-scan',
    name: 'Radarr Scan',
    type: 'process',
    interval: 'hours',
    cronSchedule: NIGHTLY,
    job: scheduleJob(NIGHTLY, () => undefined),
  });
  getSettings().jobs['radarr-scan'].schedule = NIGHTLY;
});

afterEach(() => {
  scheduledJobs.forEach(({ job }) => job.cancel());
  scheduledJobs.length = 0;
});

const change = (schedule: unknown) =>
  request(app)
    .post('/api/v1/settings/jobs/radarr-scan/schedule')
    .send({ schedule });

it('keeps a job running as it was when the new schedule is refused', async () => {
  const next = scheduledJobs[0].job.nextInvocation()?.getTime();
  for (const wrong of ['every night', ' ', undefined, 5]) {
    const res = await change(wrong);
    assert.strictEqual(res.status, 400);
    assert.strictEqual(scheduledJobs[0].job.nextInvocation()?.getTime(), next);
    assert.strictEqual(getSettings().jobs['radarr-scan'].schedule, NIGHTLY);
  }
});

it('takes a schedule that can be read', async () => {
  const res = await change('0 30 4 * * *');
  assert.strictEqual(res.status, 200);
  assert.strictEqual(scheduledJobs[0].job.nextInvocation()?.getMinutes(), 30);
  assert.strictEqual(
    getSettings().jobs['radarr-scan'].schedule,
    '0 30 4 * * *'
  );
});
