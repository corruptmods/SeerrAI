import { getRepository } from '@server/datasource';
import AgentRun from '@server/entity/AgentRun';
import BackfillJob from '@server/entity/BackfillJob';
import type { AgentNote } from '@server/entity/BackfillSeries';
import BackfillSeries from '@server/entity/BackfillSeries';
import type {
  CatchNewEpisode,
  CatchNewMode,
} from '@server/entity/CatchNewShow';
import CatchNewShow from '@server/entity/CatchNewShow';
import agent from '@server/lib/agent';
import { notesOf } from '@server/lib/agent/notes';
import { episodeLabel } from '@server/lib/agent/rules';
import { arrIndexer } from '@server/lib/backfill/arrSearch';
import backfill from '@server/lib/backfill/engine';
import { indexerLimits } from '@server/lib/backfill/indexerLimit';
import { requestedSince } from '@server/lib/backfill/schedule';
import type {
  ArrSearchRelease,
  SonarrEpisode,
} from '@server/lib/backfill/sonarr';
import type { BackfillSettings, SonarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { In } from 'typeorm';

/*
 * Catch New Episodes: a newly aired episode Sonarr hasn't got is searched
 * through Sonarr soon after it airs. Sonarr grabs what its profile takes;
 * when it refuses everything it finds, or nothing has come in time, the
 * admin agent is handed the episode.
 */

const HOUR = 3_600_000;
const MINUTE = 60_000;
/** How often the minute job looks, at most. */
export const LOOK_EVERY_MS = 15 * MINUTE;
/** A handover the agent couldn't take now is tried again after this. */
const HANDOVER_AGAIN_MS = 15 * MINUTE;
/** Sonarr's grab gets this long to show in its queue before it counts as gone. */
const GRAB_GRACE_MS = 30 * MINUTE;
/** After an agent round that didn't get it, the next round waits this long. */
const NEXT_ROUND_MS = 24 * HOUR;
/** Agent rounds per episode before it is left to Backfill's own scans. */
export const MAX_AI_ROUNDS = 3;
/** Finished episodes are kept this long after airing, for the show's page. */
const KEEP_FINISHED_MS = 7 * 24 * HOUR;
/** Search names learnt for a show, at most. */
const MAX_TERMS = 10;
/** Wanted pages read per Sonarr server: newest first, 250 a page. */
const WANTED_PAGES = 2;

const ACTIVE_JOBS = ['queued', 'downloading', 'paused', 'importing'] as const;

type CatchSettings = BackfillSettings['catchNew'];

/* ------------------------------ pure parts ------------------------------ */

const reasonOf = (rejection: string | { reason?: string }): string =>
  (typeof rejection === 'string' ? rejection : (rejection.reason ?? ''))
    .trim()
    .replace(/\.$/, '');

/** What Sonarr's search for an episode came back with. */
export type ReleaseVerdict =
  | { kind: 'grab'; release: ArrSearchRelease }
  | { kind: 'refused'; count: number; reason: string }
  | { kind: 'nothing' };

/**
 * Sonarr's judgement of its own search: the first release it would take
 * (its list is best first), else how many it turned down and the most
 * common reason, else nothing.
 */
export const judgeReleases = (releases: ArrSearchRelease[]): ReleaseVerdict => {
  const taken = releases.find(
    (r) => r.approved === true && r.downloadAllowed !== false
  );
  if (taken) return { kind: 'grab', release: taken };
  if (!releases.length) return { kind: 'nothing' };
  const counts = new Map<string, number>();
  for (const release of releases) {
    for (const reason of new Set((release.rejections ?? []).map(reasonOf))) {
      if (reason) counts.set(reason, (counts.get(reason) ?? 0) + 1);
    }
  }
  const [reason] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [
    'not wanted by its profile',
  ];
  return { kind: 'refused', count: releases.length, reason };
};

/**
 * Hours after airing of each Sonarr search: the first check, the rechecks
 * between it and the agent's turn, then the agent's turn.
 */
export const checkHours = (settings: CatchSettings): number[] => {
  const first = Math.max(0, settings.firstCheckHours);
  const ai = Math.max(first, settings.aiAfterHours);
  return [
    ...new Set([
      first,
      ...settings.recheckHours
        .filter((h) => h > first && h < ai)
        .sort((a, b) => a - b),
      ai,
    ]),
  ];
};

/** When Sonarr is next asked, after `checks` searches; null when none are left. */
export const nextCheckAt = (
  airedAt: Date,
  checks: number,
  settings: CatchSettings
): Date | null => {
  const hours = checkHours(settings)[checks];
  return hours === undefined
    ? null
    : new Date(airedAt.getTime() + hours * HOUR);
};

/** Whether the agent's turn has come for an episode aired then. */
export const agentsTurn = (
  airedAt: Date,
  now: Date,
  settings: CatchSettings
): boolean =>
  now.getTime() - airedAt.getTime() >=
  Math.max(settings.firstCheckHours, settings.aiAfterHours) * HOUR;

/** Whether a show is caught, and why, in the words its page shows. */
export const appliesTo = (
  mode: CatchNewMode | null | undefined,
  shows: CatchSettings['shows'],
  requested: boolean
): { on: boolean; why: string } => {
  if (mode === 'on') return { on: true, why: 'On for this show' };
  if (mode === 'off') return { on: false, why: 'Off for this show' };
  if (shows === 'all') {
    return { on: true, why: 'Following Settings (on: all monitored shows)' };
  }
  if (shows === 'requested') {
    return requested
      ? { on: true, why: 'Following Settings (on: requested show)' }
      : { on: false, why: 'Following Settings (off: not requested)' };
  }
  return { on: false, why: 'Following Settings (off: only ticked shows)' };
};

const words = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter(Boolean);

/** A search query without its episode part: "Glasswing S02E05" → "Glasswing". */
export const searchName = (query: string): string =>
  query
    .replace(/\bS\d{1,3}(E\d{1,4}(-?E?\d{1,4})?)?\b/gi, ' ')
    .replace(/\b(E|EP|Episode)\s?\d{1,4}\b/gi, ' ')
    .replace(/(^|\s)-?\s?\d{1,4}(\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Search names that found what the agent grabbed since `since`, new to the
 * show's search names and not its title. A name counts when every word of
 * it is in a grabbed release's name.
 */
export const learntNames = (
  notes: AgentNote[],
  since: Date,
  title: string,
  known: string[]
): string[] => {
  const recent = notes.filter((n) => new Date(n.at) >= since);
  const grabbed = recent
    .filter((n) => n.kind === 'grabbed')
    .map((n) => new Set(words(n.what)));
  if (!grabbed.length) return [];
  const taken = new Set(
    [title, ...known].map((t) => words(t).join(' ')).filter(Boolean)
  );
  const found: string[] = [];
  for (const note of recent) {
    if (note.kind !== 'searched' || !note.results) continue;
    // Sonarr's and Radarr's own searches name no query.
    if (/^(sonarr|radarr|lidarr)\b/i.test(note.what)) continue;
    const name = searchName(note.what);
    const key = words(name).join(' ');
    if (!key || taken.has(key)) continue;
    if (grabbed.some((release) => words(name).every((w) => release.has(w)))) {
      taken.add(key);
      found.push(name);
    }
  }
  return found;
};

/* ------------------------------ the watcher ----------------------------- */

const iso = (date: Date) => date.toISOString();

const at = (date: Date | null) => (date ? iso(date) : null);

/** A Sonarr series with episodes to look at this round. */
interface ShowWork {
  server: SonarrSettings;
  arrId: number;
  title: string;
  tmdbId?: number;
  /** New episodes Sonarr says are missing, by id. */
  fresh: Map<number, { label: string; airedAt: Date }>;
}

class CatchNew {
  private running = false;
  private lastLook = 0;

  public isRunning(): boolean {
    return this.running;
  }

  /** From the minute job: looks at most every LOOK_EVERY_MS. */
  public async tick(now = new Date()): Promise<void> {
    if (this.running || now.getTime() - this.lastLook < LOOK_EVERY_MS) return;
    const settings = getSettings();
    if (!settings.backfill.enabled || !settings.backfill.catchNew.enabled) {
      return;
    }
    this.running = true;
    this.lastLook = now.getTime();
    try {
      await this.look(now);
    } finally {
      this.running = false;
    }
  }

  /** One round over every Sonarr server; exported for tests. */
  public async look(now = new Date()): Promise<void> {
    const settings = getSettings();
    const catchNew = settings.backfill.catchNew;
    const repo = getRepository(CatchNewShow);
    const known = await repo.find();
    const byKey = new Map(known.map((s) => [`${s.serverId}:${s.arrId}`, s]));
    const work = new Map<string, ShowWork>();
    // Episodes aired since then are new; older ones are Backfill's.
    const window =
      Math.max(catchNew.aiAfterHours, catchNew.firstCheckHours) * HOUR +
      24 * HOUR;

    for (const server of settings.sonarr) {
      let records;
      try {
        ({ records } = await backfill
          .sonarrFor(server.id)
          .getWanted('missing', WANTED_PAGES));
      } catch (e) {
        logger.warn('Catch New Episodes could not read Sonarr', {
          label: 'Catch New Episodes',
          server: server.name,
          errorMessage: e instanceof Error ? e.message : String(e),
        });
        continue;
      }
      for (const record of records) {
        if (!record.airDateUtc || !record.monitored) continue;
        const aired = new Date(record.airDateUtc);
        const age = now.getTime() - aired.getTime();
        if (age < 0 || age > window || record.seasonNumber === 0) continue;
        const key = `${server.id}:${record.seriesId}`;
        const show = work.get(key) ?? {
          server,
          arrId: record.seriesId,
          title: record.series?.title ?? `Series ${record.seriesId}`,
          tmdbId: record.series?.tmdbId,
          fresh: new Map(),
        };
        show.fresh.set(record.id, {
          label: episodeLabel(record.seasonNumber, record.episodeNumber),
          airedAt: aired,
        });
        work.set(key, show);
      }
    }
    // Shows still following episodes are looked at even when Sonarr's
    // wanted list no longer has them: they may have arrived.
    for (const show of known) {
      const key = `${show.serverId}:${show.arrId}`;
      if (work.has(key)) continue;
      if (!show.episodes.some((e) => !['done', 'stopped'].includes(e.stage))) {
        continue;
      }
      const server = settings.sonarr.find((s) => s.id === show.serverId);
      if (!server) continue;
      work.set(key, {
        server,
        arrId: show.arrId,
        title: show.title ?? `Series ${show.arrId}`,
        fresh: new Map(),
      });
    }

    // Shows looked at only for episodes followed already have no TMDB id
    // from the wanted list; whether they're requested needs it.
    if (catchNew.shows === 'requested') {
      for (const show of work.values()) {
        if (show.tmdbId || byKey.get(`${show.server.id}:${show.arrId}`)?.mode) {
          continue;
        }
        try {
          show.tmdbId = (
            await backfill.sonarrFor(show.server.id).getSeriesDetail(show.arrId)
          ).tmdbId;
        } catch {
          // Gone from Sonarr: its episodes stop below.
        }
      }
    }
    const requested = await this.requested([...work.values()]);
    for (const [key, show] of work) {
      const row = byKey.get(key);
      const applies = appliesTo(row?.mode, catchNew.shows, requested.has(key));
      const caught = applies.on;
      const following = row?.episodes.some(
        (e) => !['done', 'stopped'].includes(e.stage)
      );
      if (!caught && !following) continue;
      try {
        await this.lookAtShow(show, row, caught ? null : applies.why, now);
      } catch (e) {
        logger.warn('Catch New Episodes could not look at a show', {
          label: 'Catch New Episodes',
          title: show.title,
          errorMessage: e instanceof Error ? e.message : String(e),
        });
      }
    }
    await this.prune(now);
  }

  /** Shows with an approved request, as "serverId:arrId". */
  private async requested(shows: ShowWork[]): Promise<Set<string>> {
    const rows = shows
      .map((show, i) => ({ show, i }))
      .filter(({ show }) => show.tmdbId);
    if (!rows.length) return new Set();
    const since = await requestedSince(
      rows.map(
        ({ show, i }) =>
          ({ id: i + 1, kind: 'series', tmdbId: show.tmdbId }) as BackfillSeries
      )
    );
    return new Set(
      rows
        .filter(({ i }) => since.has(i + 1))
        .map(({ show }) => `${show.server.id}:${show.arrId}`)
    );
  }

  private async lookAtShow(
    show: ShowWork,
    existing: CatchNewShow | undefined,
    /** Why the show isn't caught; null when it is. */
    notCaught: string | null,
    now: Date
  ): Promise<void> {
    const settings = getSettings().backfill.catchNew;
    const repo = getRepository(CatchNewShow);
    const row =
      existing ??
      new CatchNewShow({
        serverId: show.server.id,
        arrId: show.arrId,
        title: show.title,
        mode: null,
        episodes: [],
      });
    row.title = show.title;
    const episodes = new Map(row.episodes.map((e) => [e.episodeId, e]));
    // Off for the show: nothing new is taken on; what is followed stops.
    if (notCaught) {
      for (const episode of episodes.values()) {
        if (!['done', 'stopped'].includes(episode.stage)) {
          this.move(episode, 'stopped', `Stopped: ${notCaught}`, now);
        }
      }
    } else {
      for (const [episodeId, fresh] of show.fresh) {
        if (episodes.has(episodeId)) continue;
        episodes.set(episodeId, {
          episodeId,
          label: fresh.label,
          airedAt: iso(fresh.airedAt),
          stage: 'waiting',
          checks: 0,
          nextAt: at(nextCheckAt(fresh.airedAt, 0, settings)),
          note: 'Waiting for the first check',
          aiRounds: 0,
          changedAt: iso(now),
        });
      }
    }
    const open = [...episodes.values()].filter(
      (e) => !['done', 'stopped'].includes(e.stage)
    );
    if (open.length) {
      await this.follow(show, open, now);
    }
    row.episodes = [...episodes.values()].sort((a, b) =>
      a.airedAt.localeCompare(b.airedAt)
    );
    if (existing || row.episodes.length) await repo.save(row);
  }

  /** Moves each open episode along. */
  private async follow(
    show: ShowWork,
    open: CatchNewEpisode[],
    now: Date
  ): Promise<void> {
    const settings = getSettings().backfill.catchNew;
    const sonarr = backfill.sonarrFor(show.server.id);
    const library = new Map<number, SonarrEpisode>(
      (await sonarr.getSeriesEpisodes(show.arrId)).map((e) => [e.id, e])
    );
    const queued = new Set(await sonarr.getSeriesQueueEpisodes(show.arrId));
    const jobs = await this.backfillDownloading(show);
    const toAgent: { episode: CatchNewEpisode; why: string }[] = [];

    for (const episode of open) {
      const found = library.get(episode.episodeId);
      if (!found) {
        this.move(episode, 'stopped', 'No longer in Sonarr', now);
        continue;
      }
      if (found.hasFile) {
        await this.learnFrom(show, episode);
        this.move(episode, 'done', 'In the library', now);
        continue;
      }
      if (!found.monitored) {
        this.move(episode, 'stopped', 'No longer monitored in Sonarr', now);
        continue;
      }
      if (queued.has(episode.episodeId) || jobs.has(episode.episodeId)) {
        if (episode.stage === 'agent') {
          // The agent's grab: done with the run once it ends.
          if (!(await this.learnFrom(show, episode))) continue;
          this.move(
            episode,
            'downloading',
            'The AI found it · downloading',
            now
          );
        } else if (episode.stage !== 'downloading') {
          this.move(episode, 'downloading', 'Downloading', now);
        }
        continue;
      }
      if (episode.stage === 'downloading') {
        // Sonarr's grab may not be in its queue yet.
        if (now.getTime() - Date.parse(episode.changedAt) < GRAB_GRACE_MS) {
          continue;
        }
        this.move(episode, 'waiting', 'The download went away', now);
        episode.nextAt = iso(now);
      }
      if (episode.stage === 'agent') {
        await this.afterAgent(show, episode, now);
        continue;
      }
      if (!episode.nextAt || Date.parse(episode.nextAt) > now.getTime()) {
        continue;
      }
      // Already judged; the agent couldn't take it last time.
      if (episode.handOver) {
        toAgent.push({ episode, why: episode.handOver });
        continue;
      }
      const aired = new Date(episode.airedAt);
      let verdict: ReleaseVerdict;
      try {
        verdict = judgeReleases(
          await indexerLimits.guard(
            arrIndexer('Sonarr', show.server),
            'search',
            () => sonarr.getReleases({ episodeId: episode.episodeId })
          )
        );
      } catch (e) {
        episode.note = `Sonarr's search failed: ${
          e instanceof Error ? e.message : String(e)
        }`;
        episode.nextAt = iso(new Date(now.getTime() + HANDOVER_AGAIN_MS));
        continue;
      }
      episode.checks += 1;
      if (verdict.kind === 'grab') {
        try {
          await sonarr.grabRelease(verdict.release);
          this.move(
            episode,
            'downloading',
            `Sonarr took "${verdict.release.title}"`,
            now
          );
        } catch (e) {
          episode.note = `Sonarr couldn't grab "${verdict.release.title}": ${
            e instanceof Error ? e.message : String(e)
          }`;
          episode.nextAt = iso(new Date(now.getTime() + HANDOVER_AGAIN_MS));
        }
        continue;
      }
      if (verdict.kind === 'refused') {
        const why = `Sonarr refused ${verdict.count} release${
          verdict.count === 1 ? '' : 's'
        } (${verdict.reason})`;
        episode.note = why;
        toAgent.push({ episode, why });
        continue;
      }
      if (agentsTurn(aired, now, settings)) {
        const hours = Math.round((now.getTime() - aired.getTime()) / HOUR);
        const why = `Sonarr has found nothing ${hours} hours after it aired`;
        episode.note = why;
        toAgent.push({ episode, why });
        continue;
      }
      episode.note = 'Nothing out yet';
      episode.nextAt = at(nextCheckAt(aired, episode.checks, settings));
      if (!episode.nextAt) toAgent.push({ episode, why: 'Nothing out yet' });
    }
    if (toAgent.length) await this.handOver(show, toAgent, now);
  }

  /** Episode ids a Backfill job for the show is downloading. */
  private async backfillDownloading(show: ShowWork): Promise<Set<number>> {
    const row = await getRepository(BackfillSeries).findOne({
      select: { id: true },
      where: { kind: 'series', serverId: show.server.id, arrId: show.arrId },
    });
    if (!row) return new Set();
    const jobs = await getRepository(BackfillJob).find({
      select: { id: true, files: true },
      where: { seriesId: row.id, status: In([...ACTIVE_JOBS]) },
    });
    return new Set(
      jobs.flatMap((job) => job.files.flatMap((f) => f.episodeIds ?? []))
    );
  }

  /** Hands a show's due episodes to the admin agent in one go. */
  private async handOver(
    show: ShowWork,
    due: { episode: CatchNewEpisode; why: string }[],
    now: Date
  ): Promise<void> {
    const whys = [...new Set(due.map((d) => d.why))];
    try {
      await backfill.track('series', show.server.id, show.arrId);
    } catch (e) {
      logger.debug('Catch New Episodes could not follow the show in Backfill', {
        label: 'Catch New Episodes',
        title: show.title,
        errorMessage: e instanceof Error ? e.message : String(e),
      });
    }
    const answer = await agent.catchEpisodes(
      { serverId: show.server.id, arrId: show.arrId, name: show.title },
      due.map((d) => d.episode.label),
      whys.join('; ')
    );
    for (const { episode, why } of due) {
      if ('cannot' in answer) {
        if (answer.later) {
          episode.handOver = why;
          episode.note = `${why} · ${answer.cannot}; trying again soon`;
          episode.nextAt = iso(new Date(now.getTime() + HANDOVER_AGAIN_MS));
        } else {
          this.move(episode, 'stopped', `${why} · ${answer.cannot}`, now);
        }
        continue;
      }
      episode.aiRounds += 1;
      episode.runId = answer.id;
      this.move(episode, 'agent', `${why} · AI fetching`, now);
    }
    if (!('cannot' in answer)) {
      logger.info('Catch New Episodes handed episodes to the admin agent', {
        label: 'Catch New Episodes',
        title: show.title,
        episodes: due.map((d) => d.episode.label),
      });
    }
  }

  /** An episode the agent has: waits for its run, then learns and decides. */
  private async afterAgent(
    show: ShowWork,
    episode: CatchNewEpisode,
    now: Date
  ): Promise<void> {
    const run = episode.runId
      ? await getRepository(AgentRun).findOne({ where: { id: episode.runId } })
      : null;
    if (run && !['done', 'failed'].includes(run.status)) return;
    if (run) await this.learn(show, run);
    delete episode.runId;
    if (episode.aiRounds >= MAX_AI_ROUNDS) {
      this.move(
        episode,
        'stopped',
        `The AI tried ${episode.aiRounds} times without getting it`,
        now
      );
      return;
    }
    this.move(
      episode,
      'waiting',
      run?.status === 'failed'
        ? "The AI couldn't finish; trying again tomorrow"
        : "The AI didn't get it yet; trying again tomorrow",
      now
    );
    episode.nextAt = iso(new Date(now.getTime() + NEXT_ROUND_MS));
  }

  /**
   * Learns from the episode's agent run once it has ended; false while it
   * is still going.
   */
  private async learnFrom(
    show: ShowWork,
    episode: CatchNewEpisode
  ): Promise<boolean> {
    if (!episode.runId) return true;
    const run = await getRepository(AgentRun).findOne({
      where: { id: episode.runId },
    });
    if (run && !['done', 'failed'].includes(run.status)) return false;
    if (run) await this.learn(show, run);
    delete episode.runId;
    return true;
  }

  /** Keeps the search names that found what the agent grabbed. */
  private async learn(show: ShowWork, run: AgentRun): Promise<void> {
    const repo = getRepository(BackfillSeries);
    const row = await repo.findOne({
      where: { kind: 'series', serverId: show.server.id, arrId: show.arrId },
    });
    if (!row) return;
    const since = run.startedAt ?? run.createdAt;
    const names = learntNames(
      await notesOf({
        kind: 'series',
        serverId: show.server.id,
        arrId: show.arrId,
      }),
      since,
      row.title,
      row.searchTerms ?? []
    );
    if (!names.length) return;
    const searchTerms = [...(row.searchTerms ?? []), ...names].slice(
      0,
      MAX_TERMS
    );
    if (searchTerms.length === (row.searchTerms ?? []).length) return;
    await repo.update(row.id, { searchTerms });
    logger.info('Catch New Episodes learnt a search name', {
      label: 'Catch New Episodes',
      title: show.title,
      names,
    });
  }

  private move(
    episode: CatchNewEpisode,
    stage: CatchNewEpisode['stage'],
    note: string,
    now: Date
  ): void {
    episode.stage = stage;
    episode.note = note;
    episode.changedAt = iso(now);
    if (stage !== 'waiting') episode.nextAt = null;
    delete episode.handOver;
  }

  /** Drops finished episodes a week after airing, and empty rows. */
  private async prune(now: Date): Promise<void> {
    const repo = getRepository(CatchNewShow);
    for (const row of await repo.find()) {
      const kept = row.episodes.filter(
        (e) =>
          !['done', 'stopped'].includes(e.stage) ||
          now.getTime() - Date.parse(e.airedAt) < KEEP_FINISHED_MS
      );
      if (!kept.length && !row.mode) {
        await repo.delete(row.id);
      } else if (kept.length !== row.episodes.length) {
        row.episodes = kept;
        await repo.save(row);
      }
    }
  }

  /* ----------------------------- per show ----------------------------- */

  /** What a show's page shows. */
  public async stateOf(serverId: number, arrId: number, tmdbId?: number) {
    const settings = getSettings().backfill;
    const row = await getRepository(CatchNewShow).findOne({
      where: { serverId, arrId },
    });
    const requested = tmdbId
      ? (
          await requestedSince([
            { id: 1, kind: 'series', tmdbId } as BackfillSeries,
          ])
        ).has(1)
      : false;
    const applies = appliesTo(row?.mode, settings.catchNew.shows, requested);
    return {
      enabled: settings.enabled && settings.catchNew.enabled,
      mode: row?.mode ?? null,
      on: applies.on,
      why: applies.why,
      episodes: (row?.episodes ?? []).map((e) => ({
        episodeId: e.episodeId,
        label: e.label,
        airedAt: e.airedAt,
        stage: e.stage,
        note: e.note,
        nextAt: e.nextAt,
        runId: e.runId ?? null,
      })),
    };
  }

  /** A show's own choice; null follows Settings. */
  public async setMode(
    serverId: number,
    arrId: number,
    mode: CatchNewMode | null,
    title?: string
  ): Promise<void> {
    const repo = getRepository(CatchNewShow);
    const row = await repo.findOne({ where: { serverId, arrId } });
    if (row) {
      row.mode = mode;
      if (title) row.title = title;
      if (!mode && !row.episodes.length) {
        await repo.delete(row.id);
      } else {
        await repo.save(row);
      }
      return;
    }
    if (mode) {
      await repo.save(
        new CatchNewShow({
          serverId,
          arrId,
          title: title ?? null,
          mode,
          episodes: [],
        })
      );
    }
  }
}

const catchNew = new CatchNew();

export default catchNew;
