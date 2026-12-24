/*
 * How much of a series a report or a reply is about: one episode, some, a
 * season, several seasons, or all of it; and whether a reply on an issue
 * asks for something to be done. Rules only, from their words.
 */

/** "2", "2 and 4", "1-3": season numbers written after one another. */
const JOINED = '(?:\\s?(?:,|&|and|to|through|thru|[-–])\\s?(?:and\\s)?';
const SEASON_LISTS = [
  new RegExp(
    `\\bseasons?\\s(\\d{1,2}${JOINED}(?:seasons?\\s|s)?\\d{1,2})+)\\b(?!\\s?(?:episodes?|eps?)\\b)`,
    'i'
  ),
  new RegExp(`\\b(s\\d{1,2}${JOINED}s\\d{1,2})+)\\b`, 'i'),
];

/** Every season named when more than one is, in order; otherwise none. */
export const seasonsIn = (text: string): number[] => {
  const words = text.replace(/\s+/g, ' ');
  const list = SEASON_LISTS.map((re) => words.match(re)?.[1]).find(Boolean);
  if (!list) return [];
  const found = new Set<number>();
  let last: number | undefined;
  let range = false;
  for (const [part] of list.matchAll(/\d+|to|through|thru|[-–]/gi)) {
    if (!/\d/.test(part)) {
      range = true;
      continue;
    }
    const n = Number(part);
    for (let i = range && last !== undefined ? last : n; i <= n; i++) {
      found.add(i);
    }
    found.add(n);
    last = n;
    range = false;
  }
  return found.size > 1 ? [...found].sort((a, b) => a - b) : [];
};

/**
 * Only part of it, without saying which in a way that can be acted on:
 * "one episode", "a few episodes", "episodes 3 and 4", "the last episode".
 */
const SOME =
  /\b(an?|one|two|three|four|five|this|that|these|those|some|few|couple|several|certain|random|many|most|half|first|second|third|fourth|fifth|last|latest|newest|final)\s(of\s)?(the\s|them\b)?((episodes?|eps?)\b)?/gi;
const ONE_NAMED =
  /\b(episodes?|eps?)\.?\s?#?\d|\b(?:s\d{1,2}\s?)?e\d{1,3}\b|\b(pilot|finale|premiere)\b/i;

export const namesOnlySome = (text: string): boolean => {
  const words = text.replace(/\s+/g, ' ');
  return (
    ONE_NAMED.test(words) ||
    [...words.matchAll(SOME)].some((m) => !!m[5] || /them/i.test(m[3] ?? ''))
  );
};

/** All of it, in a reply: "all of them", "every one", "the whole thing". */
export const saysAll = (text: string): boolean =>
  /\b(all|every|everything|entire|whole|complete)\b/i.test(
    text.replace(
      /\b(at|after|above) all\b|\ball (good|set|right|fixed|done)\b/gi,
      ''
    )
  );

const DO =
  '(?:replace|re-?download|re-?grab|swap|fix|re-?do|retry|(?:re-?)?transcribe|(?:try|search|look|download)\\b[^.]{0,30}\\bagain)';
/** The verb where a request has it: first, or after "please", "can you"… */
const ASKING = new RegExp(
  `(?:^|\\b(?:please|pls|plz|just|can you|could you|would you|will you|then|and|yes|yeah|yep|ok|okay|sure|so|to|should|let['’]?s|go ahead)[,.!]?\\s)${DO}\\b`,
  'i'
);
const NEEDS =
  /\b(?:needs?|should|must|have|has|want|wants) (?:all |them |it )?(?:to )?(?:all )?(?:be )?(?:replac(?:ed|ing)|re-?download(?:ed|ing)|fix(?:ed|ing)|re-?done)\b/i;
/** Talk about it rather than a request for it. */
const TALK =
  /\b(?:don['’]?t|do not|didn['’]?t|did not|did you|doesn['’]?t|never|already|no need|not|instead of|without|unless|if|why|how|when|who|i['’]?ll|i will|i['’]?m|i am|i can|i could|i should|i need|i have|i['’]?ve|i had|we['’]?ll|we will|trying|me to|used to|stop|cancel|later|tomorrow|tonight)\b/i;
/** Which of a file fix it asks for: another release, or just "again". */
const REPLACING =
  /\b(?:replac\w*|re-?download\w*|re-?grab\w*|swap\w*|download\w* (?:it |them |that |those |all )*again)\b/i;

/** The sentences of a reply that ask for something to be done. */
const requestsIn = (text: string): string[] =>
  text
    .replace(/[ \t]+/g, ' ')
    .split(/[.!?;\n]+/)
    .map((part) => part.trim())
    .filter(
      (part) =>
        part && !TALK.test(part) && (ASKING.test(part) || NEEDS.test(part))
    );

/**
 * Whether a reply asks for something to be done, and whether for another
 * release in so many words.
 */
export const requestIn = (text: string): { replace: boolean } | undefined => {
  const asked = requestsIn(text);
  return asked.length
    ? { replace: asked.some((part) => REPLACING.test(part)) }
    : undefined;
};

/** It is all right now, or never mind: nothing to do. */
const SETTLED =
  /\b(?:fine|works|working|good|great|ok now|okay now|fixed|resolved|sorted|thanks|thank you|nvm|never ?mind)\b/i;
const LONGEST_ANSWER = 80;

/**
 * Whether a reply can be the answer to "Which episode is broken?": short,
 * and not saying that it is all right now. `all` when it would answer "all
 * of them", which needs plainer words than naming an episode.
 */
export const canAnswer = (text: string, all: boolean): boolean => {
  const words = text
    .trim()
    .replace(/\b(?:not|isn['’]?t|aren['’]?t) (?:working|good|fine)\b/gi, '');
  return (
    words.length <= LONGEST_ANSWER &&
    !SETTLED.test(words) &&
    !(all && TALK.test(words))
  );
};

/** Every season, not one: "all the seasons", "the whole series". */
export const EVERY_SEASON =
  /\b(whole|entire|complete|full)\s+(series|show)\b|\b(all|every)\s+(of\s+)?(the\s+|its\s+|their\s+)?(\d{1,2}\s+)?(seasons|series|show)\b|\bevery\s+season\b/i;

/** A plain yes: "yes", "go ahead", "approved", "do it". */
export const saysYes = (text: string): boolean =>
  /^\s*(?:yes|yep|yeah|yup|sure|ok|okay|please do|please|go|go ahead|go for it|do it|approved?|confirmed?|sounds good|👍)(?=$|[\s.,!])/i.test(
    text
  ) && !TALK.test(text);

/**
 * Season numbers for a sentence: "season 2", "seasons 1, 2 and 3", "every
 * season".
 */
export const seasonNames = (seasons: number[] | 'all'): string =>
  seasons === 'all'
    ? 'every season'
    : seasons.length === 1
      ? `season ${seasons[0]}`
      : `seasons ${seasons.slice(0, -1).join(', ')} and ${seasons[seasons.length - 1]}`;
