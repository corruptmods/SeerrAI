/**
 * Whether this browser needs Intl.Locale filled in. Only a missing Intl.Locale
 * counts: Seerr uses none of its newer extras (week, hour cycle and time zone
 * info, variants), and the polyfill's own check asks for those, so every
 * current browser fetched and ran its 230 KB on each start.
 */
export const needsLocalePolyfill = (intl: unknown = globalThis.Intl): boolean =>
  typeof intl !== 'object' ||
  intl === null ||
  typeof (intl as { Locale?: unknown }).Locale !== 'function';

export const polyfillIntl = async () => {
  if (needsLocalePolyfill()) {
    await import('@formatjs/intl-locale/polyfill.js');
  }
};
