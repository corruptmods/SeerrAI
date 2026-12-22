import DelugeAPI, { delugeDownload } from '@server/api/downloadclients/deluge';
import NzbgetAPI, {
  nzbgetHistoryDownload,
  nzbgetJobId,
  nzbgetQueueDownload,
} from '@server/api/downloadclients/nzbget';
import RtorrentAPI, {
  rtorrentDownload,
  rtorrentRemovals,
  xmlRpcCall,
  xmlRpcResult,
} from '@server/api/downloadclients/rtorrent';
import TransmissionAPI, {
  transmissionDownload,
  transmissionTorrent,
} from '@server/api/downloadclients/transmission';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it, mock } from 'node:test';

/*
 * Transmission, Deluge, NZBGet and rTorrent live progress: how each maps its
 * states to a download stage, against stand-ins speaking the real protocols.
 */

const MB = 1024 * 1024;
const HASH = 'ab'.repeat(20);
const OTHER = 'cd'.repeat(20);
/** Sonarr's drone id for an NZB sent to NZBGet: a dashless GUID. */
const DRONE = '9f2c4e1ab7d34c0e8a5b6c7d8e9f0a1b';

describe('reading each client’s states', () => {
  it('Transmission', () => {
    const t = (status: number, extra = {}) =>
      transmissionDownload({
        hashString: HASH,
        status,
        sizeWhenDone: 100,
        leftUntilDone: 40,
        eta: 30,
        error: 0,
        peersSendingToUs: 2,
        ...extra,
      });
    assert.deepEqual(t(4), {
      size: 100,
      sizeLeft: 40,
      stage: 'downloading',
      secondsLeft: 30,
    });
    assert.deepEqual(
      [t(4, { peersSendingToUs: 0 }).stage, t(4, { peersSendingToUs: 0 }).step],
      ['stalled', 'noPeers']
    );
    assert.equal(t(0).stage, 'paused');
    assert.equal(t(0, { leftUntilDone: 0 }).stage, 'importing');
    assert.equal(t(6, { leftUntilDone: 0 }).stage, 'importing');
    assert.deepEqual([t(2).stage, t(2).step], ['queued', 'checking']);
    assert.equal(t(3).stage, 'queued');
    assert.equal(t(4, { metadataPercentComplete: 0.5 }).step, 'metadata');
    assert.equal(t(4, { error: 3 }).stage, 'stalled');
    assert.equal(t(4, { eta: -1 }).secondsLeft, undefined);
  });

  it('Transmission: what the swarm lacks of what is wanted', () => {
    const t = (extra = {}) =>
      transmissionTorrent({
        hashString: HASH,
        name: 'pack',
        status: 4,
        error: 0,
        percentDone: 0.4,
        rateDownload: 10,
        eta: 30,
        downloadDir: '/downloads',
        sizeWhenDone: 100,
        leftUntilDone: 60,
        ...extra,
      }).unavailable;
    assert.equal(t({ desiredAvailable: 45 }), 15);
    assert.equal(t({ desiredAvailable: 60 }), 0);
    assert.equal(t(), undefined);
    // Web seeds have everything, though they aren't peers.
    assert.equal(t({ desiredAvailable: 0, webseedsSendingToUs: 1 }), undefined);
  });

  it('Deluge', () => {
    const d = (state: string, extra = {}) =>
      delugeDownload({
        state,
        total_wanted: 100,
        total_done: 60,
        eta: 20,
        num_seeds: 3,
        ...extra,
      });
    assert.deepEqual(d('Downloading'), {
      size: 100,
      sizeLeft: 40,
      stage: 'downloading',
      secondsLeft: 20,
    });
    assert.equal(d('Downloading', { num_seeds: 0 }).step, 'noPeers');
    assert.equal(d('Seeding').stage, 'importing');
    assert.equal(d('Paused').stage, 'paused');
    assert.equal(d('Paused', { is_finished: true }).stage, 'importing');
    assert.equal(d('Queued').stage, 'queued');
    assert.deepEqual(
      [d('Moving').stage, d('Moving').step],
      ['finishing', 'moving']
    );
    assert.equal(d('Error').stage, 'stalled');
    assert.equal(d('Downloading', { eta: 0 }).secondsLeft, undefined);
  });

  it('NZBGet', () => {
    const status = { DownloadRate: 10 * MB, DownloadPaused: false };
    const g = (Status: string) => ({
      NZBID: 7,
      Status,
      FileSizeMB: 1000,
      RemainingSizeMB: 200,
    });
    assert.deepEqual(nzbgetQueueDownload(g('DOWNLOADING'), status, true), {
      size: 1000 * MB,
      sizeLeft: 200 * MB,
      stage: 'downloading',
      secondsLeft: 20,
    });
    // Paused, all that's left counts as paused; it's still left.
    assert.equal(
      nzbgetQueueDownload({ ...g('PAUSED'), PausedSizeMB: 200 }, status, false)
        .sizeLeft,
      200 * MB
    );
    // Several downloading share one speed, so no ETA for one.
    assert.equal(
      nzbgetQueueDownload(g('DOWNLOADING'), status, false).secondsLeft,
      undefined
    );
    assert.equal(
      nzbgetQueueDownload(
        g('DOWNLOADING'),
        { ...status, DownloadPaused: true },
        true
      ).stage,
      'paused'
    );
    const step = (s: string) => {
      const live = nzbgetQueueDownload(g(s), status, true);
      return [live.stage, live.step];
    };
    assert.deepEqual(step('QUEUED'), ['queued', undefined]);
    assert.deepEqual(step('VERIFYING_SOURCES'), ['finishing', 'verifying']);
    assert.deepEqual(step('REPAIRING'), ['finishing', 'repairing']);
    assert.deepEqual(step('UNPACKING'), ['finishing', 'unpacking']);
    assert.deepEqual(step('MOVING'), ['finishing', 'moving']);
    assert.deepEqual(step('EXECUTING_SCRIPT'), ['finishing', 'script']);
    assert.deepEqual(step('PP_FINISHED'), ['importing', undefined]);

    const h = (Status: string) =>
      nzbgetHistoryDownload({ NZBID: 7, Status, FileSizeMB: 10 }).stage;
    assert.equal(h('SUCCESS/ALL'), 'importing');
    assert.equal(h('FAILURE/PAR'), 'failed');
    assert.equal(h('WARNING/SCRIPT'), 'needsAttention');
    assert.equal(h('DELETED/MANUAL'), 'failed');
  });

  it('NZBGet jobs are known by the id Sonarr recorded', () => {
    assert.equal(
      nzbgetJobId({
        NZBID: 7,
        Parameters: [{ Name: 'drone', Value: DRONE.toUpperCase() }],
      }),
      DRONE
    );
    assert.equal(nzbgetJobId({ NZBID: 7 }), '7');
  });

  it('rTorrent', () => {
    const r = (extra = {}) =>
      rtorrentDownload({
        hash: HASH,
        state: 1,
        isActive: 1,
        isOpen: 1,
        complete: 0,
        sizeBytes: 100,
        leftBytes: 50,
        downRate: 10,
        isHashChecking: 0,
        peersConnected: 4,
        chunkSize: 10,
        wantedChunks: 5,
        ...extra,
      });
    assert.deepEqual(r(), {
      size: 100,
      sizeLeft: 50,
      stage: 'downloading',
      secondsLeft: 5,
    });
    assert.equal(r({ complete: 1, leftBytes: 0 }).stage, 'importing');
    // A skipped file counts as left and never complete, as in rTorrent
    // 0.9.8. The wanted files are in.
    assert.deepEqual(r({ leftBytes: 30, wantedChunks: 0 }), {
      size: 70,
      sizeLeft: 0,
      stage: 'importing',
    });
    // Still downloading wanted files: only their remainder counts.
    assert.deepEqual(r({ leftBytes: 60, wantedChunks: 2 }), {
      size: 60,
      sizeLeft: 20,
      stage: 'downloading',
      secondsLeft: 2,
    });
    assert.equal(r({ isActive: 0 }).stage, 'paused');
    assert.equal(r({ state: 0 }).stage, 'paused');
    assert.equal(r({ peersConnected: 0 }).step, 'noPeers');
    assert.deepEqual(
      [r({ isHashChecking: 1 }).stage, r({ isHashChecking: 1 }).step],
      ['queued', 'checking']
    );
  });

  it('rTorrent’s XML-RPC, both ways', async () => {
    assert.equal(
      xmlRpcCall('d.multicall2', ['', 'main', 'd.hash=']),
      '<?xml version="1.0"?><methodCall><methodName>d.multicall2</methodName><params><param><value><string></string></value></param><param><value><string>main</string></value></param><param><value><string>d.hash=</string></value></param></params></methodCall>'
    );
    assert.deepEqual(
      await xmlRpcResult(
        '<?xml version="1.0"?><methodResponse><params><param><value><array><data>' +
          '<value><array><data><value><string>AB</string></value><value><i8>5</i8></value><value>plain</value></data></array></value>' +
          '</data></array></value></param></params></methodResponse>'
      ),
      [['AB', 5, 'plain']]
    );
    await assert.rejects(
      xmlRpcResult(
        '<methodResponse><fault><value><struct><member><name>faultCode</name><value><i4>-506</i4></value></member>' +
          '<member><name>faultString</name><value><string>Method not defined</string></value></member></struct></value></fault></methodResponse>'
      ),
      /rTorrent: Method not defined/
    );
  });

  it('rTorrent: deletes only what is inside the torrent’s folder', () => {
    assert.deepEqual(
      rtorrentRemovals({ directory: '/dl/Pack', isMultiFile: 1 }, [
        'Pack/S1/a.mkv',
        'Pack/../../srv/app.db',
        '/srv/app.db',
      ]),
      {
        files: ['/dl/Pack/S1/a.mkv'],
        folders: ['/dl/Pack/S1', '/dl/Pack'],
        refused: ['Pack/../../srv/app.db', '/srv/app.db'],
      }
    );
    // No folder from rTorrent: nothing under the root is removed.
    assert.deepEqual(
      rtorrentRemovals({ directory: '', isMultiFile: 0 }, ['a.mkv']),
      { files: [], folders: [], refused: ['a.mkv'] }
    );
  });

  it('rTorrent: keeps files another torrent in the client also has', async () => {
    const torrent = (
      hash: string,
      name: string,
      directory: string,
      isMultiFile: number
    ) => [
      hash.toUpperCase(),
      name,
      ...Array(9).fill(0),
      directory,
      isMultiFile,
      'backfill',
      '',
      0,
      0,
    ];
    const listed = [
      torrent(HASH, 'Harbour.Lights.S02', '/dl/Harbour.Lights.S02', 1),
      torrent(OTHER, 'Harbour.Lights.S02', '/dl/Harbour.Lights.S02', 1),
      torrent('ef'.repeat(20), 'Lantern.Song.mkv', '/dl', 0),
      torrent(`${'12'.repeat(20)}.meta`, `${'12'.repeat(20)}.meta`, '/dl', 0),
    ];
    const run: string[][] = [];
    const api = new RtorrentAPI({
      hostname: '127.0.0.1',
      port: 1,
      useSsl: false,
      urlBase: '',
      username: '',
      password: '',
    } as never);
    const rpc = api as unknown as {
      call: (method: string, params: unknown[]) => Promise<unknown>;
    };
    const calls = async (
      method: string,
      params: unknown[],
      files: string[]
    ) => {
      if (method === 'd.multicall2') return listed;
      if (method === 'f.multicall') return files.map((path) => [path, 1, 1, 1]);
      if (method === 'execute.throw') run.push(params.slice(1) as string[]);
      return 0;
    };

    mock.method(rpc, 'call', (method: string, params: unknown[]) =>
      calls(method, params, ['Harbour.Lights.S02E01.mkv', 'Extra/a.nfo'])
    );
    await api.deleteTorrent(HASH);
    assert.deepEqual(run, []);

    // A single file at another torrent's path is kept; its own are not.
    listed[0] = torrent(HASH, 'Static.Garden', '/dl/Static.Garden', 1);
    listed[1] = torrent(OTHER, 'Lantern.Song.mkv', '/dl/Static.Garden', 0);
    mock.restoreAll();
    mock.method(rpc, 'call', (method: string, params: unknown[]) =>
      calls(method, params, ['Lantern.Song.mkv', 'Glasswing.mkv'])
    );
    await api.deleteTorrent(HASH);
    assert.deepEqual(run, [
      ['rm', '-f', '--', '/dl/Static.Garden/Glasswing.mkv'],
    ]);
    mock.restoreAll();
  });
});

describe('adding and removing Backfill’s torrents', () => {
  const settings = {
    hostname: '127.0.0.1',
    port: 1,
    useSsl: false,
    urlBase: '',
    username: '',
    password: '',
  };
  const rpcOf = (api: unknown) =>
    api as { call: (method: string, params: unknown) => Promise<unknown> };

  it('Transmission: refuses a torrent it already holds, and changes nothing on it', async () => {
    const api = new TransmissionAPI(settings);
    const sent: string[] = [];
    mock.method(rpcOf(api), 'call', async (method: string) => {
      sent.push(method);
      return method === 'torrent-add'
        ? { 'torrent-duplicate': { hashString: OTHER } }
        : {};
    });
    await assert.rejects(
      api.addTorrent({
        magnet: `magnet:?xt=urn:btih:${OTHER}`,
        hash: HASH,
        category: 'backfill',
        metadataOnly: true,
      }),
      /already in Transmission/
    );
    assert.deepEqual(sent, ['torrent-add']);
    mock.restoreAll();
  });

  it('Transmission: removes a torrent added under another hash, without its data', async () => {
    const api = new TransmissionAPI(settings);
    const sent: [string, unknown][] = [];
    mock.method(rpcOf(api), 'call', async (method: string, args: unknown) => {
      sent.push([method, args]);
      return method === 'torrent-add'
        ? { 'torrent-added': { hashString: OTHER } }
        : {};
    });
    await assert.rejects(
      api.addTorrent({
        magnet: `magnet:?xt=urn:btih:${OTHER}`,
        hash: HASH,
        category: 'backfill',
      }),
      /another hash/
    );
    assert.deepEqual(
      sent.map(([method]) => method),
      ['torrent-add', 'torrent-remove']
    );
    assert.deepEqual(sent[1][1], { ids: [OTHER] });
    mock.restoreAll();
  });

  it('Transmission: removes data only when no other torrent shares it', async () => {
    const api = new TransmissionAPI(settings);
    let torrents: { hashString: string; name: string; downloadDir: string }[] =
      [];
    const removed: unknown[] = [];
    mock.method(rpcOf(api), 'call', async (method: string, args: unknown) => {
      if (method === 'torrent-get') return { torrents };
      removed.push(args);
      return {};
    });
    torrents = [
      { hashString: HASH, name: 'Harbour.Lights.S01', downloadDir: '/dl' },
      { hashString: OTHER, name: 'Harbour.Lights.S02', downloadDir: '/dl' },
    ];
    await api.deleteTorrent(HASH);
    torrents[1].name = 'Harbour.Lights.S01';
    await api.deleteTorrent(HASH);
    assert.deepEqual(removed, [
      { ids: [HASH], 'delete-local-data': true },
      { ids: [HASH], 'delete-local-data': false },
    ]);
    mock.restoreAll();
  });

  it('Deluge: removes a torrent added under another hash, without its data', async () => {
    const api = new DelugeAPI({ ...settings, password: 'x' } as never);
    const sent: [string, unknown][] = [];
    mock.method(rpcOf(api), 'call', async (method: string, params: unknown) => {
      sent.push([method, params]);
      return method === 'core.add_torrent_magnet' ? OTHER : true;
    });
    await assert.rejects(
      api.addTorrent({
        magnet: `magnet:?xt=urn:btih:${OTHER}`,
        hash: HASH,
        category: 'backfill',
      }),
      /another hash/
    );
    assert.deepEqual(sent.at(-1), ['core.remove_torrent', [OTHER, false]]);
    mock.restoreAll();
  });

  it('Deluge: removes data only when no other torrent shares it', async () => {
    const api = new DelugeAPI({ ...settings, password: 'x' } as never);
    let all: Record<string, { name: string; save_path: string }> = {};
    const removed: unknown[] = [];
    mock.method(rpcOf(api), 'call', async (method: string, params: unknown) => {
      if (method === 'core.get_torrents_status') return all;
      removed.push(params);
      return true;
    });
    all = {
      [HASH]: { name: 'Lantern.Song.mkv', save_path: '/dl' },
      [OTHER]: { name: 'Static.Garden', save_path: '/dl' },
    };
    await api.deleteTorrent(HASH);
    all[OTHER] = { name: 'Lantern.Song.mkv', save_path: '/dl/' };
    await api.deleteTorrent(HASH);
    assert.deepEqual(removed, [
      [HASH, true],
      [HASH, false],
    ]);
    mock.restoreAll();
  });

  it('rTorrent: counts only labels stored exactly as Backfill writes them', async () => {
    const api = new RtorrentAPI(settings as never);
    const row = (hash: string, label: string) => [
      hash.toUpperCase(),
      'Glasswing',
      ...Array(9).fill(0),
      '/dl/Glasswing',
      1,
      label,
      '',
      0,
      0,
    ];
    mock.method(rpcOf(api), 'call', async () => [
      row(HASH, 'backfill'),
      row(OTHER, 'backfil%6C'),
    ]);
    assert.deepEqual(
      (await api.listCategory('backfill')).map((t) => t.hash),
      [HASH]
    );
    mock.restoreAll();
  });
});

describe('talking to them', () => {
  const servers: http.Server[] = [];
  const ports: Record<string, number> = {};
  const calls: string[] = [];
  /** Whether Deluge's Web UI has its daemon. */
  let delugeConnected = false;
  /** Ends NZBGet's queued job as its queue is answered. */
  let nzbgetFinishes = false;
  let nzbgetFinished = false;

  const body = (req: http.IncomingMessage) =>
    new Promise<string>((resolve) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => resolve(raw));
    });

  const listen = (name: string, handler: http.RequestListener) =>
    new Promise<void>((resolve) => {
      const server = http.createServer(handler).listen(0, () => {
        ports[name] = (server.address() as AddressInfo).port;
        resolve();
      });
      servers.push(server);
    });

  const basic = (req: http.IncomingMessage) =>
    Buffer.from(
      String(req.headers.authorization ?? '').replace(/^Basic /, ''),
      'base64'
    ).toString();

  before(async () => {
    // Transmission: a 409 with a session id first, then that id is required.
    await listen('transmission', async (req, res) => {
      const { method, arguments: args } = JSON.parse(await body(req));
      calls.push(`transmission ${method}`);
      if (basic(req) !== 'admin:secret') {
        res.statusCode = 401;
        return res.end();
      }
      if (req.headers['x-transmission-session-id'] !== 'session-1') {
        res.statusCode = 409;
        res.setHeader('X-Transmission-Session-Id', 'session-1');
        return res.end();
      }
      res.setHeader('Content-Type', 'application/json');
      if (method === 'session-get') {
        return res.end(
          JSON.stringify({ result: 'success', arguments: { version: '4.0.6' } })
        );
      }
      res.end(
        JSON.stringify({
          result: 'success',
          arguments: {
            torrents: (args.ids as string[])
              .filter((id) => id === HASH)
              .map(() => ({
                hashString: HASH,
                status: 4,
                sizeWhenDone: 100,
                leftUntilDone: 25,
                eta: 12,
                error: 0,
                peersSendingToUs: 1,
              })),
          },
        })
      );
    });

    // Deluge: password sign-in, not yet connected to its daemon (as after a
    // restart). Deluge 2 lists daemon.get_version and no daemon.info, as a
    // real 2.x system.listMethods does; Deluge 1.3 (own port) the reverse.
    await listen('deluge', async (req, res) => {
      const { method, params, id } = JSON.parse(await body(req));
      calls.push(`deluge ${method}`);
      res.setHeader('Content-Type', 'application/json');
      const answer = (result: unknown, error: unknown = null) =>
        res.end(JSON.stringify({ result, error, id }));
      if (method === 'auth.login') {
        if (params[0] !== 'deluge-pass') return answer(false);
        res.setHeader('Set-Cookie', '_session_id=abc; Path=/json');
        return answer(true);
      }
      if (req.headers.cookie !== '_session_id=abc') {
        return answer(null, { message: 'Not authenticated', code: 1 });
      }
      if (method === 'web.connected') return answer(delugeConnected);
      if (method === 'web.get_hosts')
        return answer([['host-1', '127.0.0.1', 58846, 'Online']]);
      if (method === 'web.connect') {
        delugeConnected = params[0] === 'host-1';
        return answer([]);
      }
      if (!delugeConnected)
        return answer(null, { message: 'Not connected', code: 2 });
      if (method === 'daemon.get_version' && req.url !== '/old/json') {
        return answer('2.1.1');
      }
      if (method === 'daemon.info' && req.url === '/old/json') {
        return answer('1.3.15');
      }
      if (method === 'core.get_torrents_status') {
        return answer({
          [HASH]: {
            state: 'Seeding',
            total_wanted: 100,
            total_done: 100,
            eta: 0,
          },
        });
      }
      answer(null, { message: 'Unknown method', code: 2 });
    });

    // NZBGet: basic auth; one queued job with Sonarr's drone id, one in
    // history known only by its NZBID.
    await listen('nzbget', async (req, res) => {
      const { method } = JSON.parse(await body(req));
      calls.push(`nzbget ${method}`);
      if (basic(req) !== 'nzbget:tegbzn6789') {
        res.statusCode = 401;
        return res.end();
      }
      res.setHeader('Content-Type', 'application/json');
      const result =
        method === 'version'
          ? '24.3'
          : method === 'status'
            ? { DownloadRate: 5 * MB, DownloadPaused: false }
            : method === 'listgroups'
              ? [
                  {
                    NZBID: 11,
                    Status: 'DOWNLOADING',
                    FileSizeMB: 100,
                    RemainingSizeMB: 50,
                    Parameters: [{ Name: 'drone', Value: DRONE }],
                  },
                ]
              : [{ NZBID: 12, Status: 'SUCCESS/ALL', FileSizeMB: 20 }];
      if (nzbgetFinishes) {
        if (method === 'listgroups') {
          // Slow enough that a history read at the same time comes first.
          await new Promise((resolve) => setTimeout(resolve, 50));
          nzbgetFinished = true;
          return res.end(JSON.stringify({ result: [], id: 1 }));
        }
        if (method === 'history') {
          return res.end(
            JSON.stringify({
              result: nzbgetFinished
                ? [{ NZBID: 13, Status: 'SUCCESS/ALL', FileSizeMB: 20 }]
                : [],
              id: 1,
            })
          );
        }
      }
      res.end(JSON.stringify({ result, id: 1 }));
    });

    // rTorrent behind ruTorrent's RPC2, with basic auth.
    await listen('rtorrent', async (req, res) => {
      const xml = await body(req);
      calls.push(`rtorrent ${req.url}`);
      if (basic(req) !== 'rt:pw') {
        res.statusCode = 401;
        return res.end();
      }
      res.setHeader('Content-Type', 'text/xml');
      const value = (v: string) => `<value>${v}</value>`;
      if (xml.includes('system.client_version')) {
        return res.end(
          `<methodResponse><params><param>${value('<string>0.9.8</string>')}</param></params></methodResponse>`
        );
      }
      const row = (hash: string, left: number) =>
        value(
          `<array><data>${[
            `<string>${hash.toUpperCase()}</string>`,
            '<i8>1</i8>',
            '<i8>1</i8>',
            '<i8>1</i8>',
            '<i8>0</i8>',
            '<i8>1000</i8>',
            `<i8>${left}</i8>`,
            '<i8>100</i8>',
            '<i8>0</i8>',
            '<i8>3</i8>',
          ]
            .map(value)
            .join('')}</data></array>`
        );
      res.end(
        `<methodResponse><params><param>${value(
          `<array><data>${row(HASH, 500)}${row(OTHER, 0)}</data></array>`
        )}</param></params></methodResponse>`
      );
    });
  });

  after(() => servers.forEach((server) => server.close()));

  const at = (name: string, extra: Record<string, string> = {}) => ({
    hostname: '127.0.0.1',
    port: ports[name],
    useSsl: false,
    urlBase: '',
    username: '',
    password: '',
    ...extra,
  });

  it('Transmission: gets a session id once, then reads only the torrents asked for', async () => {
    const api = new TransmissionAPI(
      at('transmission', { username: 'admin', password: 'secret' })
    );
    assert.equal(await api.getVersion(), '4.0.6');
    const found = await api.getDownloads([HASH.toUpperCase(), 'sab-job-1']);
    assert.deepEqual([...found.keys()], [HASH]);
    assert.equal(found.get(HASH)?.secondsLeft, 12);
    // One 409 handshake, then straight through.
    assert.deepEqual(
      calls.filter((c) => c.startsWith('transmission')),
      [
        'transmission session-get',
        'transmission session-get',
        'transmission torrent-get',
      ]
    );
  });

  it('Transmission: says so when the sign-in is wrong', async () => {
    const api = new TransmissionAPI(
      at('transmission', { username: 'admin', password: 'nope' })
    );
    await assert.rejects(api.getVersion(), /did not accept the username/);
  });

  it('Deluge: signs in, connects its Web UI to the daemon, and reads', async () => {
    const api = new DelugeAPI(at('deluge', { password: 'deluge-pass' }));
    assert.equal(await api.getVersion(), '2.1.1');
    const found = await api.getDownloads([HASH, OTHER]);
    assert.equal(found.get(HASH)?.stage, 'importing');
    assert.equal(found.has(OTHER), false);
    assert.ok(calls.includes('deluge web.connect'));
  });

  it('Deluge: connects again when its Web UI has lost the daemon', async () => {
    const api = new DelugeAPI(at('deluge', { password: 'deluge-pass' }));
    await api.getVersion();
    delugeConnected = false;
    const found = await api.getDownloads([HASH]);
    assert.equal(found.get(HASH)?.stage, 'importing');
  });

  it('Deluge: reads the version of a 1.3 daemon, which has no daemon.get_version', async () => {
    const api = new DelugeAPI(
      at('deluge', { password: 'deluge-pass', urlBase: '/old' })
    );
    assert.equal(await api.getVersion(), '1.3.15');
  });

  it('Deluge: says so when the password is wrong', async () => {
    const api = new DelugeAPI({
      ...at('deluge', { password: 'wrong' }),
      // A different address, so the session above isn't reused.
      hostname: 'localhost',
    });
    await assert.rejects(
      api.getVersion(),
      /Deluge did not accept the password/
    );
  });

  it('Deluge: tests a wrong password as wrong, though the right one is signed in', async () => {
    const right = new DelugeAPI(at('deluge', { password: 'deluge-pass' }));
    assert.equal(await right.getVersion(), '2.1.1');
    await assert.rejects(
      new DelugeAPI(at('deluge', { password: 'wrong' })).getVersion(),
      /Deluge did not accept the password/
    );
  });

  it('NZBGet: matches jobs by Sonarr’s id or the NZBID', async () => {
    const api = new NzbgetAPI(
      at('nzbget', { username: 'nzbget', password: 'tegbzn6789' })
    );
    assert.equal(await api.getVersion(), '24.3');
    const found = await api.getDownloads([DRONE.toUpperCase(), '12', HASH]);
    assert.deepEqual(found.get(DRONE), {
      size: 100 * MB,
      sizeLeft: 50 * MB,
      stage: 'downloading',
      secondsLeft: 10,
    });
    assert.equal(found.get('12')?.stage, 'importing');
    assert.equal(found.has(HASH), false);
    await assert.rejects(
      new NzbgetAPI(
        at('nzbget', { username: 'nzbget', password: 'x' })
      ).getVersion(),
      /NZBGet did not accept/
    );
  });

  it('NZBGet: finds a job that finishes while it is asked', async () => {
    const api = new NzbgetAPI(
      at('nzbget', { username: 'nzbget', password: 'tegbzn6789' })
    );
    nzbgetFinishes = true;
    try {
      assert.ok(await api.getJob('13'));
      nzbgetFinished = false;
      assert.equal((await api.getDownloads(['13'])).has('13'), true);
    } finally {
      nzbgetFinishes = false;
    }
  });

  it('rTorrent: reads its view through RPC2 and keeps only the torrents asked for', async () => {
    const api = new RtorrentAPI(
      at('rtorrent', { username: 'rt', password: 'pw' })
    );
    assert.equal(await api.getVersion(), '0.9.8');
    const found = await api.getDownloads([HASH]);
    assert.deepEqual(found.get(HASH), {
      size: 1000,
      sizeLeft: 500,
      stage: 'downloading',
      secondsLeft: 5,
    });
    assert.equal(found.size, 1);
    assert.ok(calls.includes('rtorrent /RPC2'));
  });
});
