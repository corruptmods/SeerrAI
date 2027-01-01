/*
 * Names a song inside its file (FLAC or MP3), as media servers go by what a
 * file says of itself over what it is called. What the file said before about
 * its title, artist, album, place on it and MusicBrainz ids is replaced; its
 * cover, year and genre are kept. Also how a file is known to be what its name
 * claims: one that doesn't read as its format is refused.
 */

export interface SongTags {
  title: string;
  artist: string;
  albumArtist: string;
  album: string;
  trackNumber?: number | null;
}

/** The file isn't the audio its name says. */
export class NotAudio extends Error {}

// ---- ID3 ---------------------------------------------------------------------

const syncsafe = (data: Buffer, at: number): number =>
  ((data[at] & 0x7f) << 21) |
  ((data[at + 1] & 0x7f) << 14) |
  ((data[at + 2] & 0x7f) << 7) |
  (data[at + 3] & 0x7f);

const toSyncsafe = (value: number): Buffer =>
  Buffer.from([
    (value >> 21) & 0x7f,
    (value >> 14) & 0x7f,
    (value >> 7) & 0x7f,
    value & 0x7f,
  ]);

/** An ID3v2 tag's whole length at the start of a file; 0 with none. */
const id3Length = (data: Buffer): number => {
  if (data.length < 10 || data.toString('latin1', 0, 3) !== 'ID3') return 0;
  const footer = data[3] === 4 && (data[5] & 0x10) !== 0 ? 10 : 0;
  return Math.min(data.length, 10 + syncsafe(data, 6) + footer);
};

/** Frames worth keeping: cover, year, genre. */
const KEPT_FRAMES = new Set(['APIC', 'TDRC', 'TYER', 'TCON']);

/** The tag's version and the frames kept, as they are. */
const keptFrames = (
  data: Buffer,
  end: number
): { version: 3 | 4; frames: Buffer[] } => {
  const version = data[3];
  // Unsynchronised, extended or older tags aren't worth the trouble.
  if (!end || (version !== 3 && version !== 4) || data[5] & 0xe0) {
    return { version: 4, frames: [] };
  }
  const frames: Buffer[] = [];
  let at = 10;
  while (at + 10 <= end && data[at] !== 0) {
    const size =
      version === 4 ? syncsafe(data, at + 4) : data.readUInt32BE(at + 4);
    const next = at + 10 + size;
    if (!size || next > end) break;
    if (KEPT_FRAMES.has(data.toString('latin1', at, at + 4))) {
      frames.push(data.subarray(at, next));
    }
    at = next;
  }
  return { version, frames };
};

const textFrame = (version: 3 | 4, id: string, text: string): Buffer => {
  const body =
    version === 4
      ? Buffer.concat([Buffer.from([3]), Buffer.from(text, 'utf8')])
      : Buffer.concat([
          Buffer.from([1, 0xff, 0xfe]),
          Buffer.from(text, 'utf16le'),
        ]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  return Buffer.concat([
    Buffer.from(id, 'latin1'),
    version === 4 ? toSyncsafe(body.length) : size,
    Buffer.from([0, 0]),
    body,
  ]);
};

/** How far into an MP3's audio its first frame may be. */
const MP3_START_WITHIN = 64 * 1024;

/** Whether an MPEG audio frame starts here. */
const isMpegFrame = (data: Buffer, at: number): boolean =>
  data[at] === 0xff &&
  (data[at + 1] & 0xe0) === 0xe0 &&
  // No reserved version, layer, bitrate or sample rate.
  (data[at + 1] & 0x18) !== 0x08 &&
  (data[at + 1] & 0x06) !== 0 &&
  (data[at + 2] & 0xf0) !== 0xf0 &&
  (data[at + 2] & 0x0c) !== 0x0c;

const tagMp3 = (data: Buffer, tags: SongTags): Buffer => {
  const head = id3Length(data);
  let end = data.length;
  // The old tag at the end, with its cut-off names.
  if (
    end - head > 128 &&
    data.toString('latin1', end - 128, end - 125) === 'TAG'
  ) {
    end -= 128;
  }
  const audio = data.subarray(head, end);
  let found = false;
  for (let at = 0; at < Math.min(audio.length - 3, MP3_START_WITHIN); at++) {
    if (isMpegFrame(audio, at)) {
      found = true;
      break;
    }
  }
  if (!found) throw new NotAudio('The file isn’t an MP3.');

  const { version, frames } = keptFrames(data, head);
  const body = Buffer.concat([
    textFrame(version, 'TIT2', tags.title),
    textFrame(version, 'TPE1', tags.artist),
    textFrame(version, 'TPE2', tags.albumArtist),
    textFrame(version, 'TALB', tags.album),
    ...(tags.trackNumber
      ? [textFrame(version, 'TRCK', String(tags.trackNumber))]
      : []),
    ...frames,
  ]);
  return Buffer.concat([
    Buffer.from('ID3', 'latin1'),
    Buffer.from([version, 0, 0]),
    toSyncsafe(body.length),
    body,
    audio,
  ]);
};

// ---- FLAC --------------------------------------------------------------------

const STREAMINFO = 0;
const PADDING = 1;
const VORBIS_COMMENT = 4;

interface FlacBlock {
  type: number;
  data: Buffer;
}

const readFlac = (file: Buffer): { blocks: FlacBlock[]; audio: Buffer } => {
  let at = id3Length(file);
  if (file.toString('latin1', at, at + 4) !== 'fLaC') {
    throw new NotAudio('The file isn’t a FLAC.');
  }
  at += 4;
  const blocks: FlacBlock[] = [];
  for (let last = false; !last;) {
    if (at + 4 > file.length) throw new NotAudio('The FLAC is cut short.');
    last = (file[at] & 0x80) !== 0;
    const type = file[at] & 0x7f;
    const end = at + 4 + file.readUIntBE(at + 1, 3);
    if (end > file.length) throw new NotAudio('The FLAC is cut short.');
    blocks.push({ type, data: file.subarray(at + 4, end) });
    at = end;
  }
  const audio = file.subarray(at);
  if (
    blocks[0]?.type !== STREAMINFO ||
    blocks[0].data.length < 34 ||
    audio[0] !== 0xff ||
    (audio[1] & 0xfc) !== 0xf8
  ) {
    throw new NotAudio('The file isn’t a FLAC.');
  }
  return { blocks, audio };
};

/** A FLAC's length in milliseconds, or null when it doesn't say. */
export const flacLength = (file: Buffer): number | null => {
  const info = readFlac(file).blocks[0].data;
  const rate = info.readUIntBE(10, 3) >> 4;
  const samples = (info[13] & 0x0f) * 2 ** 32 + info.readUInt32BE(14);
  return rate && samples ? Math.round((samples / rate) * 1000) : null;
};

/** What a comment says that is replaced, or wouldn't be true any more. */
const REPLACED =
  /^(?:title|artists?|album|album ?artists?|track(?:number|total)?|totaltracks|disc(?:number|total)?|totaldiscs|musicbrainz_[^=]*|acoustid_[^=]*|(?:title|artist|album|albumartist)sort)$/i;

const readComments = (data: Buffer): { vendor: Buffer; lines: string[] } => {
  try {
    const length = data.readUInt32LE(0);
    const vendor = data.subarray(4, 4 + length);
    let at = 4 + length;
    const lines: string[] = [];
    const count = data.readUInt32LE(at);
    at += 4;
    for (let i = 0; i < count; i++) {
      const size = data.readUInt32LE(at);
      if (at + 4 + size > data.length) break;
      lines.push(data.toString('utf8', at + 4, at + 4 + size));
      at += 4 + size;
    }
    return { vendor, lines };
  } catch {
    return { vendor: Buffer.alloc(0), lines: [] };
  }
};

const withLength = (data: Buffer): Buffer => {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(data.length);
  return Buffer.concat([size, data]);
};

const tagFlac = (file: Buffer, tags: SongTags): Buffer => {
  const { blocks, audio } = readFlac(file);
  const old = blocks.find((block) => block.type === VORBIS_COMMENT);
  const { vendor, lines } = old
    ? readComments(old.data)
    : { vendor: Buffer.alloc(0), lines: [] };
  const comments = [
    `TITLE=${tags.title}`,
    `ARTIST=${tags.artist}`,
    `ALBUMARTIST=${tags.albumArtist}`,
    `ALBUM=${tags.album}`,
    ...(tags.trackNumber ? [`TRACKNUMBER=${tags.trackNumber}`] : []),
    ...lines.filter((line) => !REPLACED.test(line.split('=', 1)[0].trim())),
  ];
  const count = Buffer.alloc(4);
  count.writeUInt32LE(comments.length);
  const written: FlacBlock[] = [
    blocks[0],
    {
      type: VORBIS_COMMENT,
      data: Buffer.concat([
        withLength(vendor),
        count,
        ...comments.map((line) => withLength(Buffer.from(line, 'utf8'))),
      ]),
    },
    ...blocks
      .slice(1)
      .filter(({ type }) => type !== VORBIS_COMMENT && type !== PADDING),
  ];
  return Buffer.concat([
    Buffer.from('fLaC', 'latin1'),
    ...written.flatMap(({ type, data }, i) => {
      const header = Buffer.alloc(4);
      header[0] = type | (i === written.length - 1 ? 0x80 : 0);
      header.writeUIntBE(data.length, 1, 3);
      return [header, data];
    }),
    audio,
  ]);
};

/** Formats that can be named. */
export const TAGGABLE = /\.(flac|mp3)$/i;

/** The song's file with its names in it. Throws NotAudio. */
export const withTags = (file: Buffer, name: string, tags: SongTags): Buffer =>
  /\.flac$/i.test(name) ? tagFlac(file, tags) : tagMp3(file, tags);
