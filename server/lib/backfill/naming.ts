/*
 * Reads episode numbers from file names and builds the name Sonarr judges.
 *
 * Pack files often lack what Sonarr needs: "[Tengu] Kitsuraga - S05E17
 * (202).mkv" has its quality only on the pack, and the pack's own season
 * split makes Sonarr read S05E17 as TVDB episode 196, not 202. So each file
 * is renamed with the release group, Sonarr's series title, the episode
 * number right for the series type, and the pack's quality tags:
 * "[Tengu] Kitsuraga - 202 [BD 1080p][HEVC x265 10bit][Multi-Audio]", which
 * Sonarr maps correctly and scores like the real release.
 */

export const VIDEO_RX = /\.(mkv|mp4|avi|m4v|ts|wmv|mov|webm)$/i;

/** Pack files that are never episodes. */
const EXTRA_RX =
  /(^|[\s._/\-[(])(sample|trailer|ncop\d*|nced\d*|creditless|preview|menu|bonus|extras?|featurettes?|behind[\s._-]the[\s._-]scenes)([\s._/\-\])]|$)/i;

export const QUALITY_TOKEN =
  /\b(480p|576p|720p|1080p|2160p|4k|uhd|bd|bdrip|bluray|blu-ray|bdmv|remux|web|web-?dl|web-?rip|webrip|hdtv|dvd|dvdrip|x264|x265|h\.?264|h\.?265|hevc|avc|av1|10-?bit|8-?bit|hi10p?|aac|ac3|eac3|e-ac-3|dd5\.1|ddp|flac|opus|dts|truehd|dual[\s.-]?audio|multi[\s.-]?audio|multi[\s.-]?subs?|dual|dubbed|subbed|eng|jpn|japanese|english|hdr|dv|cr|nf|amzn|dsnp|hmax|atvp|funi|vrv|hidive|b-global)\b/i;

const PACK_ONLY =
  /\b(complete|batch|season|seasons|series|collection|vol(ume)?|s\d{1,2}\s*-\s*s?\d{1,2}|\d{1,4}\s*[-~]\s*\d{1,4})\b/i;

export const isVideo = (path: string): boolean => VIDEO_RX.test(path);

/** `text` without each name in it, whole words only, however separated. */
export const withoutNames = (text: string, names: string[]): string =>
  names.reduce((left, name) => {
    const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    return words.length
      ? left.replace(
          new RegExp(
            `(?<![\\p{L}\\p{N}])${words.join('[^\\p{L}\\p{N}]+')}(?![\\p{L}\\p{N}])`,
            'giu'
          ),
          ' '
        )
      : left;
  }, text);

/**
 * Whether a pack's file is an extra, not counting words of the title's own
 * names ("The Menu") or, in the file's name, of its episodes' titles.
 */
export const isExtra = (
  path: string,
  names: string[] = [],
  episodeTitles: string[] = []
): boolean => {
  if (!EXTRA_RX.test(path)) return false;
  const file = path.split('/').pop() ?? path;
  const folders = path.slice(0, path.length - file.length);
  return EXTRA_RX.test(
    withoutNames(folders, names) +
      withoutNames(file, [...names, ...episodeTitles])
  );
};

export const baseName = (path: string): string =>
  (path.split('/').pop() ?? path).replace(VIDEO_RX, '');

/** Longest end of a name searched for a scene group and its tags. */
const GROUP_TAIL = 256;

/** A group in brackets at the front, or after a final dash (scene style). */
export const releaseGroup = (title: string): string | undefined => {
  const front = title.match(/^\s*\[([^\]]+)\]/);
  if (front) return front[1].trim();
  // Only the end can hold it; matching there keeps long names cheap.
  const back = title
    .slice(-GROUP_TAIL)
    .match(/-([A-Za-z0-9][A-Za-z0-9.]*?)(\s*\[[^\]]*\])?\s*$/);
  return back && !/^\d+$/.test(back[1]) ? back[1] : undefined;
};

/**
 * Each "[...]" or "(...)": from an opening bracket to the next closing one,
 * with something between. One pass, however many brackets.
 */
const bracketedParts = (title: string): string[] => {
  const parts: string[] = [];
  let start = -1;
  for (let i = 0; i < title.length; i++) {
    const c = title[i];
    if (start < 0) {
      if (c === '[' || c === '(') start = i;
    } else if (c === ']' || c === ')') {
      if (i > start + 1) parts.push(title.slice(start, i + 1));
      start = -1;
    }
  }
  return parts;
};

/**
 * The release-describing part of a name: bracketed quality, source, codec,
 * audio or language tags, or in a dotted scene name, everything from the
 * first such token.
 */
export const releaseTags = (title: string): string => {
  const bracketed = bracketedParts(title)
    .slice(/^\s*\[/.test(title) ? 1 : 0)
    .filter((tag) => QUALITY_TOKEN.test(tag) && !PACK_ONLY.test(tag));
  if (bracketed.length) {
    return bracketed.join('');
  }
  const words = title.replace(/^\s*\[[^\]]*\]\s*/, '').split(/[\s.]+/);
  const first = words.findIndex((word) => QUALITY_TOKEN.test(word));
  if (first < 0) {
    return '';
  }
  return words
    .slice(first)
    .join(' ')
    .replace(/-[A-Za-z0-9.]+$/, '')
    .trim();
};

export interface FileNumbers {
  absolute?: number;
  season?: number;
  episode?: number;
  /** Last episode of a multi-episode file (S01E01E02). */
  through?: number;
  version?: number;
}

/**
 * Episode numbers read directly from a name. A bracketed number after SxxEyy
 * is absolute (Tengu and others with their own season split); " - 131v3" is
 * absolute with a version.
 */
export const readNumbers = (name: string): FileNumbers => {
  const found: FileNumbers = {};
  // S01E01, S01E01E02, S01E01-E02, S01E01-02 (not S01E01-1080p).
  const sxe = name.match(
    /\bS(\d{1,2})E(\d{1,3})(?:-?E(\d{1,3})|-(\d{1,3})(?![\dp]))?\b/i
  );
  if (sxe) {
    found.season = Number(sxe[1]);
    found.episode = Number(sxe[2]);
    const last = Number(sxe[3] ?? sxe[4]);
    if (last > found.episode && last - found.episode < 10) {
      found.through = last;
    }
    const bracketed = name
      .slice((sxe.index ?? 0) + sxe[0].length)
      .match(/^\s*[[(](\d{1,4})[\])]/);
    if (bracketed) {
      found.absolute = Number(bracketed[1]);
    }
  }
  if (found.absolute === undefined && !sxe) {
    const dashed = name.match(/\s-\s(\d{1,4})(?:v(\d))?(?=$|[\s[(._])/);
    if (dashed) {
      found.absolute = Number(dashed[1]);
      if (dashed[2]) found.version = Number(dashed[2]);
    }
  }
  if (found.version === undefined) {
    const version = name.match(/\d(?:v|\.v)([2-9])(?=$|[\s[(._])/i);
    if (version) found.version = Number(version[1]);
  }
  return found;
};

/** The series title as Sonarr matches it: "Ninefold Sky 2021". */
export const titleForParse = (seriesTitle: string): string =>
  seriesTitle.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();

const pad = (n: number, width: number) => String(n).padStart(width, '0');

export const canonicalName = (options: {
  fileName: string;
  packTitle: string;
  seriesTitle: string;
  number: {
    absolute?: number;
    season?: number;
    episode?: number;
    through?: number;
  };
  version?: number;
}): string => {
  const { fileName, packTitle, seriesTitle, number, version } = options;
  const group = releaseGroup(fileName) ?? releaseGroup(packTitle);
  const ownTags = releaseTags(fileName);
  const tags = /\b(480p|576p|720p|1080p|2160p)\b/i.test(ownTags)
    ? ownTags
    : [releaseTags(packTitle), ownTags].filter(Boolean).join(' ');
  const episode =
    number.absolute !== undefined
      ? `${pad(number.absolute, 2)}${
          number.through ? `-${pad(number.through, 2)}` : ''
        }`
      : `S${pad(number.season ?? 1, 2)}E${pad(number.episode ?? 0, 2)}${
          number.through ? `-E${pad(number.through, 2)}` : ''
        }`;
  const v = version && version > 1 ? `v${version}` : '';
  const title = titleForParse(seriesTitle);
  const scene = group && !/^\s*\[/.test(fileName) && !/^\s*\[/.test(packTitle);
  if (scene) {
    return `${title} ${episode}${v} ${tags}-${group}`.replace(/\s+/g, ' ');
  }
  return `${group ? `[${group}] ` : ''}${title} - ${episode}${v} ${tags}`
    .replace(/\s+/g, ' ')
    .trim();
};
