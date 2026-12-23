import type { PushoverPriority } from '@server/constants/pushover';
import { getRepository } from '@server/datasource';
import type { MediaRequest } from '@server/entity/MediaRequest';
import { User } from '@server/entity/User';
import { UserSettings } from '@server/entity/UserSettings';
import { initI18n } from '@server/i18n';
import { Notification } from '@server/lib/notifications';
import type { NotificationPayload } from '@server/lib/notifications/agents/agent';
import PushoverAgent from '@server/lib/notifications/agents/pushover';
import notificationHttp from '@server/lib/notifications/http';
import { setupTestDb } from '@server/test/db';
import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

setupTestDb();

const request: NotificationPayload = {
  subject: 'Static Garden (2024)',
  notifySystem: true,
  notifyAdmin: false,
  request: {
    id: 7,
    requestedBy: { displayName: 'Someone' } as User,
  } as MediaRequest,
};

const priorityOf = async (
  type: Notification,
  priority?: PushoverPriority
): Promise<number> => {
  const agent = new PushoverAgent({
    enabled: true,
    embedPoster: false,
    types: type,
    options: { accessToken: 'a', userToken: 'u', sound: '', priority },
  });
  const payload = await (
    agent as unknown as {
      getNotificationPayload: (
        type: Notification,
        payload: NotificationPayload
      ) => Promise<{ priority: number }>;
    }
  ).getNotificationPayload(type, request);
  return payload.priority;
};

before(() => {
  initI18n();
});

describe('Pushover priority', () => {
  it('is high for problems and normal otherwise, unless set', async () => {
    assert.equal(await priorityOf(Notification.MEDIA_DECLINED), 1);
    assert.equal(await priorityOf(Notification.MEDIA_PENDING), 0);
  });

  it('applies the one chosen to everything', async () => {
    assert.equal(await priorityOf(Notification.MEDIA_DECLINED, 'normal'), 0);
    assert.equal(await priorityOf(Notification.MEDIA_FAILED, 'low'), -1);
    assert.equal(await priorityOf(Notification.MEDIA_AVAILABLE, 'high'), 1);
  });
});

describe('Pushover copies for admins', () => {
  it('go to an admin with their own key on the shared application, with their sound', async (t) => {
    const posted: { user: string; sound?: string }[] = [];
    t.mock.method(
      notificationHttp,
      'post',
      async (_url: string, body: { user: string; sound?: string }) => {
        posted.push({ user: body.user, sound: body.sound });
        return { data: {} };
      }
    );
    const owner = await getRepository(User).findOneOrFail({ where: { id: 1 } });
    owner.settings = new UserSettings({
      ...owner.settings,
      pushoverApplicationToken: 'shared-app',
      pushoverUserKey: 'own-key',
      pushoverSound: 'cosmic',
      notificationTypes: { pushover: Notification.MEDIA_PENDING },
    } as Partial<UserSettings>);
    await getRepository(User).save(owner);

    await new PushoverAgent({
      enabled: true,
      embedPoster: false,
      types: 0,
      options: { accessToken: 'shared-app', userToken: 'group', sound: '' },
    }).send(Notification.MEDIA_PENDING, {
      ...request,
      notifySystem: false,
      notifyAdmin: true,
    });

    assert.deepEqual(posted, [{ user: 'own-key', sound: 'cosmic' }]);
  });
});
