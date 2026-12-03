// Outgoing HTTPS must keep offering the hybrid post-quantum key exchange
// X25519MLKEM768. Each test runs a local TLS server that accepts nothing else,
// so a client that stops offering it fails to connect.

import ExternalAPI from '@server/api/externalapi';
import type { ProxySettings } from '@server/lib/settings';
import createCustomProxyAgent, {
  setForceIpv4First,
} from '@server/utils/customProxyAgent';
import axios from 'axios';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import net from 'node:net';
import { after, afterEach, before, describe, it, mock } from 'node:test';
import tls from 'node:tls';
import { Agent, setGlobalDispatcher } from 'undici';

const PQ_GROUP = 'X25519MLKEM768';
const LOST = `post-quantum key exchange (${PQ_GROUP}) would be lost`;

// --- A self-signed certificate for 127.0.0.1, built with node:crypto -------

const der = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  const len = body.length;
  let header: Buffer;
  if (len < 0x80) {
    header = Buffer.from([tag, len]);
  } else if (len < 0x100) {
    header = Buffer.from([tag, 0x81, len]);
  } else {
    header = Buffer.from([tag, 0x82, len >> 8, len & 0xff]);
  }
  return Buffer.concat([header, body]);
};
const seq = (...parts: Buffer[]) => der(0x30, ...parts);
const oid = (dotted: string): Buffer => {
  const [a, b, ...rest] = dotted.split('.').map(Number);
  const bytes = [a * 40 + b];
  for (const n of rest) {
    const chunk = [n & 0x7f];
    for (let v = n >> 7; v > 0; v >>= 7) {
      chunk.unshift((v & 0x7f) | 0x80);
    }
    bytes.push(...chunk);
  }
  return der(0x06, Buffer.from(bytes));
};
const utcTime = (date: Date): Buffer =>
  der(
    0x17,
    Buffer.from(date.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z')
  );

function selfSignedCert(): { key: string; cert: string } {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const ecdsaWithSha256 = seq(oid('1.2.840.10045.4.3.2'));
  const name = seq(
    der(0x31, seq(oid('2.5.4.3'), der(0x0c, Buffer.from('127.0.0.1'))))
  );
  const now = Date.now();
  const subjectAltName = seq(
    oid('2.5.29.17'),
    der(
      0x04,
      seq(
        der(0x82, Buffer.from('localhost')),
        der(0x87, Buffer.from([127, 0, 0, 1]))
      )
    )
  );
  const basicConstraints = seq(
    oid('2.5.29.19'),
    der(0x01, Buffer.from([0xff])),
    der(0x04, seq(der(0x01, Buffer.from([0xff]))))
  );
  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([2]))),
    // A positive serial in minimal DER: first byte 0x01-0x7f.
    der(0x02, Buffer.concat([Buffer.from([0x01]), crypto.randomBytes(8)])),
    ecdsaWithSha256,
    name,
    seq(utcTime(new Date(now - 60_000)), utcTime(new Date(now + 3_600_000))),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, seq(basicConstraints, subjectAltName))
  );
  const signature = crypto.sign('sha256', tbs, privateKey);
  const certDer = seq(
    tbs,
    ecdsaWithSha256,
    der(0x03, Buffer.from([0]), signature)
  );
  const base64Lines = certDer.toString('base64').match(/.{1,64}/g) ?? [];
  const cert = `-----BEGIN CERTIFICATE-----\n${base64Lines.join('\n')}\n-----END CERTIFICATE-----\n`;
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    cert,
  };
}

// --- A TLS server that only accepts X25519MLKEM768 ------------------------

const { key, cert } = selfSignedCert();
let server: http.Server;
let tlsServer: tls.Server;
let origin: string;
let port: number;
let defaultCAs: string[];

class TestExternalAPI extends ExternalAPI {
  public constructor() {
    super(origin, {});
  }

  public async ping(): Promise<string> {
    const res = await this.axios.get<string>('/ping', { responseType: 'text' });
    return res.data;
  }
}

const expectPq = async (label: string, request: () => Promise<string>) => {
  let body: string;
  try {
    body = await request();
  } catch (e) {
    assert.fail(
      `${label} could not connect to a server that only accepts ${PQ_GROUP}: ` +
        `${LOST}. Cause: ${e.cause?.message ?? e.message}`
    );
  }
  assert.equal(body, 'pong', `${label}: unexpected response`);
};

before(async () => {
  // Trust the test certificate the way a system CA is trusted, so every
  // client below keeps its own defaults.
  defaultCAs = tls.getCACertificates('default');
  tls.setDefaultCACertificates([...defaultCAs, cert]);

  tlsServer = tls.createServer({
    key,
    cert,
    ecdhCurve: PQ_GROUP,
    minVersion: 'TLSv1.3',
  });
  // Serve HTTP over that TLS server.
  server = http.createServer((_req, res) => {
    res.setHeader('connection', 'close');
    res.end('pong');
  });
  tlsServer.on('secureConnection', (socket) => {
    server.emit('connection', socket);
  });
  await new Promise<void>((resolve) =>
    tlsServer.listen(0, '127.0.0.1', resolve)
  );
  port = (tlsServer.address() as AddressInfo).port;
  origin = `https://127.0.0.1:${port}`;
});

after(() => {
  tlsServer.close();
  server.close();
  tls.setDefaultCACertificates(defaultCAs);
});

describe('post-quantum TLS for outgoing requests', () => {
  it('runs on OpenSSL 3.5 or newer', () => {
    const [major, minor] = process.versions.openssl.split('.').map(Number);
    assert.ok(
      major > 3 || (major === 3 && minor >= 5),
      `Node bundles OpenSSL ${process.versions.openssl}; ${PQ_GROUP} needs 3.5 or newer, so ${LOST}`
    );
  });

  it('has ML-KEM and ML-DSA keys in node:crypto (Node 24 and newer)', (t) => {
    const nodeMajor = Number(process.versions.node.split('.')[0]);
    if (nodeMajor < 24) {
      t.skip(`Node ${process.versions.node} has no ML-KEM / ML-DSA key types`);
      return;
    }
    // Typed loosely: older @types/node does not list these key types.
    const generate = crypto.generateKeyPairSync as (type: string) => unknown;
    for (const type of ['ml-kem-768', 'ml-dsa-65']) {
      assert.doesNotThrow(
        () => generate(type),
        `crypto.generateKeyPairSync('${type}') failed`
      );
    }
  });

  it('negotiates it with a default tls.connect', async () => {
    await expectPq('tls.connect()', () => {
      return new Promise<string>((resolve, reject) => {
        const socket = tls.connect({ host: '127.0.0.1', port }, () => {
          socket.end();
          resolve('pong');
        });
        socket.on('error', reject);
      });
    });
  });

  describe('through the app', () => {
    afterEach(async () => {
      setForceIpv4First(false);
      await createCustomProxyAgent({ ...proxySettings(0), enabled: false });
      mock.restoreAll();
    });

    it('negotiates it for ExternalAPI clients on the default agent', async () => {
      await expectPq('ExternalAPI (axios, default https agent)', () =>
        new TestExternalAPI().ping()
      );
    });

    it('negotiates it with "Force IPv4 first" on', async () => {
      setForceIpv4First(true);
      await expectPq('ExternalAPI (axios, IPv4 https agent)', () =>
        new TestExternalAPI().ping()
      );
    });

    it('negotiates it for fetch()', async () => {
      await expectPq('fetch() (undici global dispatcher)', async () =>
        (await fetch(`${origin}/ping`)).text()
      );
      setGlobalDispatcher(new Agent({ connect: { family: 4 } }));
      await expectPq('fetch() (undici agent, IPv4)', async () =>
        (await fetch(`${origin}/ping`)).text()
      );
    });

    it('negotiates it through the HTTP(S) proxy setting', async () => {
      // A CONNECT proxy on loopback; TLS still runs end to end.
      const proxy = http.createServer();
      proxy.on('connect', (req, clientSocket, head) => {
        const [host, targetPort] = (req.url ?? '').split(':');
        const upstream = net.connect(Number(targetPort), host, () => {
          clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          upstream.write(head);
          upstream.pipe(clientSocket);
          clientSocket.pipe(upstream);
        });
        upstream.on('error', () => clientSocket.destroy());
        clientSocket.on('error', () => upstream.destroy());
      });
      await new Promise<void>((resolve) =>
        proxy.listen(0, '127.0.0.1', resolve)
      );
      try {
        mock.method(axios, 'head', async () => ({ status: 200 }));
        await createCustomProxyAgent(
          proxySettings((proxy.address() as AddressInfo).port)
        );
        await expectPq('ExternalAPI (axios, proxy agent)', () =>
          new TestExternalAPI().ping()
        );
        await expectPq('fetch() (undici proxy agent)', async () =>
          (await fetch(`${origin}/ping`)).text()
        );
      } finally {
        proxy.closeAllConnections();
        proxy.close();
      }
    });
  });
});

const proxySettings = (proxyPort: number): ProxySettings => ({
  enabled: true,
  hostname: '127.0.0.1',
  port: proxyPort,
  useSsl: false,
  user: '',
  password: '',
  bypassFilter: '',
  bypassLocalAddresses: false,
});
