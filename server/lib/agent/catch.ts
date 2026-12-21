import type { AgentRun } from '@server/entity/AgentRun';
import { episodeLabel } from '@server/lib/agent/rules';

/** What Catch New Episodes asked of a run, if it started it. */
export const catchOf = (
  run: Pick<AgentRun, 'memory'>
): { episodes: string[]; why: string } | undefined => {
  const caught = (run.memory as { catchNew?: unknown } | null)?.catchNew as
    { episodes?: unknown; why?: unknown } | undefined;
  return caught && Array.isArray(caught.episodes)
    ? {
        episodes: caught.episodes.map(String),
        why: String(caught.why ?? ''),
      }
    : undefined;
};

/**
 * Whether a run was handed this episode by Catch New Episodes. Sonarr has
 * had its go at it then, so the hours a new episode is otherwise left to
 * Sonarr don't hold the run back. Only for the show it was handed.
 */
export const wasHanded = (
  run: Pick<AgentRun, 'memory' | 'kind' | 'serverId' | 'arrId'>,
  title: { serverId: number; arrId: number },
  ep: { seasonNumber: number; episodeNumber: number }
): boolean =>
  run.kind === 'series' &&
  run.serverId === title.serverId &&
  run.arrId === title.arrId &&
  !!catchOf(run)?.episodes.includes(
    episodeLabel(ep.seasonNumber, ep.episodeNumber)
  );
