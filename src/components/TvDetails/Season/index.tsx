import AirDateBadge from '@app/components/AirDateBadge';
import Badge from '@app/components/Common/Badge';
import Button from '@app/components/Common/Button';
import CachedImage from '@app/components/Common/CachedImage';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import StatusBadgeMini from '@app/components/Common/StatusBadgeMini';
import { stageBadge } from '@app/components/DownloadBlock';
import {
  EpisodeSubtitlePanel,
  EpisodeSubtitleTag,
  SeasonMissingBar,
} from '@app/components/Subtitles/EpisodeSubtitles';
import defineMessages from '@app/utils/defineMessages';
import { ArrowDownTrayIcon } from '@heroicons/react/24/outline';
import { MediaStatus } from '@server/constants/media';
import type { EpisodeDownload, SeasonWithEpisodes } from '@server/models/Tv';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.TvDetails.Season', {
  somethingwentwrong: 'Something went wrong while retrieving season data.',
  noepisodes: 'Episode list unavailable.',
  request: 'Request',
  requestseason: 'Request Season',
  requested: 'Requested',
  missing:
    '{count, plural, one {# episode is} other {# episodes are}} not in the library yet.',
  unknown:
    'Some of this season is in the library. Which episodes will show here once Sonarr lists their files.',
});

/** Download stage and progress for an incoming episode. */
const DownloadPill = ({ download }: { download: EpisodeDownload }) => {
  const intl = useIntl();
  const { label, badgeType } = stageBadge(intl, download.stage);
  const done =
    download.size > 0
      ? Math.min(1, Math.max(0, 1 - download.sizeLeft / download.size))
      : 0;
  return (
    <Badge badgeType={badgeType}>
      {download.stage === 'downloading' || download.stage === 'stalled'
        ? `${label} · ${intl.formatNumber(Math.floor(done * 100) / 100, {
            style: 'percent',
          })}`
        : label}
    </Badge>
  );
};

type SeasonProps = {
  seasonNumber: number;
  tvId: number;
  /** Set when the whole season can be requested. */
  onRequestSeason?: () => void;
  /** Set when the user may request; offered per episode that needs it. */
  onRequestEpisode?: (episodeNumber: number) => void;
};

const Season = ({
  seasonNumber,
  tvId,
  onRequestSeason,
  onRequestEpisode,
}: SeasonProps) => {
  const intl = useIntl();
  const { data, error } = useSWR<SeasonWithEpisodes>(
    `/api/v1/tv/${tvId}/season/${seasonNumber}`,
    {
      // Poll while anything is downloading so progress shows live.
      refreshInterval: (latest) =>
        latest?.episodesUnknown ||
        latest?.episodes.some(
          (episode) =>
            episode.download || (episode.requested && !episode.available)
        )
          ? 15_000
          : 0,
    }
  );
  // Episode number with its subtitle panel open.
  const [subtitlesOpen, setSubtitlesOpen] = useState<number | null>(null);

  if (!data && !error) {
    return <LoadingSpinner />;
  }

  if (!data) {
    return <div>{intl.formatMessage(messages.somethingwentwrong)}</div>;
  }

  // Not offered while it isn't known which episodes are there.
  const needsRequest = (episode: SeasonWithEpisodes['episodes'][number]) =>
    !data.episodesUnknown && !episode.available && !episode.requested;
  const missing = data.episodes.filter(needsRequest).length;

  return (
    <div className="flex flex-col justify-center divide-y divide-subtle">
      <SeasonMissingBar tvId={tvId} seasonNumber={seasonNumber} />
      {data.episodesUnknown && (
        <p className="py-4 text-sm text-muted">
          {intl.formatMessage(messages.unknown)}
        </p>
      )}
      {onRequestSeason && missing > 0 && (
        <div className="flex flex-col items-start justify-between gap-2 py-4 sm:flex-row sm:items-center">
          <p className="text-sm text-muted">
            {intl.formatMessage(messages.missing, { count: missing })}
          </p>
          <Button
            buttonType="primary"
            buttonSize="sm"
            onClick={onRequestSeason}
          >
            <ArrowDownTrayIcon />
            <span>{intl.formatMessage(messages.requestseason)}</span>
          </Button>
        </div>
      )}
      {data.episodes.length === 0 ? (
        <p>{intl.formatMessage(messages.noepisodes)}</p>
      ) : (
        data.episodes
          .slice()
          .reverse()
          .map((episode) => {
            return (
              <div
                className="py-4"
                key={`season-${seasonNumber}-episode-${episode.episodeNumber}`}
              >
                <div className="space-y-4 flex flex-col xl:space-y-4 xl:space-x-4 xl:flex-row">
                  <div className="flex-1">
                    <div className="space-y-2 flex flex-col xl:space-y-0 xl:space-x-2 xl:flex-row xl:items-center">
                      <h3 className="text-lg">
                        {episode.episodeNumber} - {episode.name}
                      </h3>
                      {episode.airDate && (
                        <AirDateBadge airDate={episode.airDate} />
                      )}
                      {(episode.available || episode.available4k) && (
                        <div className="space-x-2 flex items-center">
                          {episode.available && (
                            <StatusBadgeMini status={MediaStatus.AVAILABLE} />
                          )}
                          {episode.available4k && (
                            <StatusBadgeMini
                              status={MediaStatus.AVAILABLE}
                              is4k
                            />
                          )}
                        </div>
                      )}
                      {episode.download && !episode.available ? (
                        <div className="flex items-center">
                          <DownloadPill download={episode.download} />
                        </div>
                      ) : (
                        episode.requested &&
                        !episode.available &&
                        !data.episodesUnknown && (
                          <div className="flex items-center">
                            <Badge badgeType="primary">
                              {intl.formatMessage(messages.requested)}
                            </Badge>
                          </div>
                        )
                      )}
                      <EpisodeSubtitleTag
                        tvId={tvId}
                        seasonNumber={seasonNumber}
                        episodeNumber={episode.episodeNumber}
                        open={subtitlesOpen === episode.episodeNumber}
                        onToggle={() =>
                          setSubtitlesOpen(
                            subtitlesOpen === episode.episodeNumber
                              ? null
                              : episode.episodeNumber
                          )
                        }
                      />
                      {onRequestEpisode && needsRequest(episode) && (
                        <div className="flex items-center xl:ml-auto">
                          <Button
                            buttonType="primary"
                            buttonSize="sm"
                            onClick={() =>
                              onRequestEpisode(episode.episodeNumber)
                            }
                          >
                            <ArrowDownTrayIcon />
                            <span>{intl.formatMessage(messages.request)}</span>
                          </Button>
                        </div>
                      )}
                    </div>
                    {episode.overview && <p>{episode.overview}</p>}
                  </div>
                  {episode.stillPath && (
                    <div className="relative aspect-video xl:h-32">
                      <CachedImage
                        type="tmdb"
                        className="rounded-lg object-contain"
                        src={episode.stillPath}
                        alt=""
                        fill
                      />
                    </div>
                  )}
                </div>
                {/* Spans the whole episode row, still included. */}
                {subtitlesOpen === episode.episodeNumber && (
                  <EpisodeSubtitlePanel
                    tvId={tvId}
                    seasonNumber={seasonNumber}
                    episodeNumber={episode.episodeNumber}
                    title={episode.name}
                  />
                )}
              </div>
            );
          })
      )}
    </div>
  );
};

export default Season;
