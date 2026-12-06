import type {
  ClientTorrent,
  ClientTorrentFile,
  LiveDownload,
  TorrentClient,
} from '@server/api/downloadclients/types';
import {
  CLIENT_TIMEOUT_MS,
  clientBaseUrl,
  confirmListed,
  isTorrentHash,
} from '@server/api/downloadclients/types';
import type { DownloadClientSettings } from '@server/lib/settings';
import type { AxiosInstance } from 'axios';
import axios, { isAxiosError } from 'axios';
import { parseStringPromise } from 'xml2js';

/*
 * Reads every torrent in rTorrent's main view and keeps those Radarr and
 * Sonarr sent, by hash (their download id). XML-RPC is reached through
 * whatever web server exposes it (ruTorrent's, usually "RPC2"), with its
 * basic auth if any.
 *
 * For Backfill it also adds torrents, picks their files and removes them.
 * Backfill's category is ruTorrent's label (custom1). The RPC cannot delete
 * files, so they are deleted via "execute", one known file at a time, as
 * ruTorrent's "erase data" does. rTorrent cannot stop a magnet once its file
 * list is in; Backfill polls it closely until then.
 */

/** One torrent, fields in FIELDS order. */
export interface RtorrentTorrent {
  hash: string;
  /** 0 stopped, 1 started. */
  state: number;
  /** 0 when paused (open but not active). */
  isActive: number;
  isOpen: number;
  complete: number;
  sizeBytes: number;
  leftBytes: number;
  /** Bytes a second. */
  downRate: number;
  isHashChecking: number;
  peersConnected: number;
  chunkSize: number;
  /** Chunks of wanted files still to come (once opened). */
  wantedChunks: number;
}

const FIELDS = [
  'd.hash=',
  'd.state=',
  'd.is_active=',
  'd.is_open=',
  'd.complete=',
  'd.size_bytes=',
  'd.left_bytes=',
  'd.down.rate=',
  'd.is_hash_checking=',
  'd.peers_connected=',
  'd.chunk_size=',
  'd.wanted_chunks=',
];

/**
 * Wanted and remaining size of a torrent. rTorrent's sizes include skipped
 * files and it calls a torrent complete only once every file is in, so a
 * torrent with skipped files is measured by its wanted chunks still to come.
 * Before first open every chunk counts as wanted, which is harmless: nothing
 * is in yet.
 */
export const rtorrentWanted = (torrent: {
  sizeBytes: number;
  completedBytes: number;
  complete: number;
  isOpen: number;
  chunkSize: number;
  wantedChunks: number;
}): { size: number; left: number; done: boolean } => {
  const all = Math.max(0, Number(torrent.sizeBytes) || 0);
  const have = Math.min(all, Math.max(0, Number(torrent.completedBytes) || 0));
  const chunks = Number(torrent.wantedChunks);
  const measured = Number.isFinite(chunks) && chunks >= 0 && !!torrent.isOpen;
  const left = measured
    ? Math.min(all - have, chunks * Math.max(0, Number(torrent.chunkSize) || 0))
    : all - have;
  const done = !!torrent.complete || (all > 0 && measured && chunks === 0);
  return { size: done ? have : have + left, left: done ? 0 : left, done };
};

export const rtorrentDownload = (torrent: RtorrentTorrent): LiveDownload => {
  const all = Math.max(0, Number(torrent.sizeBytes) || 0);
  const wanted = rtorrentWanted({
    ...torrent,
    completedBytes: all - Math.max(0, Number(torrent.leftBytes) || 0),
  });
  const sizeLeft = wanted.left;
  const base = { size: wanted.size, sizeLeft };
  const done = wanted.done || (all > 0 && sizeLeft === 0);

  if (torrent.isHashChecking) {
    return done
      ? { ...base, stage: 'finishing', step: 'checking' }
      : { ...base, stage: 'queued', step: 'checking' };
  }
  if (done) {
    return { ...base, stage: 'importing' };
  }
  if (!torrent.state || !torrent.isOpen || !torrent.isActive) {
    return { ...base, stage: 'paused' };
  }
  if (!torrent.peersConnected) {
    return { ...base, stage: 'stalled', step: 'noPeers' };
  }
  const rate = Number(torrent.downRate) || 0;
  return {
    ...base,
    stage: 'downloading',
    secondsLeft: rate > 0 ? Math.round(sizeLeft / rate) : undefined,
  };
};

type XmlValue =
  string | number | boolean | XmlValue[] | { [name: string]: XmlValue } | null;

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export type XmlParam =
  | string
  | number
  | boolean
  | Buffer
  | XmlParam[]
  | { [name: string]: XmlParam };

const toValue = (param: XmlParam): string => {
  if (typeof param === 'string') return `<string>${escape(param)}</string>`;
  if (typeof param === 'boolean') return `<boolean>${param ? 1 : 0}</boolean>`;
  if (typeof param === 'number') {
    const whole = Math.trunc(param);
    return Math.abs(whole) < 2 ** 31
      ? `<i4>${whole}</i4>`
      : `<i8>${whole}</i8>`;
  }
  if (Buffer.isBuffer(param))
    return `<base64>${param.toString('base64')}</base64>`;
  if (Array.isArray(param)) {
    return `<array><data>${param
      .map((p) => `<value>${toValue(p)}</value>`)
      .join('')}</data></array>`;
  }
  return `<struct>${Object.entries(param)
    .map(
      ([name, value]) =>
        `<member><name>${escape(name)}</name><value>${toValue(value)}</value></member>`
    )
    .join('')}</struct>`;
};

/** Builds an XML-RPC call body. */
export const xmlRpcCall = (method: string, params: XmlParam[]): string =>
  `<?xml version="1.0"?><methodCall><methodName>${escape(method)}</methodName><params>${params
    .map((p) => `<param><value>${toValue(p)}</value></param>`)
    .join('')}</params></methodCall>`;

type Node = Record<string, unknown[]> | string;

/** Decodes one <value> as xml2js parses it (every child in an array). */
const fromValue = (value: Node): XmlValue => {
  if (typeof value === 'string') return value; // untyped means string
  const [type, inner] = Object.entries(value).find(([key]) => key !== '$') ?? [
    'string',
    [''],
  ];
  const first = (inner as unknown[])?.[0];
  switch (type) {
    case 'string':
      return typeof first === 'string' ? first : '';
    case 'i4':
    case 'i8':
    case 'int':
    case 'double':
      return Number(first);
    case 'boolean':
      return String(first) === '1';
    case 'array': {
      const data = (first as { data?: { value?: Node[] }[] } | undefined)
        ?.data?.[0];
      return (data?.value ?? []).map(fromValue);
    }
    case 'struct': {
      const members =
        (first as { member?: { name: string[]; value: Node[] }[] } | undefined)
          ?.member ?? [];
      return Object.fromEntries(
        members.map((m) => [String(m.name?.[0]), fromValue(m.value?.[0] ?? '')])
      );
    }
    default:
      return typeof first === 'string' ? first : null;
  }
};

/** An XML-RPC response's result; throws its fault. */
export const xmlRpcResult = async (xml: string): Promise<XmlValue> => {
  const doc = await parseStringPromise(xml);
  const response = doc?.methodResponse;
  if (!response) throw new Error('rTorrent: not an XML-RPC answer.');
  if (response.fault) {
    const members =
      response.fault[0]?.value?.[0]?.struct?.[0]?.member ??
      ([] as { name: string[]; value: Node[] }[]);
    const reason = members.find(
      (m: { name: string[] }) => m.name?.[0] === 'faultString'
    );
    throw new Error(
      `rTorrent: ${reason ? String(fromValue(reason.value[0])) : 'fault'}`
    );
  }
  return fromValue(response.params?.[0]?.param?.[0]?.value?.[0] ?? '');
};

/** Fields Backfill reads per torrent, in response order. */
const INFO_FIELDS = [
  'd.hash=',
  'd.name=',
  'd.state=',
  'd.is_open=',
  'd.is_active=',
  'd.complete=',
  'd.size_bytes=',
  'd.completed_bytes=',
  'd.down.rate=',
  'd.is_hash_checking=',
  'd.message=',
  'd.directory=',
  'd.is_multi_file=',
  'd.custom1=',
  'd.custom=seerr_added',
  'd.chunk_size=',
  'd.wanted_chunks=',
];

export interface RtorrentInfo {
  hash: string;
  name: string;
  state: number;
  isOpen: number;
  isActive: number;
  complete: number;
  sizeBytes: number;
  completedBytes: number;
  downRate: number;
  isHashChecking: number;
  message: string;
  /** A multi-file torrent's own folder; a single file's parent. */
  directory: string;
  isMultiFile: number;
  /** As stored: ruTorrent URL-encodes it. */
  label: string;
  /** When Seerr added it, in seconds; empty if Seerr didn't. */
  addedBySeerr: string;
  chunkSize: number;
  /** Chunks of wanted files still to come (once opened). */
  wantedChunks: number;
}

const infoOf = (row: XmlValue[]): RtorrentInfo => {
  const [
    hash,
    name,
    state,
    isOpen,
    isActive,
    complete,
    sizeBytes,
    completedBytes,
    downRate,
    isHashChecking,
    message,
    directory,
    isMultiFile,
    label,
    addedBySeerr,
    chunkSize,
    wantedChunks,
  ] = row;
  return {
    hash: String(hash ?? ''),
    name: String(name ?? ''),
    state: Number(state),
    isOpen: Number(isOpen),
    isActive: Number(isActive),
    complete: Number(complete),
    sizeBytes: Number(sizeBytes),
    completedBytes: Number(completedBytes),
    downRate: Number(downRate),
    isHashChecking: Number(isHashChecking),
    message: String(message ?? ''),
    directory: String(directory ?? ''),
    isMultiFile: Number(isMultiFile),
    label: String(label ?? ''),
    addedBySeerr: String(addedBySeerr ?? ''),
    chunkSize: Number(chunkSize),
    wantedChunks: Number(wantedChunks),
  };
};

/** A magnet's placeholder name until its file list is in: "<HASH>.meta". */
const isMeta = (name: string) => /^[0-9a-f]{40}\.meta$/i.test(name);

/** One slash between parts, none at the end. */
const tidyPath = (path: string) =>
  path.replace(/\/{2,}/g, '/').replace(/(?<=.)\/$/, '');

const parentOf = (path: string) => path.replace(/\/+[^/]*\/*$/, '') || '/';
const lastPart = (path: string) =>
  path.replace(/\/+$/, '').split('/').pop() ?? '';

/**
 * Paths to delete for a torrent's data: each file, then a multi-file
 * torrent's folders, deepest first. A name that escapes the torrent's folder
 * (a ".." part or an absolute path) is refused, as is every name when
 * rTorrent gives no folder.
 */
export const rtorrentRemovals = (
  info: Pick<RtorrentInfo, 'directory' | 'isMultiFile'>,
  names: string[]
): { files: string[]; folders: string[]; refused: string[] } => {
  const base = info.isMultiFile ? parentOf(info.directory) : info.directory;
  const inside = (name: string) =>
    base.length > 1 && !name.startsWith('/') && !name.split('/').includes('..');
  const files = names.filter(inside).map((name) => `${base}/${name}`);
  const folders = new Set<string>();
  if (info.isMultiFile) {
    for (const file of files) {
      let dir = parentOf(file);
      while (dir.length > base.length) {
        folders.add(dir);
        dir = parentOf(dir);
      }
    }
  }
  return {
    files,
    folders: [...folders].sort((a, b) => b.length - a.length),
    refused: names.filter((name) => !inside(name)),
  };
};

/**
 * Where each torrent's data is: a multi-file torrent's folder, a single
 * file's path. Magnets still fetching their file list have none yet.
 */
const rtorrentDataRoots = (
  torrents: Pick<RtorrentInfo, 'name' | 'directory' | 'isMultiFile'>[]
): string[] =>
  torrents
    .filter((t) => !isMeta(t.name) && t.directory)
    .map((t) =>
      tidyPath(t.isMultiFile ? t.directory : `${t.directory}/${t.name}`)
    )
    .filter((root) => root.length > 1);

/** True when a path is, holds or is inside one of these data roots. */
const inDataOf = (roots: string[], path: string): boolean => {
  const tidy = tidyPath(path);
  return roots.some(
    (root) =>
      tidy === root ||
      tidy.startsWith(`${root}/`) ||
      root.startsWith(`${tidy}/`)
  );
};

export const rtorrentTorrent = (info: RtorrentInfo): ClientTorrent => {
  const { size, left, done } = rtorrentWanted(info);
  const speed = Math.max(0, info.downRate || 0);
  const added = Number(info.addedBySeerr);
  const base = {
    hash: info.hash.toLowerCase(),
    name: info.name,
    progress: size ? (size - left) / size : 0,
    speed,
    secondsLeft: speed > 0 && left > 0 ? Math.round(left / speed) : undefined,
    // Multi-file names start with the torrent's folder, so use its parent.
    savePath: info.isMultiFile ? parentOf(info.directory) : info.directory,
    addedAt: added > 0 ? added * 1000 : undefined,
  };
  if (isMeta(info.name)) return { ...base, state: 'metadata' };
  if (info.isHashChecking) return { ...base, state: 'checking' };
  if (done) return { ...base, state: 'done' };
  // rTorrent closes a torrent on error and sets its message.
  if (!info.state && info.message && !/tracker/i.test(info.message)) {
    return { ...base, state: 'error', error: info.message };
  }
  if (!info.state || !info.isOpen || !info.isActive) {
    return { ...base, state: 'paused' };
  }
  return { ...base, state: 'downloading' };
};

class RtorrentAPI implements TorrentClient {
  public readonly product = 'rTorrent';
  public readonly stopsAtMetadata = false;
  private axios: AxiosInstance;

  constructor(
    settings: Pick<
      DownloadClientSettings,
      'hostname' | 'port' | 'useSsl' | 'urlBase' | 'username' | 'password'
    >
  ) {
    this.axios = axios.create({
      baseURL: clientBaseUrl({
        ...settings,
        urlBase: settings.urlBase || 'RPC2',
      }),
      timeout: CLIENT_TIMEOUT_MS,
      headers: { 'Content-Type': 'text/xml' },
      responseType: 'text',
      auth: settings.username
        ? { username: settings.username, password: settings.password ?? '' }
        : undefined,
    });
  }

  private async call(method: string, params: XmlParam[] = []) {
    try {
      const { data } = await this.axios.post<string>(
        '',
        xmlRpcCall(method, params)
      );
      return await xmlRpcResult(String(data));
    } catch (e) {
      if (isAxiosError(e) && e.response?.status === 401) {
        throw new Error('rTorrent did not accept the username or password.', {
          cause: e,
        });
      }
      throw e;
    }
  }

  /** Batches calls; throws on the first that fails. */
  private async multicall(
    calls: { method: string; params: XmlParam[] }[]
  ): Promise<XmlValue[]> {
    if (!calls.length) return [];
    const answers = await this.call('system.multicall', [
      calls.map((c) => ({ methodName: c.method, params: c.params })),
    ]);
    return (Array.isArray(answers) ? answers : []).map((answer) => {
      if (Array.isArray(answer)) return answer[0];
      const fault = answer as { faultString?: XmlValue } | null;
      throw new Error(`rTorrent: ${String(fault?.faultString ?? 'fault')}`);
    });
  }

  private async torrents(): Promise<RtorrentInfo[]> {
    const rows = await this.call('d.multicall2', ['', 'main', ...INFO_FIELDS]);
    return (Array.isArray(rows) ? rows : [])
      .filter((row): row is XmlValue[] => Array.isArray(row))
      .map(infoOf);
  }

  private async info(hash: string): Promise<RtorrentInfo | undefined> {
    return (await this.torrents()).find(
      (t) => t.hash.toLowerCase() === hash.toLowerCase()
    );
  }

  public async addTorrent(options: {
    torrent?: Buffer;
    magnet?: string;
    hash: string;
    category: string;
    metadataOnly?: boolean;
  }): Promise<void> {
    const commands = [
      `d.custom1.set=${encodeURIComponent(options.category)}`,
      `d.custom.set=seerr_added,${Math.floor(Date.now() / 1000)}`,
    ];
    if (options.torrent) {
      // Loaded stopped, so its files can be chosen first.
      await this.call('load.raw_verbose', ['', options.torrent, ...commands]);
    } else if (options.magnet) {
      // A stopped magnet never fetches its file list.
      await this.call('load.start_verbose', ['', options.magnet, ...commands]);
    } else {
      throw new Error('A torrent file or magnet link is needed.');
    }
    await confirmListed(this, options.hash);
  }

  /** Labels need no setup. */
  public async ensureCategory(): Promise<void> {
    return;
  }

  public async findTorrent(hash: string): Promise<ClientTorrent | undefined> {
    const info = await this.info(hash);
    return info ? rtorrentTorrent(info) : undefined;
  }

  public async listCategory(category: string): Promise<ClientTorrent[]> {
    // ruTorrent keeps labels URL-encoded; compared as stored.
    const label = encodeURIComponent(category);
    return (await this.torrents())
      .filter((t) => t.label === label)
      .map(rtorrentTorrent);
  }

  public async getFiles(hash: string): Promise<ClientTorrentFile[]> {
    const info = await this.info(hash);
    if (!info || isMeta(info.name)) return [];
    const rows = await this.call('f.multicall', [
      info.hash,
      '',
      'f.path=',
      'f.size_bytes=',
      'f.completed_chunks=',
      'f.size_chunks=',
    ]);
    const folder = info.isMultiFile ? `${lastPart(info.directory)}/` : '';
    return (Array.isArray(rows) ? rows : [])
      .filter((row): row is XmlValue[] => Array.isArray(row))
      .map(([path, size, completed, chunks], index) => ({
        index,
        name: `${folder}${String(path ?? '')}`,
        size: Number(size) || 0,
        progress: Number(chunks) ? Number(completed) / Number(chunks) : 1,
      }));
  }

  public async setFilePriority(
    hash: string,
    indexes: number[],
    priority: 0 | 1
  ): Promise<void> {
    if (!indexes.length) return;
    const target = hash.toUpperCase();
    await this.multicall([
      ...indexes.map((index) => ({
        method: 'f.priority.set',
        params: [`${target}:f${index}`, priority] as XmlParam[],
      })),
      { method: 'd.update_priorities', params: [target] },
    ]);
  }

  public async startTorrent(hash: string): Promise<void> {
    const target = hash.toUpperCase();
    await this.multicall([
      { method: 'd.open', params: [target] },
      { method: 'd.start', params: [target] },
    ]);
  }

  public async stopTorrent(hash: string): Promise<void> {
    const target = hash.toUpperCase();
    await this.multicall([
      { method: 'd.stop', params: [target] },
      { method: 'd.close', params: [target] },
    ]);
  }

  /**
   * Removes the torrent, then deletes its files one by one and a multi-file
   * torrent's emptied folders; never anything else, nor anything another
   * torrent's data is in (a cross-seed of the same files).
   */
  public async deleteTorrent(hash: string): Promise<void> {
    const all = await this.torrents();
    const info = all.find((t) => t.hash.toLowerCase() === hash.toLowerCase());
    if (!info) return;
    const files = isMeta(info.name) ? [] : await this.getFiles(info.hash);
    const othersData = rtorrentDataRoots(all.filter((t) => t !== info));
    const shared = (path: string) => inDataOf(othersData, path);
    await this.call('d.erase', [info.hash]);
    const removals = rtorrentRemovals(
      info,
      files.map((file) => file.name)
    );
    const failed = removals.refused.map(
      (name) => `${name} is not inside the torrent's folder`
    );
    for (const path of removals.files.filter((p) => !shared(p))) {
      await this.call('execute.throw', ['', 'rm', '-f', '--', path]).catch(
        (e) => failed.push((e as Error).message)
      );
    }
    // rmdir only removes empty folders.
    for (const dir of removals.folders.filter((d) => !shared(d))) {
      await this.call('execute.throw', ['', 'rmdir', '--', dir]).catch(
        () => undefined
      );
    }
    if (failed.length) {
      throw new Error(
        `rTorrent removed the torrent but could not delete its files: ${failed[0]}`
      );
    }
  }

  public async backfillProblems(): Promise<string[]> {
    try {
      await this.call('execute.throw', ['', 'true']);
      return [];
    } catch {
      return [
        'rTorrent will not run commands (its execute command), so Backfill cannot delete what is left of a download it removes. ruTorrent\'s own "erase data" needs it too.',
      ];
    }
  }

  public async getVersion(): Promise<string> {
    return String((await this.call('system.client_version')) || 'unknown');
  }

  public async getDownloads(ids: string[]): Promise<Map<string, LiveDownload>> {
    const found = new Map<string, LiveDownload>();
    const mine = new Set(
      ids.filter(isTorrentHash).map((id) => id.toLowerCase())
    );
    if (!mine.size) {
      return found;
    }
    // rTorrent can't filter by hash, so read the whole view once.
    const rows = await this.call('d.multicall2', ['', 'main', ...FIELDS]);
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!Array.isArray(row)) continue;
      const [hash, ...rest] = row;
      const id = String(hash ?? '').toLowerCase();
      if (!mine.has(id)) continue;
      const [
        state,
        isActive,
        isOpen,
        complete,
        sizeBytes,
        leftBytes,
        downRate,
        isHashChecking,
        peersConnected,
        chunkSize,
        wantedChunks,
      ] = rest.map(Number);
      found.set(
        id,
        rtorrentDownload({
          hash: id,
          state,
          isActive,
          isOpen,
          complete,
          sizeBytes,
          leftBytes,
          downRate,
          isHashChecking,
          peersConnected,
          chunkSize,
          wantedChunks,
        })
      );
    }
    return found;
  }
}

export default RtorrentAPI;
