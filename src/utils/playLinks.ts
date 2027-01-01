import type { MediaServerKind } from '@server/constants/server';
import type { PlayLink } from '@server/entity/Media';
import { accountServers, SERVER_NAMES } from './mediaServerAccounts';

/*
 * Play links. The server sends one per connected media server with the
 * title, primary first. Full lists put the viewer's servers first; badges,
 * request cards and issues show one: the viewer's server, else the first.
 */

export type { PlayLink };

/** Where to play one version of a title. */
export interface PlayTarget {
  server: MediaServerKind;
  /** Server kind: Plex, Jellyfin, Emby, Silo. */
  name: string;
  url: string;
}

interface Viewer {
  userType: number;
  linkedServers?: MediaServerKind[];
}

/** The play-related fields of a title's media info. */
export interface MediaPlayInfo {
  playLinks?: PlayLink[];
  mediaUrl?: string;
  mediaUrl4k?: string;
  iOSPlexUrl?: string;
  iOSPlexUrl4k?: string;
}

/**
 * A title's play links. Older cached responses only have the primary
 * server's, as mediaUrl.
 */
export const playLinksOf = (
  media: MediaPlayInfo | undefined,
  mediaServers: { kind: MediaServerKind; primary: boolean }[]
): PlayLink[] => {
  if (!media) {
    return [];
  }
  if (media.playLinks) {
    return media.playLinks;
  }
  const primary = (
    mediaServers.find((server) => server.primary) ?? mediaServers[0]
  )?.kind;
  if (!primary || (!media.mediaUrl && !media.mediaUrl4k)) {
    return [];
  }
  return [
    {
      server: primary,
      name: SERVER_NAMES[primary],
      url: media.mediaUrl,
      url4k: media.mediaUrl4k,
      iosUrl: media.iOSPlexUrl,
      iosUrl4k: media.iOSPlexUrl4k,
    },
  ];
};

export type PhoneKind = 'apple' | 'android';

/**
 * A Plex app link the way Android's browsers open apps: it falls back to the
 * web page where the app isn't installed. Music has no such link that the
 * Android app is known to open, so it stays on the web.
 */
const androidLink = (app?: string, web?: string): string | undefined =>
  app?.startsWith('plex://libraries/')
    ? [
        `intent://${app.slice('plex://'.length)}#Intent`,
        'scheme=plex',
        'package=com.plexapp.android',
        ...(web ? [`S.browser_fallback_url=${encodeURIComponent(web)}`] : []),
        'end',
      ].join(';')
    : web;

/** On a phone or tablet, Plex links open the Plex app instead of the web. */
export const withAppLinks = (link: PlayLink, phone: PhoneKind): PlayLink => {
  if (link.server !== 'plex') {
    return link;
  }
  const forPhone = (app?: string, web?: string) =>
    phone === 'android' ? androidLink(app, web) : (app ?? web);
  return {
    ...link,
    url: forPhone(link.iosUrl, link.url),
    url4k: forPhone(link.iosUrl4k, link.url4k),
  };
};

/** The phone or tablet this is, including iPads reporting as Mac. */
export const phoneKind = ({
  userAgent,
  maxTouchPoints,
}: {
  userAgent: string;
  maxTouchPoints: number;
}): PhoneKind | undefined =>
  /iPad|iPhone|iPod/.test(userAgent) ||
  (userAgent.includes('Mac') && maxTouchPoints > 1)
    ? 'apple'
    : /Android/.test(userAgent)
      ? 'android'
      : undefined;

/** Links on the viewer's servers first, otherwise in server order (primary first). */
export const orderPlayLinks = (
  links: PlayLink[],
  viewer: Viewer | undefined
): PlayLink[] => {
  const own = viewer ? accountServers(viewer) : [];
  return [
    ...links.filter((link) => own.includes(link.server)),
    ...links.filter((link) => !own.includes(link.server)),
  ];
};

/**
 * The single link for a title (or its 4K version): the viewer's server
 * (primary first), else the first server with it.
 */
export const pickPlayLink = (
  links: PlayLink[],
  viewer: Viewer | undefined,
  is4k = false
): PlayTarget | undefined => {
  for (const link of orderPlayLinks(links, viewer)) {
    const url = is4k ? link.url4k : link.url;
    if (url) {
      return { server: link.server, name: link.name, url };
    }
  }
  return undefined;
};

/** The viewer's server: the first (primary first) they have an account on, else the primary. */
export const viewerServer = (
  viewer: Viewer | undefined,
  mediaServers: { kind: MediaServerKind }[]
): MediaServerKind | undefined => {
  const own = viewer ? accountServers(viewer) : [];
  return (
    mediaServers.find((server) => own.includes(server.kind)) ?? mediaServers[0]
  )?.kind;
};
