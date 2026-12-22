import { IssueStatus, IssueType } from '@server/constants/issue';
import { MediaType } from '@server/constants/media';
import type Issue from '@server/entity/Issue';
import type IssueComment from '@server/entity/IssueComment';
import type Media from '@server/entity/Media';
import { initI18n } from '@server/i18n';
import { Notification } from '@server/lib/notifications';
import type { NotificationPayload } from '@server/lib/notifications/agents/agent';
import DiscordAgent from '@server/lib/notifications/agents/discord';
import SlackAgent from '@server/lib/notifications/agents/slack';
import TelegramAgent from '@server/lib/notifications/agents/telegram';
import { escapeSlack, fitText } from '@server/lib/notifications/declineReason';
import notificationHttp from '@server/lib/notifications/http';
import { getSettings } from '@server/lib/settings';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

/*
 * Discord, Slack and Telegram refuse a whole message for one text over their
 * limit, or for a poster they can't fetch. Issue text has no limit here.
 */

const LONG = 'No sound & <no> picture. '.repeat(400);

const commented = {
  event: 'New Comment on Audio Issue',
  subject: `Harbour Lights ${'and on '.repeat(60)}(2020)`,
  message: LONG,
  notifySystem: true,
  notifyAdmin: false,
  media: { id: 1, mediaType: MediaType.MOVIE, tmdbId: 1 } as Media,
  issue: {
    id: 3,
    issueType: IssueType.AUDIO,
    status: IssueStatus.OPEN,
    createdBy: { displayName: 'friend' },
  } as unknown as Issue,
  comment: {
    message: LONG,
    user: { displayName: 'friend' },
  } as unknown as IssueComment,
  extra: [
    { name: 'Songs', value: LONG },
    { name: 'Albums', value: '' },
  ],
} satisfies NotificationPayload;

const main = getSettings().main;
const agents = getSettings().notifications.agents;
const saved = { main: { ...main }, telegram: structuredClone(agents.telegram) };

before(() => {
  initI18n();
  main.applicationUrl = 'https://seerr.example.invalid';
  main.applicationTitle = 'The Static Garden Request Desk '.repeat(4);
});

after(() => {
  Object.assign(main, saved.main);
  Object.assign(agents.telegram, saved.telegram);
});

describe('long text in a notification', () => {
  it('is cut between characters, never inside an escape', () => {
    assert.equal(fitText('a & b', 9, escapeSlack), 'a &amp; b');
    assert.equal(fitText('ab&&', 8, escapeSlack), 'ab&amp;…');
    assert.equal(fitText('ab&&', 7, escapeSlack), 'ab…');
    assert.equal(fitText('ab😀😀', 5), 'ab😀…');
  });

  it('is cut to what Discord takes, with no empty field', () => {
    const embed = new DiscordAgent().buildEmbed(
      Notification.ISSUE_COMMENT,
      commented
    );
    const fields = embed.fields ?? [];
    assert.ok(embed.title!.length <= 256);
    assert.ok(embed.description!.length <= 4096);
    assert.equal(fields.length, 2);
    for (const { name, value } of fields) {
      assert.ok(name.length <= 256);
      assert.ok(value.length > 0 && value.length <= 1024, `${value.length}`);
    }
    const total = [
      embed.title!,
      embed.description!,
      ...fields.flatMap((field) => [field.name, field.value]),
    ].join('').length;
    assert.ok(total <= 6000, `${total}`);
  });

  it('is cut to what Slack takes', () => {
    const { blocks } = new SlackAgent().buildEmbed(
      Notification.ISSUE_COMMENT,
      commented
    );
    for (const block of blocks) {
      if (block.text) {
        assert.ok(
          block.text.text.length <= (block.type === 'header' ? 150 : 3000)
        );
      }
      for (const field of block.fields ?? []) {
        assert.ok(field.text.length <= 2000, `${field.text.length}`);
      }
      for (const element of block.type === 'actions' ? block.elements! : []) {
        assert.ok((element.text as { text: string }).text.length <= 75);
      }
    }
  });

  it('is cut to what Telegram takes, and only when it has to be', () => {
    const textOf = (payload: NotificationPayload) =>
      (
        new TelegramAgent()['getNotificationPayload'](
          Notification.ISSUE_COMMENT,
          payload
        ) as { text: string }
      ).text.replace(/\\(.)/g, '$1');

    const cut = textOf(commented);
    assert.ok(cut.length <= 4096, `${cut.length}`);
    assert.ok(cut.includes('/issues/3'), 'the link is kept');

    const message = 'a.'.repeat(1500);
    assert.ok(
      textOf({
        ...commented,
        subject: 'Glasswing',
        message,
        comment: undefined,
        extra: [],
      }).includes(message)
    );
  });
});

describe('a poster the service can’t fetch', () => {
  const withPoster: NotificationPayload = {
    subject: 'Glasswing',
    message: 'Now available',
    image: 'https://image.example.invalid/missing.jpg',
    notifySystem: true,
    notifyAdmin: false,
  };
  const refusePosters =
    (posted: string[]) => async (_url: string, body: unknown) => {
      const text = JSON.stringify(body);
      posted.push(text);
      if (text.includes('missing.jpg')) {
        throw Object.assign(new Error('Bad Request'), {
          response: { status: 400 },
        });
      }
      return { data: {} };
    };

  it('is left out on Slack', async (t) => {
    const posted: string[] = [];
    t.mock.method(notificationHttp, 'post', refusePosters(posted));
    const agent = new SlackAgent({
      enabled: true,
      embedPoster: true,
      types: Notification.MEDIA_AVAILABLE,
      options: { webhookUrl: 'https://slack.example.invalid', locale: 'en' },
    } as never);
    assert.equal(
      await agent.send(Notification.MEDIA_AVAILABLE, withPoster),
      true
    );
    assert.equal(posted.length, 2);
    assert.ok(posted[1].includes('Now available'));
  });

  it('is left out on Telegram, and nothing else is tried twice', async (t) => {
    const posted: string[] = [];
    t.mock.method(notificationHttp, 'post', refusePosters(posted));
    Object.assign(agents.telegram, {
      enabled: true,
      embedPoster: true,
      types: Notification.MEDIA_AVAILABLE,
      options: { ...agents.telegram.options, botAPI: 'b', chatId: '1' },
    });
    const agent = new TelegramAgent();
    assert.equal(
      await agent.send(Notification.MEDIA_AVAILABLE, withPoster),
      true
    );
    assert.equal(posted.length, 2);
    assert.ok(posted[1].includes('"text"'));

    const again = t.mock.method(notificationHttp, 'post', async () => {
      throw Object.assign(new Error('Unauthorized'), {
        response: { status: 401 },
      });
    });
    assert.equal(
      await agent.send(Notification.MEDIA_AVAILABLE, withPoster),
      false
    );
    assert.equal(again.mock.callCount(), 1);
  });
});
