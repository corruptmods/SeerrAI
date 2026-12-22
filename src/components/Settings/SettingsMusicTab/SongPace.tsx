import {
  SettingsGroup,
  SettingsMore,
  SettingsRow,
} from '@app/components/Common/SettingsCards';
import defineMessages from '@app/utils/defineMessages';
import { FormattedRelativeTime, useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.Settings.SettingsMusicTab', {
  pace: 'How Fast Songs Move',
  paceDescription:
    'The limits that keep your indexers, MusicBrainz and download client from being flooded, and how much of each is in use now.',
  matching: 'Matching playlist songs',
  matchingLimit:
    '{perPass} at a time, one batch after another, until none are left',
  matchingNow: '{count} waiting',
  matchingRetry:
    'Songs that matched nothing are tried again after {days} days.',
  singles: 'Searching for singles in Lidarr',
  singlesLimit: 'Up to {count} a minute',
  singlesNow:
    'If Lidarr finds nothing for a song’s single, the song is taken from an album.',
  albums: 'Searching albums for songs',
  albumsLimit:
    'Opens the best {open} releases, and up to {packs} discographies when no release names the album',
  albumsNow: '{searching} searching, {later} waiting to search again',
  albumsNext: 'Next search again {when}',
  albumsAgain:
    'After a search finds nothing, it waits {hours} hours before the next one. Then the songs are given up on.',
  downloads: 'Song downloads',
  downloadsLimit:
    '{slots} at once, Backfill’s limit for music downloads (Settings → Backfill)',
  downloadsNow:
    '{downloading} downloading, {waiting} waiting for a slot, {importing} importing',
  soulseek: 'Soulseek',
  soulseekLimit:
    'Searches up to {songs} songs of an album and tries {sharers} sharers before skipping Soulseek',
  soulseekOff: 'Not set up (Settings → Services)',
  limit: 'Limit',
});

interface Pace {
  matching: { perPass: number; waiting: number; unmatchedRetryDays: number };
  singles: { searchesPerMinute: number };
  albums: {
    searching: number;
    waitingToSearchAgain: number;
    nextSearchAt: string | null;
    searchAgainHours: number[];
    releasesOpened: number;
    packsRead: number;
  };
  downloads: {
    slots: number;
    downloading: number;
    waitingForSlot: number;
    importing: number;
  };
  soulseek: { on: boolean; songsSearched: number; sharersTried: number };
}

const Row = ({
  title,
  limit,
  now,
  note,
}: {
  title: string;
  limit: string;
  now?: React.ReactNode;
  note?: string;
}) => {
  const intl = useIntl();
  // With nothing in use to show, the limit is the row.
  if (now === undefined && !note) {
    return <SettingsRow title={title} description={limit} />;
  }
  return (
    <SettingsMore title={title} description={now ?? limit}>
      {now !== undefined && (
        <SettingsRow
          title={intl.formatMessage(messages.limit)}
          description={limit}
        />
      )}
      {note && (
        <p className="px-4 py-3 text-[0.8125rem] text-muted sm:px-[1.125rem]">
          {note}
        </p>
      )}
    </SettingsMore>
  );
};

/**
 * Settings → Music: each limit songs are held to, beside how much of it is
 * in use, refreshed while the page is open.
 */
const SongPace = () => {
  const intl = useIntl();
  const { data } = useSWR<Pace>('/api/v1/settings/music/pace', {
    refreshInterval: 30_000,
  });
  if (!data) return null;
  const { matching, singles, albums, downloads, soulseek } = data;
  const next = albums.nextSearchAt
    ? Math.round(
        (new Date(albums.nextSearchAt).getTime() - Date.now()) / 60_000
      )
    : null;

  return (
    <SettingsGroup
      title={intl.formatMessage(messages.pace)}
      description={intl.formatMessage(messages.paceDescription)}
    >
      <Row
        title={intl.formatMessage(messages.matching)}
        limit={intl.formatMessage(messages.matchingLimit, {
          perPass: matching.perPass,
        })}
        now={intl.formatMessage(messages.matchingNow, {
          count: matching.waiting,
        })}
        note={intl.formatMessage(messages.matchingRetry, {
          days: matching.unmatchedRetryDays,
        })}
      />
      <Row
        title={intl.formatMessage(messages.singles)}
        limit={intl.formatMessage(messages.singlesLimit, {
          count: singles.searchesPerMinute,
        })}
        note={intl.formatMessage(messages.singlesNow)}
      />
      <Row
        title={intl.formatMessage(messages.albums)}
        limit={intl.formatMessage(messages.albumsLimit, {
          open: albums.releasesOpened,
          packs: albums.packsRead,
        })}
        now={
          <>
            {intl.formatMessage(messages.albumsNow, {
              searching: albums.searching,
              later: albums.waitingToSearchAgain,
            })}
            {next !== null && (
              <span className="block">
                {intl.formatMessage(messages.albumsNext, {
                  when:
                    next < 60 ? (
                      <FormattedRelativeTime
                        value={Math.max(1, next)}
                        unit="minute"
                      />
                    ) : (
                      <FormattedRelativeTime
                        value={Math.round(next / 60)}
                        unit="hour"
                      />
                    ),
                })}
              </span>
            )}
          </>
        }
        note={intl.formatMessage(messages.albumsAgain, {
          hours: intl.formatList(albums.searchAgainHours.map(String), {
            type: 'conjunction',
          }),
        })}
      />
      <Row
        title={intl.formatMessage(messages.downloads)}
        limit={intl.formatMessage(messages.downloadsLimit, {
          slots: downloads.slots,
        })}
        now={intl.formatMessage(messages.downloadsNow, {
          downloading: downloads.downloading,
          waiting: downloads.waitingForSlot,
          importing: downloads.importing,
        })}
      />
      <Row
        title={intl.formatMessage(messages.soulseek)}
        limit={
          soulseek.on
            ? intl.formatMessage(messages.soulseekLimit, {
                songs: soulseek.songsSearched,
                sharers: soulseek.sharersTried,
              })
            : intl.formatMessage(messages.soulseekOff)
        }
      />
    </SettingsGroup>
  );
};

export default SongPace;
