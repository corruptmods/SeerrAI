import { ArchiveOrgAPI, ArchiveUnavailable } from '@server/api/archiveorg';
import { getRepository } from '@server/datasource';
import BackfillCandidate from '@server/entity/BackfillCandidate';
import BackfillJob from '@server/entity/BackfillJob';
import { User } from '@server/entity/User';
import type { ProposedChange } from '@server/lib/agent/changes';
import type { AgentState } from '@server/lib/agent/tools';
import {
  TOOLS,
  offered,
  runTool,
  startApprovedArchiveGrab,
} from '@server/lib/agent/tools';
import { BACKFILL_DEFAULTS, getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import type { FakeArchiveOrg } from '@server/test/fakeArchiveOrg';
import {
  FILM_HASH,
  startFakeArchiveOrg,
  useFakeArchiveOrg,
} from '@server/test/fakeArchiveOrg';
import type { FilmBackfill } from '@server/test/fakeFilmBackfill';
import { stubFilmBackfill } from '@server/test/fakeFilmBackfill';
import assert from 'node:assert/strict';
import {
  after,
  afterEach,
  before,
  beforeEach,
  describe,
  it,
  mock,
} from 'node:test';

setupTestDb();

/*
 * The admin agent and archive.org: searched only when it is on, an item
 * proposed for an admin to approve (with its licence and collection), and
 * started through Backfill only once approved.
 */

let archive: FakeArchiveOrg;
let film: FilmBackfill;

before(async () => {
  archive = await startFakeArchiveOrg();
});

after(() => archive.close());

beforeEach(() => {
  useFakeArchiveOrg(archive);
  film = stubFilmBackfill();
});

afterEach(() => {
  mock.restoreAll();
});

const TITLE = 'movie:0:55';

const stateOf = async (proposed: ProposedChange[] = []) =>
  ({
    run: {
      id: 7,
      trigger: 'ask',
      ask: 'Get Glasswing',
      kind: 'movie',
      serverId: 0,
      arrId: 55,
      title: 'Glasswing',
      memory: {},
      steps: [],
      actions: [],
    },
    user: await getRepository(User).findOneOrFail({ where: { id: 1 } }),
    releases: new Map(),
    files: new Map(),
    series: new Map(),
    movies: new Map(),
    grabsToday: 0,
    bind: () => undefined,
    act: () => undefined,
    ask: () => undefined,
    propose: (change: ProposedChange) => proposed.push(change),
  }) as unknown as AgentState;

describe('Admin agent: archive.org', () => {
  it('is not offered while archive.org is off, and asks nothing of it', async () => {
    getSettings().backfill = {
      ...getSettings().backfill,
      archiveOrg: { ...BACKFILL_DEFAULTS.archiveOrg },
    };
    const state = await stateOf();
    const tool = TOOLS.find((t) => t.name === 'search_archive')!;
    assert.equal(offered(tool, state.run), false);
    const tried = await runTool(state, 'search_archive', { title: TITLE });
    assert.equal(tried.isError, true);
    assert.match(tried.text, /archive\.org is off/);
    assert.deepEqual(archive.asked, []);
  });

  it('finds an item, proposes it, and starts it only once approved', async () => {
    const proposed: ProposedChange[] = [];
    const state = await stateOf(proposed);
    const found = await runTool(state, 'search_archive', { title: TITLE });
    assert.equal(found.isError, false, found.text);
    assert.match(found.text, /1 of 1 archive\.org items usable/);
    assert.match(found.text, /publicdomain\/mark\/1\.0/);
    assert.match(found.text, /confidence high/);
    const ref = found.text.match(/\b(ia\d+):/)![1];

    const asked = await runTool(state, 'archive_grab', {
      title: TITLE,
      item: ref,
      reason: 'Same film, year and running time',
    });
    assert.equal(asked.isError, false, asked.text);
    assert.equal(proposed.length, 1);
    const [change] = proposed;
    assert.equal(change.kind, 'archiveGrab');
    assert.ok(
      change.details.some((d) => /^Licence: http:\/\/creativecommons/.test(d))
    );
    assert.ok(change.details.some((d) => /^Item: .*glasswing_1931$/.test(d)));
    // Proposed is not started.
    assert.equal(await getRepository(BackfillJob).count(), 0);
    assert.equal(film.added.length, 0);

    const said = await startApprovedArchiveGrab(
      state,
      change,
      'AI agent, approved by Admin'
    );
    assert.match(said, /^Started Backfill job #\d+/);
    const job = await getRepository(BackfillJob).findOneOrFail({ where: {} });
    assert.equal(job.agentRunId, 7);
    assert.equal(job.approvedByName, 'AI agent, approved by Admin');
    assert.equal(film.added[0].hash, FILM_HASH);
  });

  it('a proposal survives a search that replaced the find, and the find being gone', async () => {
    const proposed: ProposedChange[] = [];
    const state = await stateOf(proposed);
    const found = await runTool(state, 'search_archive', { title: TITLE });
    const ref = found.text.match(/\b(ia\d+):/)![1];
    await runTool(state, 'archive_grab', {
      title: TITLE,
      item: ref,
      reason: 'Same film, year and running time',
    });
    const [change] = proposed;
    // Searched again: the find is a new row now.
    const again = await runTool(state, 'search_archive', { title: TITLE });
    assert.notEqual(again.text.match(/\b(ia\d+):/)![1], ref);
    // Then gone altogether (a Backfill search replaced it): looked for again.
    await getRepository(BackfillCandidate).clear();
    const said = await startApprovedArchiveGrab(state, change, 'Admin');
    assert.match(said, /^Started Backfill job #\d+/);
    assert.equal(film.added[0].hash, FILM_HASH);
  });

  it('starts nothing when the item is no longer the one shown', async () => {
    const proposed: ProposedChange[] = [];
    const state = await stateOf(proposed);
    const found = await runTool(state, 'search_archive', { title: TITLE });
    const ref = found.text.match(/\b(ia\d+):/)![1];
    await runTool(state, 'archive_grab', {
      title: TITLE,
      item: ref,
      reason: 'Same film',
    });
    const [change] = proposed;
    const shown = change.params.shown as { infoHash: string };
    shown.infoHash = 'f'.repeat(40);
    await assert.rejects(
      startApprovedArchiveGrab(state, change, 'Admin'),
      /no longer offers the item "glasswing_1931"/
    );
    assert.equal(await getRepository(BackfillJob).count(), 0);
  });

  it('says archive.org is resting rather than that it has nothing', async () => {
    mock.method(ArchiveOrgAPI.prototype, 'search', async () => {
      throw new ArchiveUnavailable(
        'archive.org asked to slow down',
        new Date(Date.now() + 30 * 60_000)
      );
    });
    const state = await stateOf();
    const tried = await runTool(state, 'search_archive', { title: TITLE });
    assert.equal(tried.isError, true);
    assert.match(
      tried.text,
      /archive\.org is resting after being busy, until /
    );
    assert.doesNotMatch(tried.text, /has nothing/);
  });

  it('turns down a reference that is not an archive.org find', async () => {
    const state = await stateOf();
    const tried = await runTool(state, 'archive_grab', {
      title: TITLE,
      item: 'ia999',
      reason: 'A guess',
    });
    assert.equal(tried.isError, true);
    assert.match(tried.text, /not an archive\.org item found for this title/);
  });
});
