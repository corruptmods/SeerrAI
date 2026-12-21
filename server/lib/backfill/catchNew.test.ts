import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import AgentRun from '@server/entity/AgentRun';
import type { AgentNote } from '@server/entity/BackfillSeries';
import BackfillSeries from '@server/entity/BackfillSeries';
import CatchNewShow from '@server/entity/CatchNewShow';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import { User } from '@server/entity/User';
import agent from '@server/lib/agent';
import catchNew, {
  agentsTurn,
  appliesTo,
  checkHours,
  judgeReleases,
  learntNames,
  MAX_AI_ROUNDS,
  nextCheckAt,
  SEARCHES_PER_SHOW,
  searchName,
} from '@server/lib/backfill/catchNew';
import backfill from '@server/lib/backfill/engine';
import type {
  ArrSearchRelease,
  SonarrEpisode,
  SonarrWantedRecord,
} from '@server/lib/backfill/sonarr';
import BackfillSonarr from '@server/lib/backfill/sonarr';
import type { SonarrSettings } from '@server/lib/settings';
import { BACKFILL_DEFAULTS, getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

setupTestDb();

/*
 * Catch New Episodes: newly aired episodes searched through Sonarr, then
 * handed to the admin agent. Sonarr and the agent are stubbed.
 */

const HOUR = 3_600_000;
const SETTINGS = BACKFILL_DEFAULTS.catchNew;

const release = (over: Partial<ArrSearchRelease> = {}): ArrSearchRelease => ({
  guid: over.guid ?? 'g1',
  title: over.title ?? 'Glasswing.S02E05.1080p.WEB',
  indexerId: 1,
  ...over,
});

describe('judgeReleases', () => {
  it('takes the first release Sonarr approves', () => {
    const verdict = judgeReleases([
      release({ guid: 'a', approved: false, rejections: ['Wrong quality'] }),
      release({ guid: 'b', approved: true }),
      release({ guid: 'c', approved: true }),
    ]);
    assert.equal(verdict.kind, 'grab');
    assert.equal(verdict.kind === 'grab' && verdict.release.guid, 'b');
  });

  it("skips an approved release that can't be downloaded", () => {
    const verdict = judgeReleases([
      release({ approved: true, downloadAllowed: false }),
    ]);
    assert.equal(verdict.kind, 'refused');
  });

  it('counts refusals and names the commonest reason', () => {
    assert.deepEqual(
      judgeReleases([
        release({ rejections: ['Quality not wanted in profile'] }),
        release({
          rejections: [
            { reason: 'Quality not wanted in profile.' },
            'Unknown series',
          ],
        }),
        release({ rejections: ['Unknown series'] }),
        release({ rejections: ['Quality not wanted in profile'] }),
      ]),
      { kind: 'refused', count: 4, reason: 'Quality not wanted in profile' }
    );
  });

  it('sees nothing out when all it found is other episodes or shows', () => {
    const fifth = { episodeNumber: 5, absoluteEpisodeNumber: 17 };
    assert.deepEqual(
      judgeReleases(
        [
          release({ rejections: ['Wrong episode'] }),
          release({ rejections: ["Episode wasn't requested: 2x04"] }),
          release({ rejections: ['Unknown Series'], episodeNumbers: [4] }),
        ],
        [],
        fifth
      ),
      { kind: 'nothing' }
    );
    // The same show under a name Sonarr doesn't know, by either number.
    for (const numbers of [
      { episodeNumbers: [5] },
      { absoluteEpisodeNumbers: [17] },
      {},
    ]) {
      assert.equal(
        judgeReleases(
          [release({ rejections: ['Unknown Series'], ...numbers })],
          [],
          fifth
        ).kind,
        'refused'
      );
    }
  });

  it('never takes the same release twice', () => {
    const same = release({ guid: 'a', approved: true });
    assert.equal(judgeReleases([same], ['a']).kind, 'refused');
    const verdict = judgeReleases(
      [same, release({ guid: 'b', approved: true })],
      ['a']
    );
    assert.equal(verdict.kind === 'grab' && verdict.release.guid, 'b');
  });

  it('finds nothing in an empty search', () => {
    assert.deepEqual(judgeReleases([]), { kind: 'nothing' });
  });
});

describe('timing', () => {
  it('checks at the first check, the rechecks, then the agent', () => {
    assert.deepEqual(checkHours(SETTINGS), [1, 3, 6, 12]);
    assert.deepEqual(
      checkHours({ ...SETTINGS, recheckHours: [20, 0.5, 4, 4] }),
      [1, 4, 12]
    );
  });

  it('runs out of checks after the last', () => {
    const aired = new Date('2026-12-01T20:00:00Z');
    assert.equal(
      nextCheckAt(aired, 1, SETTINGS)?.toISOString(),
      '2026-12-01T23:00:00.000Z'
    );
    assert.equal(nextCheckAt(aired, 4, SETTINGS), null);
    assert.equal(
      agentsTurn(aired, new Date(aired.getTime() + 11 * HOUR), SETTINGS),
      false
    );
    assert.equal(
      agentsTurn(aired, new Date(aired.getTime() + 12 * HOUR), SETTINGS),
      true
    );
  });
});

describe('appliesTo', () => {
  it("lets a show's own choice win", () => {
    assert.equal(appliesTo('off', 'all', true).on, false);
    assert.equal(appliesTo('on', 'ticked', false).on, true);
  });

  it('follows Settings otherwise', () => {
    assert.deepEqual(appliesTo(null, 'requested', true), {
      on: true,
      why: 'Following Settings (on: requested show)',
    });
    assert.equal(appliesTo(null, 'requested', false).on, false);
    assert.equal(appliesTo(null, 'all', false).on, true);
    assert.equal(appliesTo(undefined, 'ticked', true).on, false);
  });
});

describe('learntNames', () => {
  const since = new Date('2026-12-01T00:00:00Z');
  const note = (n: Partial<AgentNote>): AgentNote => ({
    at: '2026-12-01T10:00:00Z',
    kind: 'searched',
    what: '',
    ...n,
  });

  it('strips the episode from a search', () => {
    assert.equal(searchName('Lantern Song S03E07'), 'Lantern Song');
    assert.equal(searchName('Lantern Song - 57'), 'Lantern Song');
    assert.equal(searchName('Lantern Song Episode 57'), 'Lantern Song');
  });

  it('keeps a search name that found the grabbed release', () => {
    const names = learntNames(
      [
        note({ what: 'Harbour Lights S01E04', results: 0 }),
        note({ what: 'Lantern Chant 57', results: 6 }),
        note({ what: 'Sonarr search for S01E04', results: 3 }),
        note({ what: 'Static Garden S01E04', results: 2 }),
        note({
          kind: 'grabbed',
          what: '[Group] Lantern Chant - 57 [1080p].mkv',
        }),
      ],
      since,
      'Harbour Lights',
      []
    );
    assert.deepEqual(names, ['Lantern Chant']);
  });

  it('skips known names, old notes, and runs that grabbed nothing', () => {
    const grabbed = note({ kind: 'grabbed', what: 'Lantern.Chant.S01E04' });
    assert.deepEqual(
      learntNames(
        [note({ what: 'Lantern Chant S01E04', results: 2 }), grabbed],
        since,
        'Harbour Lights',
        ['lantern chant']
      ),
      []
    );
    assert.deepEqual(
      learntNames(
        [
          note({
            at: '2026-11-30T10:00:00Z',
            what: 'Lantern Chant S01E04',
            results: 2,
          }),
          grabbed,
        ],
        since,
        'Harbour Lights',
        []
      ),
      []
    );
    assert.deepEqual(
      learntNames(
        [note({ what: 'Lantern Chant S01E04', results: 2 })],
        since,
        'Harbour Lights',
        []
      ),
      []
    );
  });
});

describe('the watcher', () => {
  const SERVER = { id: 0, name: 'Sonarr' } as SonarrSettings;
  const SERIES = { id: 7, title: 'Glasswing', tmdbId: 9001 };
  let now: Date;
  let aired: Date;
  let episode: SonarrEpisode;
  let releases: ArrSearchRelease[];
  let queue: number[];
  let grabbed: string[];
  let handed: { episodes: string[]; why: string }[];
  let searches: number;
  let agentAnswer: () => Promise<AgentRun | { cannot: string; later: boolean }>;

  const wanted = (): SonarrWantedRecord =>
    ({
      id: episode.id,
      seriesId: SERIES.id,
      seasonNumber: episode.seasonNumber,
      episodeNumber: episode.episodeNumber,
      airDateUtc: episode.airDateUtc,
      monitored: true,
      series: SERIES,
    }) as SonarrWantedRecord;

  const followed = async () =>
    (
      await getRepository(CatchNewShow).findOneOrFail({
        where: { serverId: 0, arrId: SERIES.id },
      })
    ).episodes[0];

  const later = (hours: number) => new Date(aired.getTime() + hours * HOUR);

  beforeEach(() => {
    aired = new Date('2026-12-01T20:00:00Z');
    now = later(1);
    episode = {
      id: 501,
      seriesId: SERIES.id,
      seasonNumber: 2,
      episodeNumber: 5,
      airDateUtc: aired.toISOString(),
      hasFile: false,
      monitored: true,
      episodeFileId: 0,
    };
    releases = [];
    queue = [];
    grabbed = [];
    handed = [];
    searches = 0;
    const settings = getSettings();
    settings.backfill = {
      ...BACKFILL_DEFAULTS,
      enabled: true,
      catchNew: { ...SETTINGS, enabled: true, shows: 'all' },
    };
    settings.sonarr = [SERVER];
    mock.method(BackfillSonarr.prototype, 'getWanted', async () => ({
      records: episode.hasFile ? [] : [wanted()],
      complete: true,
    }));
    mock.method(BackfillSonarr.prototype, 'getSeriesEpisodes', async () => [
      episode,
    ]);
    mock.method(
      BackfillSonarr.prototype,
      'getSeriesQueueEpisodes',
      async () => queue
    );
    mock.method(BackfillSonarr.prototype, 'getReleases', async () => {
      searches += 1;
      return releases;
    });
    mock.method(
      BackfillSonarr.prototype,
      'grabRelease',
      async (r: ArrSearchRelease) => {
        grabbed.push(r.guid);
      }
    );
    mock.method(backfill, 'track', async () => new BackfillSeries());
    let nextRun = 0;
    agentAnswer = async () =>
      getRepository(AgentRun).save(
        new AgentRun({
          id: ++nextRun + 100,
          trigger: 'auto',
          status: 'running',
          kind: 'series',
          serverId: 0,
          arrId: SERIES.id,
          title: SERIES.title,
          steps: [],
          actions: [],
        })
      );
    mock.method(
      agent,
      'catchEpisodes',
      async (_t: unknown, episodes: string[], why: string) => {
        handed.push({ episodes, why });
        return agentAnswer();
      }
    );
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it('lets Sonarr grab what it approves', async () => {
    releases = [release({ guid: 'ok', approved: true })];
    await catchNew.look(now);
    assert.deepEqual(grabbed, ['ok']);
    const state = await followed();
    assert.equal(state.stage, 'downloading');
    assert.match(state.note, /Sonarr took/);
    assert.equal(handed.length, 0);
  });

  it('hands refused releases to the agent at once', async () => {
    releases = [
      release({ rejections: ['Not English'] }),
      release({ guid: 'g2', rejections: ['Not English'] }),
    ];
    await catchNew.look(now);
    assert.deepEqual(handed, [
      { episodes: ['S02E05'], why: 'Sonarr refused 2 releases (Not English)' },
    ]);
    const state = await followed();
    assert.equal(state.stage, 'agent');
    assert.equal(
      state.note,
      'Sonarr refused 2 releases (Not English) · AI fetching'
    );
  });

  it('re-checks while nothing is out, then hands over at 12 hours', async () => {
    await catchNew.look(now);
    assert.equal((await followed()).note, 'Nothing out yet');
    assert.equal((await followed()).nextAt, later(3).toISOString());
    // Not due yet: no search.
    await catchNew.look(later(2));
    assert.equal(searches, 1);
    await catchNew.look(later(3));
    await catchNew.look(later(6));
    assert.equal(searches, 3);
    assert.equal(handed.length, 0);
    await catchNew.look(later(12));
    assert.equal(handed.length, 1);
    assert.match(handed[0].why, /found nothing 12 hours after it aired/);
  });

  it('waits for a busy agent without searching again', async () => {
    releases = [release({ rejections: ['Unknown series'] })];
    agentAnswer = async () => ({ cannot: 'Busy', later: true });
    await catchNew.look(now);
    let state = await followed();
    assert.equal(state.stage, 'waiting');
    assert.equal(state.handOver, 'Sonarr refused 1 release (Unknown series)');
    await catchNew.look(new Date(now.getTime() + 20 * 60_000));
    assert.equal(searches, 1);
    assert.equal(handed.length, 2);
    state = await followed();
    assert.equal(state.stage, 'waiting');
  });

  it('tries the agent again the next day, up to a limit', async () => {
    releases = [release({ rejections: ['Unknown series'] })];
    let at = now;
    for (let round = 1; round <= MAX_AI_ROUNDS; round++) {
      await catchNew.look(at);
      const state = await followed();
      assert.equal(state.stage, 'agent');
      await getRepository(AgentRun).update(state.runId!, { status: 'done' });
      at = new Date(at.getTime() + HOUR);
      await catchNew.look(at);
      at = new Date(at.getTime() + 24 * HOUR);
    }
    const state = await followed();
    assert.equal(state.stage, 'stopped');
    assert.equal(handed.length, MAX_AI_ROUNDS);
  });

  it('finishes when the episode arrives', async () => {
    await catchNew.look(now);
    episode.hasFile = true;
    await catchNew.look(later(2));
    assert.equal((await followed()).stage, 'done');
  });

  it('marks it downloading while in Sonarr’s queue', async () => {
    queue = [episode.id];
    await catchNew.look(now);
    assert.equal((await followed()).stage, 'downloading');
    assert.equal(searches, 0);
  });

  it('leaves a show turned off alone, even with all shows on', async () => {
    await catchNew.setMode(0, SERIES.id, 'off', SERIES.title);
    await catchNew.look(now);
    const row = await getRepository(CatchNewShow).findOneOrFail({
      where: { serverId: 0, arrId: SERIES.id },
    });
    assert.deepEqual(row.episodes, []);
    assert.equal(searches, 0);
  });

  it('only follows requested shows by default', async () => {
    const settings = getSettings();
    settings.backfill = {
      ...settings.backfill,
      catchNew: { ...settings.backfill.catchNew, shows: 'requested' },
    };
    await catchNew.look(now);
    assert.equal(
      await getRepository(CatchNewShow).count({ where: { arrId: SERIES.id } }),
      0
    );
    assert.equal(searches, 0);
  });

  it('keeps following a requested show once its episode leaves the wanted list', async () => {
    const settings = getSettings();
    settings.backfill = {
      ...settings.backfill,
      catchNew: { ...settings.backfill.catchNew, shows: 'requested' },
    };
    const user = await getRepository(User).findOneOrFail({ where: { id: 1 } });
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: SERIES.tmdbId,
        mediaType: MediaType.TV,
        status: MediaStatus.PROCESSING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    // Saved as it is: nothing is sent to Sonarr.
    await getRepository(MediaRequest).save(
      new MediaRequest({
        media,
        type: MediaType.TV,
        status: MediaRequestStatus.APPROVED,
        requestedBy: user,
        is4k: false,
      }),
      { listeners: false }
    );
    await catchNew.look(now);
    assert.equal((await followed()).note, 'Nothing out yet');
    // In Sonarr's queue: gone from its wanted list, which named the show.
    const detail = mock.method(
      BackfillSonarr.prototype,
      'getSeriesDetail',
      async () => SERIES
    );
    queue = [episode.id];
    const wanted = BackfillSonarr.prototype.getWanted as unknown as {
      mock: { mockImplementation: (f: () => unknown) => void };
    };
    wanted.mock.mockImplementation(async () => ({
      records: [],
      complete: true,
    }));
    await catchNew.look(later(2));
    assert.equal(detail.mock.callCount(), 1);
    assert.equal((await followed()).stage, 'downloading');
  });

  const requestIt = async (status: MediaRequestStatus, is4k = false) => {
    const settings = getSettings();
    settings.backfill = {
      ...settings.backfill,
      catchNew: { ...settings.backfill.catchNew, shows: 'requested' },
    };
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: SERIES.tmdbId,
        mediaType: MediaType.TV,
        status: MediaStatus.PARTIALLY_AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    await getRepository(MediaRequest).save(
      new MediaRequest({
        media,
        type: MediaType.TV,
        status,
        requestedBy: await getRepository(User).findOneOrFail({
          where: { id: 1 },
        }),
        is4k,
      }),
      { listeners: false }
    );
  };

  it('counts a show whose request was delivered as requested', async () => {
    await requestIt(MediaRequestStatus.COMPLETED);
    await catchNew.look(now);
    assert.equal(searches, 1);
    const state = await catchNew.stateOf(0, SERIES.id, SERIES.tmdbId);
    assert.equal(state.why, 'Following Settings (on: requested show)');
  });

  it('leaves declined and 4K requests out on a Sonarr that is not 4K', async () => {
    await requestIt(MediaRequestStatus.DECLINED);
    await catchNew.look(now);
    assert.equal(searches, 0);
    await getRepository(MediaRequest).createQueryBuilder().delete().execute();
    await getRepository(Media).createQueryBuilder().delete().execute();
    await requestIt(MediaRequestStatus.APPROVED, true);
    await catchNew.look(now);
    assert.equal(searches, 0);
  });

  it('keeps what it follows while Sonarr is not answering', async () => {
    await requestIt(MediaRequestStatus.APPROVED);
    await catchNew.look(now);
    const down = async () => {
      throw new Error('connect ECONNREFUSED');
    };
    mock.method(BackfillSonarr.prototype, 'getWanted', down);
    mock.method(BackfillSonarr.prototype, 'getSeriesDetail', down);
    await catchNew.look(later(2));
    assert.equal((await followed()).stage, 'waiting');
    // Its wanted list answers, the show's own page doesn't.
    mock.method(BackfillSonarr.prototype, 'getWanted', async () => ({
      records: [],
      complete: true,
    }));
    await catchNew.look(later(2));
    assert.equal((await followed()).stage, 'waiting');
  });

  it('keeps an Off chosen while a round is searching', async () => {
    mock.method(BackfillSonarr.prototype, 'getReleases', async () => {
      await catchNew.setMode(0, SERIES.id, 'off', SERIES.title);
      return [];
    });
    // Once for a new show, once for one it already follows.
    await catchNew.look(now);
    assert.equal((await catchNew.stateOf(0, SERIES.id)).mode, 'off');
    await catchNew.setMode(0, SERIES.id, null);
    await catchNew.look(later(3));
    const state = await catchNew.stateOf(0, SERIES.id);
    assert.equal(state.mode, 'off');
    assert.equal(state.episodes.length, 1);
  });

  it('goes on with Sonarr when there is no agent to hand it to', async () => {
    releases = [release({ rejections: ['Not English'] })];
    agentAnswer = async () => ({ cannot: 'AI is off', later: false });
    await catchNew.look(now);
    assert.equal((await followed()).stage, 'waiting');
    releases = [release({ guid: 'ok', approved: true })];
    await catchNew.look(later(3));
    assert.deepEqual(grabbed, ['ok']);
  });

  it("doesn't grab a release again that went away", async () => {
    releases = [release({ guid: 'bad', approved: true })];
    await catchNew.look(now);
    await catchNew.look(later(2));
    assert.deepEqual(grabbed, ['bad']);
    assert.match(handed[0].why, /tried already/);
  });

  it('leaves a failed download of the agent’s to it until the next day', async () => {
    releases = [release({ rejections: ['Not English'] })];
    await catchNew.look(now);
    const { runId } = await followed();
    await getRepository(AgentRun).update(runId!, { status: 'done' });
    queue = [episode.id];
    await catchNew.look(later(2));
    assert.equal((await followed()).stage, 'downloading');
    queue = [];
    await catchNew.look(later(3));
    const state = await followed();
    assert.equal(state.stage, 'waiting');
    assert.equal(state.nextAt, later(27).toISOString());
    assert.equal(handed.length, 1);
  });

  it('works through a whole season out at once over several rounds', async () => {
    const season = Array.from({ length: 6 }, (_, i) => ({
      ...episode,
      id: 600 + i,
      episodeNumber: i + 1,
    }));
    mock.method(
      BackfillSonarr.prototype,
      'getSeriesEpisodes',
      async () => season
    );
    mock.method(BackfillSonarr.prototype, 'getWanted', async () => ({
      records: season.map((ep) => ({ ...wanted(), ...ep, series: SERIES })),
      complete: true,
    }));
    await catchNew.look(now);
    assert.equal(searches, SEARCHES_PER_SHOW);
    await catchNew.look(new Date(now.getTime() + 15 * 60_000));
    assert.equal(searches, 6);
  });

  it('does nothing while turned off in Settings', async () => {
    const settings = getSettings();
    settings.backfill = {
      ...settings.backfill,
      catchNew: { ...settings.backfill.catchNew, enabled: false },
    };
    await catchNew.tick(now);
    assert.equal(searches, 0);
  });

  it("reports a show's state", async () => {
    await catchNew.setMode(0, SERIES.id, 'on', SERIES.title);
    await catchNew.look(now);
    const state = await catchNew.stateOf(0, SERIES.id);
    assert.equal(state.enabled, true);
    assert.equal(state.mode, 'on');
    assert.equal(state.why, 'On for this show');
    assert.equal(state.episodes[0].label, 'S02E05');
    await catchNew.setMode(0, SERIES.id, null);
    assert.equal((await catchNew.stateOf(0, SERIES.id)).mode, null);
  });
});
