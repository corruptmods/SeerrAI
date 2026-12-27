import ExternalAPI from '@server/api/externalapi';
import RadarrAPI from '@server/api/servarr/radarr';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import MediaEvent, { MediaEventType } from '@server/entity/MediaEvent';
import { MediaRequest } from '@server/entity/MediaRequest';
import { User } from '@server/entity/User';
import {
  isBeingSent,
  mayPass,
  prepareLater,
  refusalReason,
  sendApproved,
  sendWaits,
  unsentRequests,
} from '@server/lib/arrSend';
import { Notification } from '@server/lib/notifications';
import { RadarrScanner } from '@server/lib/scanners/radarr';
import { getSettings } from '@server/lib/settings';
import {
  MediaRequestSubscriber,
  resumeUnsentRequests,
} from '@server/subscriber/MediaRequestSubscriber';
import { setupTestDb } from '@server/test/db';
import { AxiosError } from 'axios';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

setupTestDb();

const waits = sendWaits.ms;
// The waits don't keep a process running, so the tests do.
let awake: NodeJS.Timeout;
let told: number[];

/** As our API clients throw it: wrapped, with the request error as cause. */
const failure = (code?: string, status?: number, data?: unknown) =>
  new Error('Failed to add movie to Radarr', {
    cause: new AxiosError(
      status ? `Request failed with status code ${status}` : code,
      code,
      undefined,
      undefined,
      status ? ({ status, data } as never) : undefined
    ),
  });
const timedOut = () => failure('ECONNABORTED');

const approved = async () => {
  mock.method(
    MediaRequestSubscriber.prototype,
    'sendToRadarr',
    async () => undefined,
    { times: 1 }
  );
  const user = await getRepository(User).findOneByOrFail({ id: 1 });
  const media = await getRepository(Media).save(
    new Media({
      mediaType: MediaType.MOVIE,
      tmdbId: 99200,
      status: MediaStatus.PROCESSING,
    })
  );
  const request = await getRepository(MediaRequest).save(
    new MediaRequest({
      type: MediaType.MOVIE,
      media,
      requestedBy: user,
      status: MediaRequestStatus.APPROVED,
      is4k: false,
    })
  );
  return { media, request };
};

const statusOf = async (id: number) =>
  (await getRepository(MediaRequest).findOneByOrFail({ id })).status;

beforeEach(() => {
  awake = setInterval(() => undefined, 1000);
  sendWaits.ms = [5, 5];
  told = [];
  mock.method(
    MediaRequest,
    'sendNotification',
    async (_request: MediaRequest, _media: Media, type: Notification) => {
      told.push(type);
      return true;
    }
  );
});

afterEach(() => {
  clearInterval(awake);
  mock.restoreAll();
  sendWaits.ms = waits;
});

describe('sending an approved request', () => {
  it('tries again when Radarr is slow to answer, and does not fail it', async () => {
    const { media, request } = await approved();
    const sent: number[] = [];
    let tries = 0;
    await sendApproved({
      request,
      media,
      app: 'Radarr',
      send: async () => {
        assert.ok(isBeingSent(request.id));
        if (++tries < 3) throw timedOut();
        return 7;
      },
      sent: async (id) => void sent.push(id),
    });
    assert.strictEqual(tries, 3);
    assert.deepStrictEqual(sent, [7]);
    assert.strictEqual(await statusOf(request.id), MediaRequestStatus.APPROVED);
    assert.strictEqual(isBeingSent(request.id), false);
    assert.ok(!told.includes(Notification.MEDIA_FAILED));
  });

  it('fails it after the last try, with the reason in its history', async () => {
    const { media, request } = await approved();
    let tries = 0;
    await sendApproved({
      request,
      media,
      app: 'Radarr',
      send: async () => {
        tries++;
        throw timedOut();
      },
      sent: async () => undefined,
    });
    assert.strictEqual(tries, 3);
    assert.strictEqual(await statusOf(request.id), MediaRequestStatus.FAILED);
    const events = await getRepository(MediaEvent).findBy({
      type: MediaEventType.FAILED,
    });
    assert.deepStrictEqual(
      events.map((event) => event.detail),
      ['Radarr did not answer in time']
    );
    assert.ok(told.includes(Notification.MEDIA_FAILED));
  });

  it('does not try again when Radarr refuses it', async () => {
    const { media, request } = await approved();
    let tries = 0;
    await sendApproved({
      request,
      media,
      app: 'Radarr',
      send: async () => {
        tries++;
        throw failure('ERR_BAD_REQUEST', 400, [
          { errorMessage: 'Root folder does not exist' },
        ]);
      },
      sent: async () => undefined,
    });
    assert.strictEqual(tries, 1);
    assert.strictEqual(await statusOf(request.id), MediaRequestStatus.FAILED);
  });

  it('keeps it approved when only saving afterwards fails', async () => {
    const { media, request } = await approved();
    await sendApproved({
      request,
      media,
      app: 'Radarr',
      send: async () => 7,
      sent: async () => {
        throw new Error('The database is locked');
      },
    });
    assert.strictEqual(await statusOf(request.id), MediaRequestStatus.APPROVED);
  });

  it('stops when the request is declined while waiting', async () => {
    const { media, request } = await approved();
    let tries = 0;
    await sendApproved({
      request,
      media,
      app: 'Radarr',
      send: async () => {
        tries++;
        await getRepository(MediaRequest).update(request.id, {
          status: MediaRequestStatus.DECLINED,
        });
        throw timedOut();
      },
      sent: async () => undefined,
    });
    assert.strictEqual(tries, 1);
    assert.strictEqual(await statusOf(request.id), MediaRequestStatus.DECLINED);
  });

  it('is not declined by a Radarr scan while it waits', async () => {
    const { media, request } = await approved();
    const scanner = new RadarrScanner() as unknown as {
      resetOrphan(id: number, is4k: boolean): Promise<boolean>;
    };
    await sendApproved({
      request,
      media,
      app: 'Radarr',
      send: async () => {
        assert.strictEqual(await scanner.resetOrphan(media.id, false), false);
        return 7;
      },
      sent: async () => undefined,
    });
    assert.strictEqual(await statusOf(request.id), MediaRequestStatus.APPROVED);
    // Nothing on its way any more: cleaned up as before.
    assert.strictEqual(await scanner.resetOrphan(media.id, false), true);
    assert.strictEqual(await statusOf(request.id), MediaRequestStatus.DECLINED);
  });

  it('tries again when TMDB does not answer, before failing it', async () => {
    const { request } = await approved();
    const settings = getSettings();
    const { radarr } = settings;
    settings.radarr = [
      { id: 0, name: 'Radarr', isDefault: true, is4k: false } as never,
    ];
    // Still on its way until it has failed and people know, or a Radarr scan
    // could decline it in between.
    const heldWhenTold: boolean[] = [];
    mock.method(
      MediaRequest,
      'sendNotification',
      async (_request: MediaRequest, _media: Media, type: Notification) => {
        told.push(type);
        // Not the notice of its approval, sent on its own as it was saved.
        if (type === Notification.MEDIA_FAILED) {
          heldWhenTold.push(isBeingSent(request.id));
        }
        return true;
      }
    );
    const reads = mock.method(
      ExternalAPI.prototype as unknown as { get: () => Promise<unknown> },
      'get',
      async () => {
        throw timedOut();
      }
    );
    try {
      await new MediaRequestSubscriber().sendToRadarr(
        request,
        getRepository(MediaRequest).manager
      );
      assert.ok(isBeingSent(request.id));
      assert.strictEqual(
        await statusOf(request.id),
        MediaRequestStatus.APPROVED
      );
      for (let i = 0; i < 200 && isBeingSent(request.id); i++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.strictEqual(reads.mock.callCount(), 3);
      assert.strictEqual(await statusOf(request.id), MediaRequestStatus.FAILED);
      assert.deepStrictEqual(
        told.filter((type) => type === Notification.MEDIA_FAILED).length,
        1
      );
      assert.deepStrictEqual(heldWhenTold, [true]);
    } finally {
      settings.radarr = radarr;
    }
  });

  it('sends a series once TMDB answers again', async () => {
    const { request } = await approved();
    let sends = 0;
    const again = async (current: MediaRequest) => {
      sends++;
      assert.strictEqual(current.id, request.id);
      if (sends === 1) prepareLater(current, timedOut(), again);
    };
    assert.ok(prepareLater(request, timedOut(), again));
    for (let i = 0; i < 200 && isBeingSent(request.id); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.strictEqual(sends, 2);
    assert.strictEqual(isBeingSent(request.id), false);
    assert.strictEqual(
      prepareLater(request, new Error('Not found'), again),
      false
    );
  });

  it('sends after a restart what never reached Radarr', async () => {
    const { media, request } = await approved();
    const send = mock.method(
      MediaRequestSubscriber.prototype,
      'sendToRadarr',
      async () => undefined
    );
    await resumeUnsentRequests();
    assert.deepStrictEqual(
      send.mock.calls.map(
        (call) => (call.arguments as unknown as [MediaRequest])[0].id
      ),
      [request.id]
    );
    await getRepository(Media).update(media.id, { externalServiceId: 7 });
    assert.deepStrictEqual(await unsentRequests(), []);
  });
});

describe('why Radarr did not take a request', () => {
  it('knows what may pass', () => {
    assert.ok(mayPass(timedOut()));
    assert.ok(mayPass(failure('ECONNREFUSED')));
    assert.ok(mayPass(failure('ERR_BAD_RESPONSE', 503)));
    assert.strictEqual(mayPass(failure('ERR_BAD_REQUEST', 400)), false);
    assert.strictEqual(mayPass(new Error('Movie not found')), false);
  });

  it('says it without an address', () => {
    assert.strictEqual(
      refusalReason(failure('ECONNREFUSED'), 'Radarr'),
      'Radarr could not be reached'
    );
    assert.strictEqual(
      refusalReason(
        failure('ERR_BAD_REQUEST', 400, [
          { errorMessage: 'Root folder does not exist' },
        ]),
        'Radarr'
      ),
      'Radarr did not take the request: Root folder does not exist'
    );
    assert.strictEqual(
      refusalReason(
        new Error('Failed to add series', {
          cause: new Error('Series not found'),
        }),
        'Sonarr'
      ),
      'Sonarr did not take the request: Series not found'
    );
  });

  it('adds a movie once when Radarr took it but answered late', async () => {
    const added: string[] = [];
    let adds = 0;
    const server = createServer((req, res) => {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      req.resume();
      req.on('end', () => {
        const answer = (body: unknown) => {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(body));
        };
        const movie = {
          id: added.length ? 7 : 0,
          title: 'Glasswing',
          tmdbId: 99200,
          monitored: added.length > 0,
          tags: [],
        };
        if (path.endsWith('/movie') && req.method === 'POST') {
          adds++;
          added.push('Glasswing');
          // Taken, but the connection drops before the answer.
          res.destroy();
          return;
        }
        answer(path.endsWith('/movie/lookup') ? [movie] : {});
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const { port } = server.address() as AddressInfo;
      const radarr = new RadarrAPI({
        url: `http://127.0.0.1:${port}/api/v3`,
        apiKey: 'x',
      });
      const { media, request } = await approved();
      const ids: number[] = [];
      await sendApproved({
        request,
        media,
        app: 'Radarr',
        send: () =>
          radarr.addMovie({
            title: 'Glasswing',
            tmdbId: 99200,
            year: 2019,
            profileId: 1,
            qualityProfileId: 1,
            rootFolderPath: '/movies',
            minimumAvailability: 'released',
            tags: [],
            monitored: true,
            searchNow: false,
          }),
        sent: async (movie) => void ids.push(movie.id),
      });
      assert.strictEqual(adds, 1);
      assert.deepStrictEqual(ids, [7]);
    } finally {
      server.close();
    }
  });
});
