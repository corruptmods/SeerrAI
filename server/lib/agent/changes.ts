import type { TitleRef } from '@server/lib/agent/tools';
import type { ArrEpisode, ArrHistoryRecord } from '@server/lib/autofix/arr';
import { FixRadarr, FixSonarr } from '@server/lib/autofix/arr';
import type { SeasonOutcome, SeasonPlan } from '@server/lib/autofix/season';
import {
  approvedFrom,
  approvedOf,
  carryOutSeason,
  planDetails,
  planHeadline,
  planSeason,
} from '@server/lib/autofix/season';
import {
  GROUP_NAME,
  blockedGroups,
  setGroupBlocked,
} from '@server/lib/blockedGroups';
import { getSettings } from '@server/lib/settings';
import { uniqBy } from 'lodash';

/*
 * Changes the admin agent can propose and only an admin can approve: block
 * or unblock a release group, mark a download failed, delete a title's
 * files, change its quality profile, replace a whole season. (Replacing
 * chosen files goes through grab with replace: true, also approved first.)
 *
 * A proposal is checked and described against Radarr or Sonarr when made,
 * so the admin sees exactly what will happen, and checked again on
 * approval against their state by then.
 */

export type ChangeKind =
  | 'replace'
  /** A grab outside Sonarr's or Radarr's size limits, also via grab. */
  | 'oversizeGrab'
  /** An archive.org item, via archive_grab. */
  | 'archiveGrab'
  | 'blockGroup'
  | 'unblockGroup'
  | 'markFailed'
  | 'deleteFiles'
  | 'changeProfile'
  | 'replaceSeason';

/** One proposed change: what it does, in words, and how to do it. */
export interface ProposedChange {
  kind: ChangeKind;
  /** One line: "Delete the file of Hollow Signal (2026)". */
  headline: string;
  /** Exactly what happens, line by line. */
  details: string[];
  title?: TitleRef;
  params: Record<string, unknown>;
}

/** Changes on a run awaiting an admin's decision. */
export interface Proposal {
  id: string;
  at: string;
  changes: ProposedChange[];
}

export class ChangeError extends Error {}

const GB = 1024 ** 3;
const size = (bytes?: number) =>
  bytes
    ? `${(bytes / GB).toFixed(bytes < 10 * GB ? 1 : 0)} GB`
    : 'unknown size';
const label = (season: number, episode: number) =>
  `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;

const radarrOf = (title: TitleRef) => {
  const server = getSettings().radarr.find((s) => s.id === title.serverId);
  if (!server) throw new ChangeError('That Radarr server is no longer set up.');
  return FixRadarr.forServer(server);
};

const sonarrOf = (title: TitleRef) => {
  const server = getSettings().sonarr.find((s) => s.id === title.serverId);
  if (!server) throw new ChangeError('That Sonarr server is no longer set up.');
  return FixSonarr.forServer(server);
};

/** Where Radarr or Sonarr puts a deleted file, in words. */
const whereDeletedGo = async (api: FixRadarr | FixSonarr, app: string) => {
  const bin = await api.extras.recycleBin().catch(() => null);
  return bin
    ? `${app} moves it to its recycle bin (${bin}).`
    : bin === ''
      ? `${app} has no recycle bin, so it is gone for good.`
      : `It goes to ${app}'s recycle bin if one is set; otherwise it is gone for good.`;
};

// ---- describing ------------------------------------------------------------

export interface ChangeInput {
  kind: Exclude<
    ChangeKind,
    'replace' | 'oversizeGrab' | 'archiveGrab' | 'replaceSeason'
  >;
  title?: TitleRef;
  name?: string;
  group?: string;
  season?: number;
  episodes?: number[];
  profile?: string;
  unmonitor?: boolean;
  search?: boolean;
  reason: string;
}

const describeGroup = async (
  input: ChangeInput,
  blocked: boolean
): Promise<ProposedChange> => {
  const group = (input.group ?? '').trim();
  if (!GROUP_NAME.test(group)) {
    throw new ChangeError(
      'Give the release group as it appears in release names, like FLUX.'
    );
  }
  const already = blockedGroups().some(
    (g) => g.toLowerCase() === group.toLowerCase()
  );
  if (blocked && already) throw new ChangeError(`${group} is already blocked.`);
  if (!blocked && !already) throw new ChangeError(`${group} is not blocked.`);
  const details = blocked
    ? [
        `Backfill and the admin agent pass over ${group}'s releases.`,
        `Radarr and Sonarr reject them too: the custom format "Seerr AI: blocked release groups" matches them, and every quality profile scores it too low to accept.`,
        `A file already on disk from ${group} then counts as below the profile, so Radarr or Sonarr takes the next acceptable release as an upgrade, and replaces the file only once that one has imported.`,
      ]
    : [
        `Backfill, the admin agent, Radarr and Sonarr accept ${group}'s releases again.`,
      ];
  return {
    kind: blocked ? 'blockGroup' : 'unblockGroup',
    headline: `${blocked ? 'Block' : 'Unblock'} the release group ${group}`,
    details: [...details, `Why: ${input.reason}`],
    params: { group },
  };
};

/** The title's most recent grab. */
const lastGrab = (history: ArrHistoryRecord[]) =>
  history.find((h) => h.eventType === 'grabbed');

/** Whether a Radarr or Sonarr queue item is a download of this title. */
const queuedFor = (item: object, title: TitleRef): boolean =>
  title.kind === 'movie'
    ? (item as { movieId?: number }).movieId === title.arrId
    : (item as { seriesId?: number }).seriesId === title.arrId;

/**
 * One queue record per download: Sonarr lists a season pack once for each
 * episode, and removing one of those removes the download.
 */
const downloadsOf = <T extends { id: number; downloadId?: string }>(
  records: T[]
): T[] => uniqBy(records, (q) => q.downloadId || q.id);

const describeFailed = async (input: ChangeInput): Promise<ProposedChange> => {
  const title = needTitle(input);
  const name = input.name ?? 'the title';
  if (title.kind === 'movie') {
    const api = radarrOf(title);
    const queued = (await api.getQueue()).filter((q) => queuedFor(q, title));
    if (queued.length) {
      return {
        kind: 'markFailed',
        headline: `Mark the download of ${name} failed`,
        title,
        details: [
          ...queued.map(
            (q) =>
              `Removes "${q.title}" from ${q.downloadClient || 'the download client'} with what it downloaded, and blocklists that release.`
          ),
          'Radarr then searches for another.',
          `Why: ${input.reason}`,
        ],
        params: { queueIds: queued.map((q) => q.id) },
      };
    }
    const grab = lastGrab(await api.history(title.arrId));
    if (!grab)
      throw new ChangeError(
        `${name} has nothing downloading and no grab to mark failed.`
      );
    return {
      kind: 'markFailed',
      headline: `Mark the last grab of ${name} failed`,
      title,
      details: [
        `Blocklists "${grab.sourceTitle}", so Radarr never grabs it again, and searches for another.`,
        'The file on disk stays; a release Radarr takes later replaces it only once it has imported.',
        `Why: ${input.reason}`,
      ],
      params: { historyId: grab.id },
    };
  }
  const api = sonarrOf(title);
  const queued = downloadsOf(
    (await api.getQueue()).filter((q) => queuedFor(q, title))
  );
  if (!queued.length) {
    throw new ChangeError(
      `${name} has nothing downloading in Sonarr to mark failed.`
    );
  }
  return {
    kind: 'markFailed',
    headline: `Mark ${queued.length === 1 ? 'the download' : `${queued.length} downloads`} of ${name} failed`,
    title,
    details: [
      ...queued.map(
        (q) =>
          `Removes "${q.title}" from ${q.downloadClient || 'the download client'} with what it downloaded, and blocklists that release.`
      ),
      'Sonarr then searches for another.',
      `Why: ${input.reason}`,
    ],
    params: { queueIds: queued.map((q) => q.id) },
  };
};

/** The episodes a change covers: a season, some of its episodes, or all. */
const episodesFor = (all: ArrEpisode[], input: ChangeInput): ArrEpisode[] =>
  all.filter(
    (ep) =>
      (input.season === undefined || ep.seasonNumber === input.season) &&
      (!input.episodes?.length || input.episodes.includes(ep.episodeNumber))
  );

const describeDelete = async (input: ChangeInput): Promise<ProposedChange> => {
  const title = needTitle(input);
  const name = input.name ?? 'the title';
  const unmonitor = !!input.unmonitor;
  if (title.kind === 'movie') {
    const api = radarrOf(title);
    const movie = await api.movieDetail(title.arrId);
    if (!movie.hasFile || !movie.movieFile) {
      throw new ChangeError(`${movie.title} has no file to delete.`);
    }
    return {
      kind: 'deleteFiles',
      headline: `Delete the file of ${movie.title}`,
      title,
      details: [
        `Deletes "${movie.movieFile.relativePath ?? 'its file'}" (${size(movie.movieFile.size)}).`,
        await whereDeletedGo(api, 'Radarr'),
        unmonitor
          ? 'Radarr stops looking for the movie.'
          : movie.monitored === false
            ? 'Radarr is not looking for the movie, so it stays without a file.'
            : 'Radarr still looks for the movie and will download it again.',
        `Why: ${input.reason}`,
      ],
      params: { fileIds: [movie.movieFile.id], unmonitor },
    };
  }
  if (input.season === undefined && input.episodes?.length) {
    throw new ChangeError('Give the season the episodes are in.');
  }
  const api = sonarrOf(title);
  const all = await api.episodes(title.arrId);
  const chosen = episodesFor(all, input).filter(
    (ep) => ep.hasFile && ep.episodeFileId
  );
  if (!chosen.length) {
    throw new ChangeError(`${name} has no files there to delete.`);
  }
  const fileIds = [...new Set(chosen.map((ep) => ep.episodeFileId))];
  const files = await Promise.all(fileIds.map((id) => api.episodeFile(id)));
  const bytes = files.reduce((n, f) => n + (f?.size ?? 0), 0);
  // A file can hold episodes nobody named; they go with it.
  const alongside = all.filter(
    (ep) => fileIds.includes(ep.episodeFileId) && !chosen.includes(ep)
  );
  const what =
    input.season === undefined
      ? 'every episode'
      : input.episodes?.length
        ? chosen
            .map((ep) => label(ep.seasonNumber, ep.episodeNumber))
            .join(', ')
        : `season ${input.season}`;
  return {
    kind: 'deleteFiles',
    headline: `Delete ${fileIds.length === 1 ? 'the file' : `${fileIds.length} files`} of ${name} (${what})`,
    title,
    details: [
      `Deletes ${fileIds.length === 1 ? 'one file' : `${fileIds.length} files`}, ${size(bytes)}, for ${chosen.length === 1 ? '1 episode' : `${chosen.length} episodes`}${
        files.length <= 4
          ? `: ${files.map((f) => `"${f?.relativePath ?? '?'}"`).join(', ')}`
          : ''
      }.`,
      ...(alongside.length
        ? [
            `Also deletes ${alongside
              .map((ep) => label(ep.seasonNumber, ep.episodeNumber))
              .join(
                ', '
              )}, in the same ${fileIds.length === 1 ? 'file' : 'files'}.`,
          ]
        : []),
      await whereDeletedGo(api, 'Sonarr'),
      unmonitor
        ? 'Sonarr stops looking for those episodes.'
        : 'Sonarr still looks for those episodes and will download them again.',
      `Why: ${input.reason}`,
    ],
    params: {
      fileIds,
      episodeIds: chosen.map((ep) => ep.id),
      unmonitor,
    },
  };
};

const describeProfile = async (input: ChangeInput): Promise<ProposedChange> => {
  const title = needTitle(input);
  const wanted = (input.profile ?? '').trim().toLowerCase();
  const api = title.kind === 'movie' ? radarrOf(title) : sonarrOf(title);
  const profiles = await api.extras.qualityProfiles();
  const profile = profiles.find((p) => p.name.toLowerCase() === wanted);
  if (!profile) {
    throw new ChangeError(
      `There is no quality profile called "${input.profile}". There are: ${profiles.map((p) => p.name).join(', ')}.`
    );
  }
  const currentId =
    title.kind === 'movie'
      ? (await (api as FixRadarr).movieDetail(title.arrId)).qualityProfileId
      : (await (api as FixSonarr).getSeriesById(title.arrId)).qualityProfileId;
  const current = profiles.find((p) => p.id === currentId);
  if (currentId === profile.id) {
    throw new ChangeError(
      `${input.name ?? 'It'} already uses ${profile.name}.`
    );
  }
  const app = title.kind === 'movie' ? 'Radarr' : 'Sonarr';
  return {
    kind: 'changeProfile',
    headline: `Move ${input.name ?? 'the title'} to the ${profile.name} profile`,
    title,
    details: [
      `${app} moves it from ${current?.name ?? 'its profile'} to ${profile.name}; files already there that ${profile.name} would not choose may be upgraded.`,
      input.search
        ? `${app} then searches for it.`
        : `${app} does not search now; it looks again as usual.`,
      `Why: ${input.reason}`,
    ],
    params: {
      profileId: profile.id,
      profileName: profile.name,
      search: !!input.search,
    },
  };
};

const needTitle = (input: ChangeInput): TitleRef => {
  if (!input.title) throw new ChangeError('Give the title reference.');
  return input.title;
};

/** Describes a change, or throws why it cannot be made. */
export const describeChange = (input: ChangeInput): Promise<ProposedChange> => {
  switch (input.kind) {
    case 'blockGroup':
      return describeGroup(input, true);
    case 'unblockGroup':
      return describeGroup(input, false);
    case 'markFailed':
      return describeFailed(input);
    case 'deleteFiles':
      return describeDelete(input);
    case 'changeProfile':
      return describeProfile(input);
  }
};

// ---- a whole season ----------------------------------------------------------

/**
 * A proposal to replace every file of a season: the release to grab, then
 * the old downloads marked failed, then the files removed. Kept with the
 * releases shown, which are the only ones taken on approval.
 */
export const seasonChange = (
  plan: SeasonPlan,
  title: TitleRef,
  reason?: string
): ProposedChange => ({
  kind: 'replaceSeason',
  headline: planHeadline(plan),
  title,
  details: [...planDetails(plan), ...(reason ? [`Why: ${reason}`] : [])],
  params: { season: plan.seasonNumber, ...approvedOf(plan) },
});

/** A season's replacement, or why there is none. */
export const describeSeasonReplace = async (
  title: TitleRef,
  season: number,
  reason: string
): Promise<ProposedChange> => {
  if (title.kind !== 'series') {
    throw new ChangeError('Only a series has seasons to replace.');
  }
  const plan = await planSeason(sonarrOf(title), title.arrId, season);
  if ('nothing' in plan) throw new ChangeError(plan.nothing);
  return seasonChange(plan, title, reason);
};

/**
 * Replaces an approved season. Searches again (Sonarr only grabs from a
 * recent search) and takes only the releases shown; nothing is grabbed or
 * removed if any of them is gone.
 */
export const applySeasonChange = async (
  change: ProposedChange
): Promise<SeasonOutcome> => {
  const title = change.title;
  const season = Number(change.params.season);
  if (!title || !Number.isInteger(season)) {
    throw new ChangeError('Nothing to replace.');
  }
  const approved = approvedFrom(change.params);
  if (!approved) {
    return {
      ok: false,
      message:
        'This approval does not name the releases to take, so nothing was grabbed or removed. Ask for the season to be replaced again.',
      episodeIds: [],
    };
  }
  const api = sonarrOf(title);
  const plan = await planSeason(api, title.arrId, season, approved);
  if ('nothing' in plan) {
    return { ok: false, message: plan.nothing, episodeIds: [] };
  }
  return carryOutSeason(api, plan);
};

// ---- applying --------------------------------------------------------------

const ids = (value: unknown): number[] =>
  Array.isArray(value)
    ? value.filter((v): v is number => Number.isInteger(v))
    : [];

/**
 * Applies an approved change and says what came of it. Replacing chosen
 * files is done by the agent's grab instead.
 */
export const applyChange = async (change: ProposedChange): Promise<string> => {
  const params = change.params;
  switch (change.kind) {
    case 'blockGroup':
    case 'unblockGroup': {
      const group = String(params.group ?? '');
      const { problems } = await setGroupBlocked(
        group,
        change.kind === 'blockGroup'
      );
      const done = `${change.kind === 'blockGroup' ? 'Blocked' : 'Unblocked'} ${group}.`;
      return problems.length
        ? `${done} Not every server took it: ${problems.join(' ')}`
        : `${done} Radarr and Sonarr are updated.`;
    }
    case 'markFailed': {
      const title = change.title!;
      const api = title.kind === 'movie' ? radarrOf(title) : sonarrOf(title);
      const queueIds = ids(params.queueIds);
      if (queueIds.length) {
        // Only the title's own downloads, as when it was proposed.
        const still = (await api.getQueue()).filter((q) => queuedFor(q, title));
        const gone = queueIds.filter((id) => !still.some((q) => q.id === id));
        const left = downloadsOf(still.filter((q) => queueIds.includes(q.id)));
        if (!left.length) {
          return 'Nothing was marked: it had already left the queue (finished, or removed).';
        }
        for (const { id } of left) await api.extras.removeFromQueue(id);
        return `Marked failed and blocklisted ${left.length === 1 ? 'the download' : `${left.length} downloads`}${
          gone.length ? `; ${gone.length} had already left the queue` : ''
        }. ${title.kind === 'movie' ? 'Radarr' : 'Sonarr'} searches for another.`;
      }
      const historyId = Number(params.historyId);
      if (!Number.isInteger(historyId))
        throw new ChangeError('Nothing to mark failed.');
      await api.extras.markFailed(historyId);
      return 'Marked the grab failed: its release is blocklisted, and Radarr searches for another.';
    }
    case 'deleteFiles': {
      const title = change.title!;
      const fileIds = ids(params.fileIds);
      if (title.kind === 'movie') {
        const api = radarrOf(title);
        const movie = await api.movieDetail(title.arrId);
        // Only the file that was shown; a newer one is never deleted.
        if (!movie.movieFile || !fileIds.includes(movie.movieFile.id)) {
          throw new ChangeError(
            'The file has changed since this was proposed; nothing was deleted.'
          );
        }
        await api.deleteMovieFile(movie.movieFile.id);
        if (params.unmonitor) await api.setMonitored(title.arrId, false);
        return `Deleted the file of ${movie.title}${params.unmonitor ? ', and Radarr stopped looking for it' : ''}.`;
      }
      const api = sonarrOf(title);
      const episodeIds = ids(params.episodeIds);
      const current = new Set(
        (await api.episodes(title.arrId))
          .filter((ep) => episodeIds.includes(ep.id) && ep.hasFile)
          .map((ep) => ep.episodeFileId)
      );
      const deletable = fileIds.filter((id) => current.has(id));
      for (const id of deletable) await api.deleteEpisodeFile(id);
      if (params.unmonitor) await api.setEpisodeMonitoring(episodeIds, false);
      return `Deleted ${deletable.length} file${deletable.length === 1 ? '' : 's'}${
        deletable.length < fileIds.length
          ? ` (${fileIds.length - deletable.length} had changed since and ${
              fileIds.length - deletable.length === 1 ? 'was' : 'were'
            } left alone)`
          : ''
      }${params.unmonitor ? ', and Sonarr stopped looking for those episodes' : ''}.`;
    }
    case 'changeProfile': {
      const title = change.title!;
      const profileId = Number(params.profileId);
      if (title.kind === 'movie') {
        const api = radarrOf(title);
        await api.editMovie(title.arrId, { qualityProfileId: profileId });
        if (params.search) await api.searchMovie(title.arrId);
      } else {
        const api = sonarrOf(title);
        await api.editSeries(title.arrId, { qualityProfileId: profileId });
        if (params.search) {
          // Every monitored episode, with a file or not: the new profile may
          // want better.
          const wanted = (await api.episodes(title.arrId)).filter(
            (ep) => ep.monitored && ep.seasonNumber > 0
          );
          if (wanted.length) {
            await api.searchEpisodes(wanted.map((ep) => ep.id));
          }
        }
      }
      return `Moved it to ${String(params.profileName)}${params.search ? ' and started a search' : ''}.`;
    }
    case 'replace':
    case 'oversizeGrab':
    case 'archiveGrab':
      throw new ChangeError('Downloading is done by the agent’s grab.');
    case 'replaceSeason': {
      const outcome = await applySeasonChange(change);
      if (!outcome.ok) throw new ChangeError(outcome.message);
      return outcome.message;
    }
  }
};
