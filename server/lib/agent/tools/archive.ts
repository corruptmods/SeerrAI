import { getRepository } from '@server/datasource';
import BackfillCandidate from '@server/entity/BackfillCandidate';
import type { ProposedChange } from '@server/lib/agent/changes';
import { sizeOf } from '@server/lib/agent/rules';
import type { AgentState, AgentTool } from '@server/lib/agent/tools/base';
import {
  ToolError,
  adminPresent,
  readTitleRef,
} from '@server/lib/agent/tools/base';
import { nameOf } from '@server/lib/agent/tools/titles';
import {
  ARCHIVE_INDEXER_ID,
  archiveGuid,
  archiveIdOf,
  archiveSearches,
} from '@server/lib/backfill/archive';
import backfill from '@server/lib/backfill/engine';
import { baseName } from '@server/lib/backfill/naming';
import { selectEntries } from '@server/lib/backfill/plan';
import { getSettings } from '@server/lib/settings';
import { z } from 'zod';

/*
 * archive.org for the admin agent: search it for a title (only when it is
 * on in Settings → Backfill), and propose one of its items for an admin to
 * approve. Nothing is downloaded before they do; on approval it goes
 * through Backfill like any approved find.
 */

const OFF =
  'archive.org is off in Settings → Backfill (Internet Archive), so it cannot be searched.';

const appOf = (kind: string) =>
  kind === 'movie' ? 'Radarr' : kind === 'album' ? 'Lidarr' : 'Sonarr';

/** A find's reference for the model: "ia12". */
const refOf = (candidate: { id: number }) => `ia${candidate.id}`;

const lineOf = (c: BackfillCandidate): string => {
  const find = c.summary?.archive;
  const head = `${refOf(c)}: "${c.title}"`;
  if (c.status !== 'ready' || !find || !c.summary) {
    return `${head}: not usable${c.reason ? ` (${c.reason})` : ''}`;
  }
  const used = c.plan.filter(
    (e) => e.action === 'fill' || e.action === 'upgrade'
  );
  return [
    `${head}: ${used.length} file${used.length === 1 ? '' : 's'} to take, ${sizeOf(
      used.reduce((n, e) => n + e.size, 0)
    )}${find.resolution ? `, ${find.resolution}` : ''}${
      find.format ? `, ${find.format}` : ''
    }; ${c.summary.quality ?? 'unknown quality'}; confidence ${find.confidence}.`,
    `  Why: ${find.reasons.join('; ')}.`,
    `  Licence: ${find.licence ?? 'none given'}${
      find.rights ? `; rights: ${find.rights}` : ''
    }. Collections: ${find.collections.join(', ') || 'none'}.`,
    ...used
      .slice(0, 12)
      .map(
        (e) =>
          `  ${baseName(e.path)} (${sizeOf(e.size)})${
            e.season !== undefined && e.episode
              ? ` as S${String(e.season).padStart(2, '0')}E${String(e.episode).padStart(2, '0')}`
              : ''
          }`
      ),
  ].join('\n');
};

export const searchArchive: AgentTool = {
  name: 'search_archive',
  unavailable: () => (getSettings().backfill.archiveOrg?.enabled ? null : OFF),
  description:
    'Searches the Internet Archive (archive.org) for a title, as Backfill does when nothing else has it: films, TV episodes and albums others uploaded there, matched strictly (a film by its title, year, IMDb id and running time; episodes named in the file names; an album by its track list and lengths). Use it only after search_releases and search_indexers found nothing usable. Each item found is listed with what it would fill, its licence and collection; propose one with archive_grab for the admin to approve.',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'A title reference.' },
    },
    required: ['title'],
  },
  async run(state, input) {
    const title = readTitleRef(input.title);
    if (!archiveSearches(getSettings().backfill, title.kind)) {
      throw new ToolError(
        `archive.org is not searched for ${
          title.kind === 'movie'
            ? 'films'
            : title.kind === 'album'
              ? 'music'
              : 'series'
        } in Settings → Backfill.`
      );
    }
    const ready = backfill.readiness();
    if (!ready.ready) throw new ToolError(ready.problem ?? 'Backfill is off.');
    const row = await backfill.track(
      title.kind,
      title.serverId,
      title.arrId,
      adminPresent(state.run)
    );
    const found = await backfill.searchArchiveFor(row).catch((e: unknown) => {
      throw new ToolError(e instanceof Error ? e.message : String(e));
    });
    if (!found.length) {
      return 'archive.org has nothing that could be this title (or it could not be searched now).';
    }
    const usable = found.filter((c) => c.status === 'ready');
    return `${usable.length} of ${found.length} archive.org items usable:\n${found
      .map(lineOf)
      .join(
        '\n'
      )}\n${usable.length ? 'Propose the best with archive_grab; nothing downloads before the admin approves it.' : ''}`.trim();
  },
};

const grabInput = z.object({
  title: z.string(),
  item: z.string().regex(/^ia\d+$/),
  reason: z.string().trim().min(3).max(600),
});

/** What a proposal pins down: the item, its torrent and the files shown. */
interface Shown {
  identifier?: string;
  infoHash: string | null;
  files: string[];
}

const filesOf = (plan: { path: string; size: number }[]) =>
  plan.map((e) => `${e.path} | ${e.size}`).sort();

/**
 * The title's find for an archive.org item and torrent. Any search for the
 * title replaces its finds, so it is looked up by what it is, not by row;
 * when gone, the item is searched again (and must come back the same).
 */
const findShown = async (
  rowId: number,
  shown: Shown & { identifier: string },
  research: () => Promise<unknown>
): Promise<BackfillCandidate | null> => {
  const lookUp = () =>
    getRepository(BackfillCandidate).findOne({
      where: {
        seriesId: rowId,
        guid: archiveGuid(shown.identifier),
        indexerId: ARCHIVE_INDEXER_ID,
        ...(shown.infoHash ? { infoHash: shown.infoHash } : {}),
        status: 'ready',
      },
      order: { id: 'DESC' },
    });
  const found = await lookUp();
  if (found) return found;
  await research();
  return lookUp();
};

/** The find a reference names, checked to be this title's and usable. */
const findFor = async (
  state: AgentState,
  args: z.infer<typeof grabInput>,
  shown?: Shown
) => {
  const title = readTitleRef(args.title);
  if (!archiveSearches(getSettings().backfill, title.kind)) {
    throw new ToolError(OFF);
  }
  const row = await backfill.track(
    title.kind,
    title.serverId,
    title.arrId,
    adminPresent(state.run)
  );
  const candidate = shown?.identifier
    ? await findShown(row.id, { ...shown, identifier: shown.identifier }, () =>
        backfill.searchArchiveFor(row).catch((e: unknown) => {
          throw new ToolError(e instanceof Error ? e.message : String(e));
        })
      )
    : await getRepository(BackfillCandidate).findOne({
        where: { id: Number(args.item.slice(2)), seriesId: row.id },
      });
  if (!candidate || !archiveIdOf(candidate)) {
    throw new ToolError(
      shown?.identifier
        ? `archive.org no longer offers the item "${shown.identifier}" as it was shown; nothing was started.`
        : 'That is not an archive.org item found for this title. Use a reference search_archive gave, like ia12.'
    );
  }
  if (candidate.status !== 'ready') {
    throw new ToolError(
      `That item is not waiting for approval (${candidate.status}${
        candidate.reason ? `: ${candidate.reason}` : ''
      }).`
    );
  }
  if (state.grabsToday >= getSettings().backfill.agent.maxGrabsPerDay) {
    throw new ToolError(
      `The limit of ${getSettings().backfill.agent.maxGrabsPerDay} downloads a day is reached. Say what you would grab instead.`
    );
  }
  const plan = selectEntries(candidate.plan, 'missing', true, false);
  if (!plan.length) {
    throw new ToolError('Nothing in that item fills what is missing.');
  }
  const bytes = plan.reduce((n, e) => n + e.size, 0);
  if (bytes > getSettings().backfill.agent.maxSizeGb * 1024 ** 3) {
    throw new ToolError(
      `That is ${sizeOf(bytes)}, over the ${getSettings().backfill.agent.maxSizeGb} GB limit for one download.`
    );
  }
  return { title, row, candidate, plan, bytes };
};

export const archiveGrab: AgentTool = {
  name: 'archive_grab',
  unavailable: () => (getSettings().backfill.archiveOrg?.enabled ? null : OFF),
  description:
    'Proposes downloading an archive.org item search_archive found, for the admin to approve: only the files it would fill are fetched, through Backfill, and imported. The admin sees the item, its licence and collection first; nothing starts before they approve.',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'A title reference.' },
      item: { type: 'string', description: 'Like ia12, from search_archive.' },
      reason: {
        type: 'string',
        description: "Why this item is the title, in the admin's terms.",
      },
    },
    required: ['title', 'item', 'reason'],
  },
  async run(state, input) {
    const args = grabInput.parse(input);
    const { title, candidate, plan, bytes } = await findFor(state, args);
    const name = await nameOf(title);
    const find = candidate.summary!.archive!;
    const change: ProposedChange = {
      kind: 'archiveGrab',
      headline: `Download ${name} from archive.org`,
      title,
      details: [
        `Downloads "${find.title}" from archive.org (${sizeOf(bytes)}, ${
          plan.length === 1 ? '1 file' : `${plan.length} files`
        }${find.resolution ? `, ${find.resolution}` : ''}${
          find.format ? `, ${find.format}` : ''
        }) through Backfill's torrent client, only the files chosen; ${appOf(
          title.kind
        )} imports them.`,
        `Item: ${find.url}`,
        `Licence: ${find.licence ?? 'none given'}${
          find.rights ? `; rights: ${find.rights}` : ''
        }. Collections: ${find.collections.join(', ') || 'none'}.`,
        `Confidence ${find.confidence}: ${find.reasons.join('; ')}.`,
        `Files: ${plan
          .slice(0, 12)
          .map((e) => baseName(e.path))
          .join(
            '; '
          )}${plan.length > 12 ? ` and ${plan.length - 12} more` : ''}.`,
        `Why: ${args.reason}`,
      ],
      params: {
        grab: args,
        shown: {
          identifier: archiveIdOf(candidate) ?? undefined,
          infoHash: candidate.infoHash,
          files: filesOf(plan),
        } satisfies Shown,
      },
    };
    state.bind(title, name);
    state.propose(change);
    return 'Proposed: the admin approves or declines downloading it from archive.org; stop here, and you hear what they decided next.';
  },
};

/**
 * Starts an archive.org download an admin approved, if the item and its
 * files are still the ones shown.
 */
export const startApprovedArchiveGrab = async (
  state: AgentState,
  change: Pick<ProposedChange, 'params'>,
  by: string
): Promise<string> => {
  const args = grabInput.parse(change.params.grab);
  const shown = change.params.shown as Shown | undefined;
  const { title, candidate, plan, bytes } = await findFor(state, args, shown);
  const files = filesOf(plan);
  if (
    shown &&
    (shown.infoHash !== candidate.infoHash ||
      shown.files.length !== files.length ||
      shown.files.some((f, i) => f !== files[i]))
  ) {
    throw new ToolError(
      'The item or its files are not the ones shown when this was approved; nothing was started.'
    );
  }
  const name = await nameOf(title);
  const job = await backfill
    .approve(candidate.id, {
      mode: 'missing',
      by,
      agentRunId: state.run.id,
    })
    .catch((e: unknown) => {
      throw new ToolError(e instanceof Error ? e.message : String(e));
    });
  state.grabsToday += 1;
  state.bind(title, name);
  state.act({
    at: new Date().toISOString(),
    type: 'grab',
    title: name,
    detail: `${plan.length === 1 ? '1 file' : `${plan.length} files`} (${sizeOf(
      bytes
    )}) from archive.org item "${candidate.summary?.archive?.title ?? candidate.title}"`,
    jobId: job.id,
    episodeIds: plan.flatMap((e) => e.episodeIds),
    release: candidate.title,
  });
  return `Started Backfill job #${job.id}: ${plan.length} files from archive.org, ${sizeOf(
    bytes
  )}. Backfill downloads only these files and has ${appOf(
    title.kind
  )} import each.`;
};
