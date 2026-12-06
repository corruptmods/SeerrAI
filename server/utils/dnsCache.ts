import logger from '@server/logger';
import { DnsCacheManager } from 'dns-caching';
import dns from 'node:dns';
import net from 'node:net';

export let dnsCache: DnsCacheManager | undefined;

// Node's own lookups, put back when the cache is turned off: the cache
// replaces them while it runs.
const nativeLookup = dns.lookup;
const nativePromisesLookup = dns.promises.lookup;

let applied: { forceMinTtl?: number; forceMaxTtl?: number } | undefined;

const stopDnsCache = () => {
  if (!dnsCache) {
    return;
  }
  dns.lookup = nativeLookup;
  dns.promises.lookup = nativePromisesLookup;
  dnsCache = undefined;
  applied = undefined;
  logger.info('DNS Cache turned off', { label: 'DNS Cache' });
};

/**
 * An address needs no lookup: it goes to Node's own, never into the cache,
 * which lists only names.
 */
const skipAddresses = () => {
  type Lookup = (...args: unknown[]) => unknown;
  const pick = (cached: Lookup, native: Lookup) =>
    function (this: unknown, hostname: unknown, ...rest: unknown[]) {
      return (
        typeof hostname === 'string' && net.isIP(hostname) ? native : cached
      ).apply(this, [hostname, ...rest]);
    };
  dns.lookup = Object.assign(
    pick(dns.lookup as Lookup, nativeLookup as Lookup),
    { __promisify__: nativeLookup.__promisify__ }
  ) as unknown as typeof dns.lookup;
  dns.promises.lookup = pick(
    dns.promises.lookup as Lookup,
    nativePromisesLookup as Lookup
  ) as typeof dns.promises.lookup;
};

/**
 * Settings → Network → DNS Cache, from the next lookup on: started, stopped,
 * or started again with new TTLs (which empties it).
 */
export function applyDnsCache({
  enabled,
  forceMinTtl,
  forceMaxTtl,
}: {
  enabled: boolean;
  forceMinTtl?: number;
  forceMaxTtl?: number;
}) {
  if (!enabled) {
    stopDnsCache();
    return;
  }
  if (
    dnsCache &&
    applied?.forceMinTtl === forceMinTtl &&
    applied?.forceMaxTtl === forceMaxTtl
  ) {
    return;
  }
  stopDnsCache();

  logger.info('Initializing DNS Cache', { label: 'DNS Cache' });

  dnsCache = new DnsCacheManager({
    logger,
    forceMinTtl: typeof forceMinTtl === 'number' ? forceMinTtl * 1000 : 0,
    forceMaxTtl: typeof forceMaxTtl === 'number' ? forceMaxTtl * 1000 : -1,
  });
  dnsCache.initialize();
  skipAddresses();
  applied = { forceMinTtl, forceMaxTtl };
}
