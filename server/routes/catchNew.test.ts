import type { SonarrSettings } from '@server/lib/settings';
import { BACKFILL_DEFAULTS, getSettings } from '@server/lib/settings';
import backfillRoutes from '@server/routes/backfill';
import backfillSettingsRoutes from '@server/routes/settings/backfill';
import { setupTestDb } from '@server/test/db';
import axios from 'axios';
import express from 'express';
import * as OpenApiValidator from 'express-openapi-validator';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';

/*
 * Catch New Episodes through the API: its settings in Backfill's form, and
 * each show's own choice, both checked against the API spec.
 */

setupTestDb();

let server: Server;
let port = 0;

const call = (method: 'get' | 'put', url: string, data?: unknown) =>
  axios.request({
    method,
    url: `http://127.0.0.1:${port}/api/v1${url}`,
    data,
    validateStatus: () => true,
  });

before(async () => {
  const app = express();
  app.use(express.json());
  app.use(
    OpenApiValidator.middleware({
      apiSpec: path.join(process.cwd(), 'seerr-api.yml'),
      validateRequests: true,
      validateSecurity: false,
    })
  );
  app.use('/api/v1/settings/backfill', backfillSettingsRoutes);
  app.use('/api/v1/backfill', backfillRoutes);
  app.use(
    (
      err: { status?: number; message: string },
      _req: express.Request,
      res: express.Response,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _next: express.NextFunction
    ) => res.status(err.status ?? 500).json({ message: err.message })
  );
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  port = (server.address() as { port: number }).port;
});

after(() => server?.close());

beforeEach(() => {
  const settings = getSettings();
  settings.backfill = { ...BACKFILL_DEFAULTS, enabled: false };
  settings.sonarr = [{ id: 0, name: 'Sonarr' } as SonarrSettings];
});

/** Backfill's form body as the settings page sends it. */
const form = () =>
  Object.fromEntries(
    Object.entries(getSettings().backfill).filter(
      ([key]) => !['prowlarr', 'blockedGroups', 'downloadCheck'].includes(key)
    )
  );

describe('Catch New Episodes settings', () => {
  it('are off by default, with the agreed timing', () => {
    const { catchNew, failedPerDay, agent } = getSettings().backfill;
    assert.deepEqual(catchNew, {
      enabled: false,
      shows: 'requested',
      firstCheckHours: 1,
      recheckHours: [3, 6],
      aiAfterHours: 12,
    });
    assert.equal(failedPerDay, 6);
    assert.equal(agent.failedReplacementsPerDay, 3);
  });

  it('save with the retry limits, rechecks sorted once each', async () => {
    const saved = await call('put', '/settings/backfill', {
      ...form(),
      failedPerDay: 9,
      agent: { ...getSettings().backfill.agent, failedReplacementsPerDay: 5 },
      catchNew: {
        enabled: true,
        shows: 'all',
        firstCheckHours: 2,
        recheckHours: [8, 4, 4],
        aiAfterHours: 10,
      },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    const backfill = getSettings().backfill;
    assert.equal(backfill.failedPerDay, 9);
    assert.equal(backfill.agent.failedReplacementsPerDay, 5);
    assert.deepEqual(backfill.catchNew, {
      enabled: true,
      shows: 'all',
      firstCheckHours: 2,
      recheckHours: [4, 8],
      aiAfterHours: 10,
    });
  });

  it('stay as they are when the form leaves them out', async () => {
    getSettings().backfill = {
      ...getSettings().backfill,
      catchNew: { ...BACKFILL_DEFAULTS.catchNew, enabled: true },
    };
    const body = form();
    delete body.catchNew;
    const saved = await call('put', '/settings/backfill', body);
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    assert.equal(getSettings().backfill.catchNew.enabled, true);
  });

  it('refuse an unknown choice of shows', async () => {
    const refused = await call('put', '/settings/backfill', {
      ...form(),
      catchNew: { ...BACKFILL_DEFAULTS.catchNew, shows: 'some' },
    });
    assert.equal(refused.status, 400);
  });
});

describe("a show's own choice", () => {
  it('is on, off, or follows Settings', async () => {
    const url = '/backfill/catch-new/0/7';
    let state = await call('get', url);
    assert.equal(state.status, 200, JSON.stringify(state.data));
    assert.equal(state.data.mode, null);
    assert.equal(state.data.why, 'Following Settings (off: not requested)');

    state = await call('put', url, { mode: 'on', title: 'Glasswing' });
    assert.equal(state.status, 200, JSON.stringify(state.data));
    assert.equal(state.data.mode, 'on');
    assert.equal(state.data.on, true);
    assert.equal(state.data.why, 'On for this show');

    state = await call('put', url, { mode: 'off' });
    assert.equal(state.data.why, 'Off for this show');

    state = await call('put', url, { mode: null });
    assert.equal(state.data.mode, null);
  });

  it('refuses an unknown server or mode', async () => {
    assert.equal((await call('get', '/backfill/catch-new/4/7')).status, 400);
    assert.equal(
      (await call('put', '/backfill/catch-new/0/7', { mode: 'maybe' })).status,
      400
    );
  });
});
