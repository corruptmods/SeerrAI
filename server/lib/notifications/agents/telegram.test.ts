import type { MediaRequest } from '@server/entity/MediaRequest';
import { getIntl, initI18n } from '@server/i18n';
import globalMessages from '@server/i18n/globalMessages';
import { Notification } from '@server/lib/notifications';
import type { NotificationPayload } from '@server/lib/notifications/agents/agent';
import TelegramAgent from '@server/lib/notifications/agents/telegram';
import notificationHttp from '@server/lib/notifications/http';
import { getSettings } from '@server/lib/settings';
import assert from 'node:assert/strict';
import { after, before, describe, it, mock } from 'node:test';

/**
 * Parses MarkdownV2 as Telegram does, returning visible text and links. Throws
 * where Telegram would reject: a bare reserved character, or a link URL with
 * an unescaped ")" or "\".
 */
const readMarkdownV2 = (text: string) => {
  const reserved = '_*[]()~`>#+-=|{}.!\\';
  const links: { label: string; url: string }[] = [];
  let shown = '';
  let label: string | null = null;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') {
      const next = text[++i];
      assert.ok(next !== undefined, 'message ends in a lone backslash');
      if (label !== null) label += next;
      else shown += next;
    } else if (ch === '*') {
      // Bold toggle, not text.
    } else if (ch === '[' && label === null) {
      label = '';
    } else if (ch === ']' && label !== null) {
      assert.equal(text[++i], '(', 'link text not followed by an address');
      let url = '';
      for (i++; i < text.length && text[i] !== ')'; i++) {
        if (text[i] === '\\') {
          i++;
          assert.ok(
            text[i] === ')' || text[i] === '\\',
            `needless escape in link address at ${i}`
          );
        }
        url += text[i];
      }
      assert.equal(text[i], ')', 'link address not closed');
      links.push({ label, url });
      shown += label;
      label = null;
    } else {
      assert.ok(
        !reserved.includes(ch),
        `unescaped "${ch}" at ${i} in: ${text}`
      );
      if (label !== null) label += ch;
      else shown += ch;
    }
  }

  return { shown, links };
};

const textOf = (
  payload: NotificationPayload,
  type = Notification.ISSUE_COMMENT
) => {
  const built = new TelegramAgent()['getNotificationPayload'](
    type,
    payload
  ) as {
    text?: string;
    caption?: string;
  };
  return (built.text ?? built.caption)!;
};

describe('Telegram messages', () => {
  const main = getSettings().main;
  const saved = { ...main };

  before(() => {
    initI18n();
    main.applicationUrl = 'https://seerr.example';
    main.applicationTitle = 'Seerr `AI` \\ (home)';
  });

  after(() => {
    Object.assign(main, saved);
  });

  it('escapes backticks and backslashes in the title and message', () => {
    const subject = 'Back`slash\\ Movie (2020)';
    const message = 'A `quoted` path: C:\\films\\ and a lone \\';
    const { shown } = readMarkdownV2(
      textOf({
        event: 'New Issue Reported',
        subject,
        message,
        notifySystem: true,
        notifyAdmin: false,
      })
    );

    assert.ok(shown.includes(`New Issue Reported - ${subject}`), shown);
    assert.ok(shown.includes(message), shown);
  });

  it('does not escape twice: an already escaped-looking title comes out as written', () => {
    const subject = 'Already \\* escaped \\\\ text';
    const { shown } = readMarkdownV2(
      textOf({ subject, notifySystem: true, notifyAdmin: false })
    );

    assert.equal(shown, subject);
  });

  it('escapes the extra fields, which used to go out as written', () => {
    const { shown } = readMarkdownV2(
      textOf({
        subject: 'Show',
        notifySystem: true,
        notifyAdmin: false,
        extra: [
          { name: 'Episodes (new)', value: 'S01E01-S01E03.' },
          { name: 'Note_`x`', value: 'C:\\path #1 {a} = b!' },
        ],
      })
    );

    assert.ok(shown.includes('Episodes (new): S01E01-S01E03.'), shown);
    assert.ok(shown.includes('Note_`x`: C:\\path #1 {a} = b!'), shown);
  });

  it('escapes the link text and the link address', () => {
    const { links } = readMarkdownV2(
      textOf({
        subject: 'Something',
        notifySystem: true,
        notifyAdmin: false,
        actionUrl: '/backfill/agent/(7)\\x',
        actionUrlTitle: 'Review `this`',
      })
    );

    assert.deepEqual(links, [
      {
        label: `Review \`this\` in ${main.applicationTitle}`,
        url: 'https://seerr.example/backfill/agent/(7)\\x',
      },
    ]);
  });

  it('escapes the caption sent with a poster the same way', () => {
    const built = new TelegramAgent()['getNotificationPayload'](
      Notification.MEDIA_AVAILABLE,
      {
        subject: 'Poster `Film`\\',
        image: 'https://image.tmdb.org/t/p/w600_and_h900_bestv2/x.jpg',
        notifySystem: true,
        notifyAdmin: false,
      }
    ) as { caption?: string };

    assert.ok(built.caption, 'sent as a photo with a caption');
    assert.equal(readMarkdownV2(built.caption!).shown, 'Poster `Film`\\');
  });

  it('says why a request was declined, escaped', () => {
    const reason =
      'Already on *Netflix* (4K) - see [here](https://e.vil) \\ `x`';
    const { shown, links } = readMarkdownV2(
      textOf(
        {
          subject: 'Film (2020)',
          notifySystem: true,
          notifyAdmin: false,
          request: {
            requestedBy: { displayName: 'Friend' },
            declineReason: reason,
          } as unknown as MediaRequest,
        },
        Notification.MEDIA_DECLINED
      )
    );

    assert.ok(
      shown.includes(
        `${getIntl().formatMessage(globalMessages.declineReason)}: ${reason}`
      ),
      shown
    );
    assert.deepEqual(links, []);
  });

  it('sends a message too long for a poster caption as text instead', () => {
    const built = new TelegramAgent()['getNotificationPayload'](
      Notification.MEDIA_DECLINED,
      {
        subject: 'Film (2020)',
        message: 'o'.repeat(500),
        image: 'https://image.tmdb.org/t/p/w600_and_h900_bestv2/x.jpg',
        notifySystem: true,
        notifyAdmin: false,
        request: {
          requestedBy: { displayName: 'Friend' },
          declineReason: 'r.'.repeat(250),
        } as unknown as MediaRequest,
      }
    ) as { text?: string; caption?: string; photo?: string };

    // Telegram rejects captions over 1024 characters.
    assert.equal(built.photo, undefined);
    assert.equal(built.caption, undefined);
    assert.ok(readMarkdownV2(built.text!).shown.includes('r.'.repeat(250)));
  });
});

describe('Telegram recipients', () => {
  it('still tells the person when the shared chat can’t be reached', async (t) => {
    initI18n();
    const settings = getSettings().notifications.agents.telegram;
    const saved = structuredClone(settings);
    const chats: string[] = [];
    const post = mock.method(
      notificationHttp,
      'post',
      async (_url: string, body: { chat_id: string }) => {
        chats.push(body.chat_id);
        if (body.chat_id === 'shared') throw new Error('chat not found');
        return { data: {} };
      }
    );
    t.after(() => {
      post.mock.restore();
      Object.assign(settings, saved);
    });
    settings.enabled = true;
    settings.types = Notification.ISSUE_COMMENT;
    settings.options = { ...settings.options, botAPI: 'b', chatId: 'shared' };

    const sent = await new TelegramAgent().send(Notification.ISSUE_COMMENT, {
      subject: 'Glasswing',
      notifySystem: true,
      notifyAdmin: false,
      notifyUser: {
        displayName: 'friend',
        settings: { hasNotificationType: () => true, telegramChatId: 'own' },
      },
    } as unknown as NotificationPayload);

    assert.deepEqual(chats, ['shared', 'own']);
    assert.equal(sent, false, 'the failure is still reported');
  });
});
