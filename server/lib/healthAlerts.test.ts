import type { HealthCheck } from '@server/lib/health';
import healthAlerts, {
  problemsIn,
  RUNS_BEFORE_TELLING,
} from '@server/lib/healthAlerts';
import notificationManager, { Notification } from '@server/lib/notifications';
import type { NotificationPayload } from '@server/lib/notifications/agents/agent';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

/*
 * Admins are alerted when a service newly has a problem: after two sightings
 * in a row, once, and again only after it clears.
 */

const service = (over: Partial<HealthCheck>): HealthCheck => ({
  id: 'bazarr',
  group: 'services',
  name: 'Bazarr',
  reachable: true,
  status: 'ok',
  count: 0,
  items: [],
  ...over,
});

const whisperPaused = service({
  status: 'warning',
  count: 1,
  items: [
    {
      title: 'whisperai is paused',
      detail: 'after an error (ReadTimeout) · tries again in 41 minutes',
    },
  ],
});
const prowlarrDown: HealthCheck = {
  id: 'prowlarr',
  group: 'services',
  name: 'Prowlarr',
  status: 'error',
  count: 1,
  detail: 'connect ECONNREFUSED',
  items: [],
};

let sent: [Notification, NotificationPayload][] = [];

beforeEach(() => {
  healthAlerts.reset();
  sent = [];
  mock.method(
    notificationManager,
    'sendNotification',
    (type: Notification, payload: NotificationPayload) => {
      sent.push([type, payload]);
    }
  );
});
afterEach(() => mock.restoreAll());

describe('health alerts', () => {
  it('reads each thing wrong as a problem, and a service down as one', () => {
    assert.deepEqual(
      problemsIn([service({}), whisperPaused, prowlarrDown]).map((p) => [
        p.key,
        p.service,
        p.title,
      ]),
      [
        ['bazarr:whisperai is paused', 'Bazarr', 'whisperai is paused'],
        ['prowlarr:down', 'Prowlarr', 'Not answering'],
      ]
    );
  });

  it('tells admins once a problem has stayed, and only once', () => {
    const problems = problemsIn([whisperPaused]);
    for (let run = 1; run < RUNS_BEFORE_TELLING; run++) {
      assert.deepEqual(healthAlerts.consider(problems), []);
    }
    assert.equal(healthAlerts.consider(problems).length, 1);
    assert.equal(sent.length, 1);
    const [type, payload] = sent[0];
    assert.equal(type, Notification.HEALTH);
    assert.equal(payload.subject, 'Bazarr: whisperai is paused');
    assert.match(payload.message!, /ReadTimeout/);
    assert.equal(payload.actionUrl, '/settings/health');
    assert.equal(payload.notifyAdmin, true);

    healthAlerts.consider(problems);
    healthAlerts.consider(problems);
    assert.equal(sent.length, 1, 'not told again while it lasts');
  });

  it('says nothing of a moment’s blip, and tells again after it clears', () => {
    const problems = problemsIn([prowlarrDown]);
    healthAlerts.consider(problems);
    healthAlerts.consider([]);
    healthAlerts.consider(problems);
    assert.equal(sent.length, 0, 'seen once, then gone: a blip');

    healthAlerts.consider(problems);
    assert.equal(sent.length, 1);
    healthAlerts.consider([]);
    healthAlerts.consider(problems);
    healthAlerts.consider(problems);
    assert.equal(sent.length, 2, 'back after clearing: told again');
  });

  it('gathers what went wrong together into one', () => {
    const problems = problemsIn([whisperPaused, prowlarrDown]);
    healthAlerts.consider(problems);
    healthAlerts.consider(problems);
    assert.equal(sent.length, 1);
    assert.equal(sent[0][1].subject, '2 new problems');
    assert.deepEqual(sent[0][1].message!.split('\n'), [
      'Bazarr: whisperai is paused (after an error (ReadTimeout) · tries again in 41 minutes)',
      'Prowlarr: Not answering (connect ECONNREFUSED)',
    ]);
  });

  it('takes a changed MusicBrainz count for the same problem', () => {
    const musicBrainz = (...titles: string[]) =>
      problemsIn([
        service({
          id: 'musicbrainz',
          name: 'MusicBrainz',
          status: 'warning',
          count: titles.length,
          items: titles.map((title) => ({ title })),
        }),
      ]);
    healthAlerts.consider(
      musicBrainz('Over its limit 1 time in the last hour')
    );
    healthAlerts.consider(
      musicBrainz('Over its limit 3 times in the last hour')
    );
    assert.equal(sent.length, 1);
    assert.match(sent[0][1].subject!, /3 times/);
    for (const count of [4, 4, 7, 7]) {
      healthAlerts.consider(
        musicBrainz(`Over its limit ${count} times in the last hour`)
      );
    }
    assert.equal(sent.length, 1);

    const failed = '2 requests failed in the last hour';
    const over = 'Over its limit 7 times in the last hour';
    healthAlerts.consider(musicBrainz(over, failed));
    healthAlerts.consider(musicBrainz(over, failed));
    assert.equal(sent.length, 2, 'another kind of problem is its own');
  });

  it('keeps what it knew of a service whose own report could not be read', () => {
    const radarrIndexers = service({
      id: 'radarr:0',
      name: 'Radarr',
      status: 'warning',
      count: 1,
      items: [{ title: 'Indexers unavailable', detail: 'IndexerStatusCheck' }],
    });
    // Radarr answered but its health list timed out: indexers are unknown,
    // not fine.
    const radarrUnread = service({
      id: 'radarr:0',
      name: 'Radarr',
      partial: true,
    });

    healthAlerts.consider(problemsIn([radarrIndexers]));
    healthAlerts.consider(problemsIn([radarrIndexers]));
    assert.equal(sent.length, 1);

    healthAlerts.consider(problemsIn([radarrUnread]), new Set(['radarr:0']));
    healthAlerts.consider(problemsIn([radarrIndexers]));
    healthAlerts.consider(problemsIn([radarrIndexers]));
    assert.equal(sent.length, 1, 'not told again after a slow answer');

    // Fully read and clear: alert again if it recurs.
    healthAlerts.consider(problemsIn([service({ id: 'radarr:0' })]));
    healthAlerts.consider(problemsIn([radarrIndexers]));
    healthAlerts.consider(problemsIn([radarrIndexers]));
    assert.equal(sent.length, 2);
  });
});
