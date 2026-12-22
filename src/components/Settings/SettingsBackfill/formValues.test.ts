import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  backfillFormValues,
  backfillProblems,
  type BackfillFormValues,
  type ShownBackfillSettings,
} from './formValues';

const shown = {
  enabled: true,
  torrentClientId: 1,
  usenetClientId: 7,
  catchNew: { recheckHours: [3, 6] },
  blockedGroups: [],
  downloadCheck: { enabled: false },
  prowlarr: { hostname: 'prowlarr', hasApiKey: true },
  torrentClients: [{ id: 1, name: 'One' }],
  usenetClients: [],
} as unknown as ShownBackfillSettings;

describe('backfillFormValues', () => {
  it('fills the form, a removed client as not used', () => {
    const values = backfillFormValues(shown);
    assert.equal(values.enabled, true);
    assert.equal(values.torrentClientId, 1);
    assert.equal(values.usenetClientId, '');
    assert.equal(values.catchNewRecheck, '3, 6');
  });

  it('stays the same when a part saved elsewhere changes', () => {
    const changed = {
      ...shown,
      blockedGroups: ['GROUP'],
      downloadCheck: { enabled: true },
      prowlarr: { hostname: 'other', hasApiKey: false },
      torrentClients: [
        { id: 1, name: 'Renamed' },
        { id: 2, name: 'Two' },
      ],
    } as unknown as ShownBackfillSettings;
    assert.deepEqual(backfillFormValues(changed), backfillFormValues(shown));
  });
});

describe('backfillProblems', () => {
  const problemsOf = (values: object) =>
    Object.keys(
      backfillProblems({
        catchNewRecheck: '3, 6',
        ...values,
      } as BackfillFormValues)
    );

  it('takes what the server takes', () => {
    assert.deepEqual(
      problemsOf({
        category: 'seerr-backfill',
        stuckAfterHours: '24',
        minFreeSpaceGb: '0.5',
        catchNewRecheck: '3 6,12',
        agent: { maxSteps: 30 },
      }),
      []
    );
  });

  it('names each field the server would refuse', () => {
    assert.deepEqual(
      problemsOf({
        category: 'two words',
        stuckAfterHours: '1.5',
        newReleaseWaitHours: 'soon',
        catchNewRecheck: '1, 2, 200',
        agent: { maxSteps: '4' },
      }).sort(),
      [
        'agent.maxSteps',
        'catchNewRecheck',
        'category',
        'newReleaseWaitHours',
        'stuckAfterHours',
      ]
    );
  });
});
