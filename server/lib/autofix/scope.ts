/*
 * How much of a series a report or a reply is about: one episode, some, a
 * season, several seasons, or all of it; and whether a reply on an issue
 * asks for something to be done. Rules only, from their words.
 */

/** A season's number: not "5.1" sound, "10 minutes" in, or "3 episodes". */
const N =
  '\\d{1,2}(?!\\d|\\.\\d|\\s?(?:min|sec|hour|hr|fps|%|(?:episodes?|eps?)\\b))';
/** "2", "2 and 4", "1-3": season numbers written after one another. */
const JOINED = '(?:\\s?(?:,|&|and|to|through|thru|[-–])\\s?(?:and\\s)?';
const SEASON_LISTS = [
  new RegExp(`\\bseasons?\\s(${N}${JOINED}(?:seasons?\\s|s)?${N})+)`, 'i'),
  new RegExp(`\\b(s${N}${JOINED}s${N})+)`, 'i'),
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

/**
 * "All except season 2", "everything but the first season": what is named is
 * what to leave, so neither all of it nor what is named is right.
 */
const LEAVES_OUT =
  /\b(?:(?:except|excluding|excepting|apart from|aside from|other than|besides|all but|everything but|but not|just not|minus)\b.{0,30}?\b(?:seasons?|s?\d{1,2}|episodes?|eps?|specials|first|second|last|pilot|finale|ones?)|(?:not|leave|keep|skip) (?:for |in |on )?(?:the )?(?:seasons?|s\d|episodes?|specials|first|last|pilot|finale))\b/i;

export const leavesOut = (text: string): boolean =>
  LEAVES_OUT.test(text.replace(/\s+/g, ' '));

const FINE =
  /\b(?:fine|good|great|ok|okay|works?|working|perfect|no (?:problems?|issues?))\b/i;
const NOT_FINE =
  /\b(?:not|no longer|never|(?:is|are|does|do|did|was|wo|ca)n['’]?t) (?:\w+ )?(?:fine|good|great|ok|okay|works?|working|perfect)\b/gi;
/** What the clause is about is part of a series. */
const A_PART =
  /\b(?:seasons?|s\d{1,2}|episodes?|eps?|first|second|last|rest|others?|ones?|some|specials)\b/i;

/**
 * The words of a report that complain, without a clause saying that some of
 * it is fine ("seasons 1 and 2 are fine but season 3 has no sound").
 * `mixed` when there was one: what it covers is then a guess.
 */
export const complaintIn = (
  text: string
): { words: string; mixed: boolean } => {
  const clauses = text
    .replace(/[ \t]+/g, ' ')
    .split(
      /[!?;\n]+|\.(?=\s|$)|,(?= [a-z])|\b(?:but|while|whereas|though|although)\b/i
    )
    .filter((part) => part.trim());
  const left = clauses.filter(
    (part) => !(FINE.test(part.replace(NOT_FINE, '')) && A_PART.test(part))
  );
  return left.length && left.length < clauses.length
    ? { words: left.join(', '), mixed: true }
    : { words: text, mixed: left.length < clauses.length };
};

/** The specials, season 0. */
const SPECIALS = /\b(?:specials|special episodes?|season (?:0|zero)|s0?0)\b/i;

/** The specials are what it is about, not every season with them. */
export const namesSpecials = (text: string): boolean =>
  SPECIALS.test(text) && !EVERY_SEASON.test(text);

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
/** Another release, in so many words. */
const REPLACING = /\b(?:replac|re-?download|re-?grab|swap)/i;

/**
 * Whether a reply asks for something to be done, and whether for another
 * release in so many words. Loose: enough to look for subtitles again, never
 * enough to replace files (see `plainRequest`).
 */
export const requestIn = (text: string): { replace: boolean } | undefined => {
  const asked = text
    .replace(/[ \t]+/g, ' ')
    .split(/[.!?;\n]+/)
    .map((part) => part.trim())
    .filter(
      (part) =>
        part && !TALK.test(part) && (ASKING.test(part) || NEEDS.test(part))
    );
  return asked.length
    ? { replace: asked.some((part) => REPLACING.test(part)) }
    : undefined;
};

const set = (words: string) => new Set(words.split(' '));
/** Words that may come before the verb. */
const LEAD = set(
  "yes yep yeah yup ok okay sure please pls plz just then and so now hey hi hello can could would will you let's lets go ahead admin"
);
const VERBS = set(
  'replace redownload re-download regrab re-grab swap redo re-do fix retry try'
);
const DONE = set(
  'replaced replacing redownloaded re-downloaded redownloading regrabbed re-grabbed fixed fixing redone re-done'
);
const WANTED = set("need needs must want wants like i'd");
/** What is to be replaced, and small words around it. */
const WHAT = set(
  'it its them that this these those they all both every each everything one ones of the a an and to through thru be is are i in on season seasons episode episodes ep eps specials series show whole entire full complete lot rest movie film file files version versions copy copies release releases audio video sound picture bad broken with another other different new better again please pls plz now thanks thank you for me us first second third last latest pilot finale only too also asap one two three four five six seven eight nine ten'
);
const NUMBERED =
  /^(?:s?\d{1,3}(?:e\d{1,3})?|e\d{1,3}|\d{1,2}x\d{1,3})(?:[-–](?:s?\d{1,3}(?:e\d{1,3})?|e\d{1,3}))?$|^\d{1,2}(?:st|nd|rd|th)$/;

const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/’/g, "'")
    .split(/[\s,&+/:()"“”]+/)
    .map((word) => word.replace(/^[-–'.]+|[-–'.]+$/g, ''))
    .filter(Boolean);
const isWhat = (word: string) => WHAT.has(word) || NUMBERED.test(word);

/** Only what is meant, nothing else: "all of them", "seasons 1 and 3". */
export const onlyNames = (text: string): boolean =>
  !text.includes('?') &&
  wordsOf(text).every((word) => isWhat(word) || LEAD.has(word));

/**
 * A request that can only mean files are to be fixed or replaced: a sentence
 * of a verb and what it applies to, with nothing else in it ("please replace
 * them all", "season 2 needs to be replaced"). An issue is also where people
 * talk to each other, so "can you try it again on your side?" and "replace
 * the cable" are left alone. `replace` when it says so in so many words.
 */
export const plainRequest = (
  text: string
): { replace: boolean } | undefined => {
  for (const [sentence] of text.matchAll(
    /[^!?;.\n]+(?:\.(?!\s|$)[^!?;.\n]*)*\??/g
  )) {
    const words = wordsOf(sentence.replace('?', ''));
    if (!words.length) continue;
    // "Replace it?" asks whether to; "can you replace it?" asks for it.
    const question = sentence.endsWith('?');
    const verb = words.findIndex((word) => VERBS.has(word));
    const rest = words.slice(verb + 1);
    const asks =
      verb >= 0 &&
      words.slice(0, verb).every((word) => LEAD.has(word)) &&
      rest.every(isWhat) &&
      (!question || words.slice(0, verb).includes('you')) &&
      // "Try" alone says nothing; "can you try it again?" asks a person.
      (words[verb] !== 'try' ||
        (rest.includes('again') && !words.slice(0, verb).includes('you')));
    const done = words.findIndex((word) => DONE.has(word));
    const wants =
      done > 0 &&
      !question &&
      !words.includes('you') &&
      words.slice(0, done).some((word) => WANTED.has(word)) &&
      words.every(
        (word, i) =>
          i === done || isWhat(word) || WANTED.has(word) || LEAD.has(word)
      );
    if (asks || wants) return { replace: REPLACING.test(sentence) };
  }
  return undefined;
};

/** It is all right now, or never mind: nothing to do. */
const SETTLED =
  /\b(?:fine|works|working|good|great|ok now|okay now|fixed|resolved|sorted|thanks|thank you|nvm|never ?mind)\b/i;
const LONGEST_ANSWER = 80;

/**
 * Whether a reply can be the answer to "Which episode is broken?": short,
 * and not saying that it is all right now. `all` when it would answer "all
 * of them" or name seasons, which must then be all that it says.
 */
export const canAnswer = (text: string, all: boolean): boolean => {
  const words = text
    .trim()
    .replace(/\b(?:not|isn['’]?t|aren['’]?t) (?:working|good|fine)\b/gi, '');
  return (
    words.length <= LONGEST_ANSWER &&
    !text.includes('?') &&
    !SETTLED.test(words) &&
    !/\bnot\b/i.test(words) &&
    (!all || onlyNames(words))
  );
};

/** Every season, not one: "all the seasons", "the whole series". */
export const EVERY_SEASON =
  /\b(whole|entire|complete|full)\s+(series|show)\b|\b(all|every)\s+(of\s+)?(the\s+|its\s+|their\s+)?(\d{1,2}\s+)?(seasons|series|show)\b|\bevery\s+season\b/i;

/**
 * A plain yes and nothing else: "yes", "go ahead", "approved, thanks". "Ok"
 * and "sure" are as often an answer to someone.
 */
export const saysYes = (text: string): boolean =>
  /^\s*(?:yes|yep|yeah|yup|please do|go ahead|go for it|do it|approved?|confirmed?|👍)(?:[\s,.!]{1,3}(?:yes|please|please do|go ahead|go for it|do it|approved?|thanks|thank you|👍))*[\s.!]{0,5}$/i.test(
    text.slice(0, 80)
  ) && text.trim().length <= 60;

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
