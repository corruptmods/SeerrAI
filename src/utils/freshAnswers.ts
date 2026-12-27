/*
 * Keeps the pages someone has opened, so going back to one shows its titles
 * at once, and reads what it holds again as it is asked for, so it opens with
 * the latest. swr alone shows what it kept and swaps in the answer later.
 */

/** Shown again as it is within this time, e.g. going back from a title. */
export const FRESH_MS = 60_000;
/** Too old to be shown at all, even while the latest is on its way. */
export const KEEP_MS = 30 * 60_000;
/** How long a page waits for the latest before it opens with what it kept. */
export const WAIT_MS = 200;
/** Read this recently: nothing newer to expect. */
const JUST_READ_MS = 5000;
/** What a page reads first is what is on screen; only that is waited for. */
const WAITED_FOR = 8;
const MOST_READS = 40;
const MOST_PAGES = 30;

/** What changes on the server: titles, requests, and lists of them. */
const CHANGES =
  /^\/api\/v1\/(collection|discover|media|movie|music|person|request|search|tv)(\/|\?|$)/;
/** Shown on every page, so never let go of. */
const ALWAYS_SHOWN = /^\/api\/v1\/request\/count/;
/** Not a page's own: read by the app, or only while something is set up. */
const NOT_A_PAGES =
  /^\/api\/v1\/(ai|auth|settings|status|request\/count|issue\/count)(\/|\?|$)/;
/** Lists loaded page by page are kept under their first page's address. */
const PAGED = '$inf$';

type Read = (url: string) => Promise<unknown>;

interface AnswerCache {
  keys: () => IterableIterator<string>;
  get: (key: string) => { data?: unknown } | undefined;
  delete: (key: string) => void;
}

/** Where answers are kept, and how to put a newer one there. */
interface Store {
  cache: AnswerCache;
  put: (key: string, data: unknown) => unknown;
}

/** A page's address, as it is noted: the part after # isn't another page. */
const pageOf = (path: string) => path.split('#')[0];

/** The same list's later page. */
const pageAddress = (first: string, page: number) =>
  first.replace(/([?&])page=1(?=&|$)/, `$1page=${page}`);

/** What a title's page opens with, known before it was ever opened. */
const titleAddress = (path: string): string[] => {
  const [, type, id] = /^\/(movie|tv)\/(\d+)$/.exec(path) ?? [];
  if (id) {
    return [`/api/v1/${type}/${id}`];
  }
  const [, kind, mbid] =
    /^\/music\/(album|artist)\/([\da-f-]+)$/.exec(path) ?? [];
  if (!mbid) {
    return [];
  }
  const details = `/api/v1/music/${kind}/${mbid}`;
  return [
    details,
    kind === 'album' ? `${details}/tracks` : `${details}/albums?page=1`,
  ];
};

export class FreshAnswers {
  private store?: Store;
  /** When each was last asked for: a change since may not be in it. */
  private readAt = new Map<string, number>();
  /** When what nobody asked for was first seen among what is kept. */
  private seenAt = new Map<string, number>();
  /** How long each took to answer, last time. */
  private took = new Map<string, number>();
  /** What each page read, in order. */
  private pages = new Map<string, Set<string>>();
  /** Asked for ahead of a page, for the page to use once. */
  private ahead = new Map<string, { at: number; answer: Promise<unknown> }>();
  /** Goes up with every change made here: answers from before it are old. */
  private changes = 0;
  private changedAt = 0;

  constructor(
    private read: Read,
    private now: () => number = Date.now
  ) {}

  keepIn(store: Store): void {
    this.store = store;
  }

  /** Something was changed: what was asked for before may not show it. */
  changed(): void {
    this.changes += 1;
    this.changedAt = this.now();
    this.ahead.clear();
  }

  /** Someone else is using the app: nothing of the last person's is kept. */
  forget(): void {
    this.changed();
    this.readAt.clear();
    this.seenAt.clear();
    this.pages.clear();
    for (const key of [...(this.store?.cache.keys() ?? [])]) {
      if (CHANGES.test(this.addressOf(key))) {
        this.store?.cache.delete(key);
      }
    }
  }

  /** Reads an address for a page: the answer already on its way, if any. */
  async readFor(page: string, url: string): Promise<unknown> {
    this.note(page, url);
    const early = this.ahead.get(url);
    this.ahead.delete(url);
    if (early && this.now() - early.at < JUST_READ_MS) {
      return early.answer;
    }
    return this.readNow(url);
  }

  /**
   * Reads again what a page showed when it was last open. Resolves once the
   * first of it is in, so the page can open with it, or after WAIT_MS.
   */
  async open(path: string, wait = WAIT_MS): Promise<void> {
    const page = pageOf(path);
    const noted = this.pages.get(page);
    const title = titleAddress(page);
    // A title's page loaded from the server never asked for its details.
    const urls = [...new Set([...title, ...(noted ?? [])])].slice(
      0,
      MOST_READS
    );
    // A title's page waits for its details; the rest has its place kept. What
    // couldn't be read last time isn't waited for either, nor what took too
    // long to be in by then: the page would open as late, and still without it.
    const waitedFor = (title.length ? title : urls)
      .slice(0, WAITED_FOR)
      .filter(
        (url) => this.readAt.has(url) && (this.took.get(url) ?? 0) <= wait
      );
    const reads = new Map<string, Promise<unknown>>();
    let outOfDate = false;
    urls.forEach((url) => {
      const early = this.ahead.get(url);
      const readAt = this.readAt.get(url) ?? 0;
      const age = readAt > this.changedAt ? this.now() - readAt : Infinity;
      if (age < JUST_READ_MS && !early) {
        return;
      }
      outOfDate ||= waitedFor.includes(url) && age > FRESH_MS;
      if (early && this.now() - early.at < JUST_READ_MS) {
        reads.set(url, early.answer);
        return;
      }
      const answer = this.readNow(url);
      // A page that never asks for it leaves nobody to hear it failed.
      answer.catch(() => undefined);
      this.ahead.set(url, { at: this.now(), answer });
      reads.set(url, answer);
      this.keep(url, answer);
    });
    this.keepLists(reads);
    // One never opened has nothing out of date to show: it opens at once.
    if (!outOfDate || !wait || !noted) {
      return;
    }
    const first = waitedFor.map((url) =>
      reads.get(url)?.catch(() => undefined)
    );
    await Promise.race([
      Promise.all(first),
      new Promise((done) => setTimeout(done, wait)),
    ]);
  }

  /**
   * Lets go of what was read too long ago to be shown again. What came with a
   * page from the server was never read here: its time runs from when it is
   * first seen.
   */
  dropOld(): void {
    const kept = new Set<string>();
    for (const key of [...(this.store?.cache.keys() ?? [])]) {
      const url = this.addressOf(key);
      if (!CHANGES.test(url) || ALWAYS_SHOWN.test(url)) {
        continue;
      }
      const at = this.readAt.get(url) ?? this.seenAt.get(url) ?? this.now();
      if (this.now() - at > KEEP_MS) {
        this.store?.cache.delete(key);
      } else {
        kept.add(url);
        if (!this.readAt.has(url)) this.seenAt.set(url, at);
      }
    }
    for (const url of this.seenAt.keys()) {
      if (!kept.has(url) || this.readAt.has(url)) this.seenAt.delete(url);
    }
    for (const [url, at] of this.readAt) {
      if (this.now() - at > KEEP_MS) {
        this.readAt.delete(url);
        this.took.delete(url);
      }
    }
  }

  private addressOf(key: string) {
    return key.startsWith(PAGED) ? key.slice(PAGED.length) : key;
  }

  private async readNow(url: string): Promise<unknown> {
    const asked = this.now();
    const data = await this.read(url);
    this.readAt.set(url, asked);
    this.took.set(url, this.now() - asked);
    return data;
  }

  private note(path: string, url: string) {
    if (NOT_A_PAGES.test(url)) {
      return;
    }
    const page = pageOf(path);
    const noted = this.pages.get(page) ?? new Set<string>();
    // Last opened, last let go of.
    this.pages.delete(page);
    this.pages.set(page, noted.add(url));
    if (this.pages.size > MOST_PAGES) {
      this.pages.delete(this.pages.keys().next().value as string);
    }
  }

  /** Puts an answer in place of the one kept, if nothing changed since. */
  private keep(url: string, answer: Promise<unknown>) {
    const { changes } = this;
    answer.then(
      (data) => {
        if (changes === this.changes) {
          this.store?.put(url, data);
        }
      },
      () => undefined
    );
  }

  /** The same for a list loaded page by page: all its pages at once. */
  private keepLists(reads: Map<string, Promise<unknown>>) {
    const { store, changes } = this;
    for (const first of reads.keys()) {
      const kept = store?.cache.get(PAGED + first)?.data;
      if (!store || !Array.isArray(kept)) {
        continue;
      }
      const answers = kept.map((page, index) => {
        const url = index ? pageAddress(first, index + 1) : first;
        return reads.get(url) ?? store.cache.get(url)?.data ?? page;
      });
      Promise.all(answers).then(
        (pages) => {
          if (changes === this.changes) {
            store.put(PAGED + first, pages);
          }
        },
        () => undefined
      );
    }
  }
}
