import { initI18n } from '@server/i18n';
import { Notification } from '@server/lib/notifications';
import EmailAgent from '@server/lib/notifications/agents/email';
import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

before(() => {
  initI18n();
});

describe('email for news with its own text', () => {
  it('is written for a shared list’s activity and a Plex sign-in that ended', () => {
    for (const type of [Notification.LIST_ACTIVITY, Notification.PLEX_REAUTH]) {
      const email = new EmailAgent()['buildMessage'](
        type,
        {
          subject: 'Glasswing',
          message: 'Something happened',
          notifySystem: false,
          notifyAdmin: false,
        },
        'friend@seerr.dev'
      );
      assert.equal(email?.locals?.subject, 'Glasswing', Notification[type]);
      assert.equal(email?.locals?.body, 'Something happened');
    }
  });
});
