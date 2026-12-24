import Button from '@app/components/Common/Button';
import Tooltip from '@app/components/Common/Tooltip';
import useFeature from '@app/hooks/useFeature';
import useToasts from '@app/hooks/useToasts';
import { Permission, useUser } from '@app/hooks/useUser';
import defineMessages from '@app/utils/defineMessages';
import { CalendarDaysIcon, CheckIcon } from '@heroicons/react/24/outline';
import axios from 'axios';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.TvDetails.FutureSeasonsButton', {
  get: 'Get New Seasons',
  getting: 'Getting New Seasons',
  short: 'New Seasons',
  explain:
    'Request each new season as soon as it’s announced, without the seasons already out.',
  explainOn:
    'Season {season} and later seasons are requested as they’re announced. Tap to stop.',
  explainOnFor:
    'Season {season} and later seasons are requested as they’re announced. {names} {count, plural, one {follows} other {follow}} this series. Tap to stop it for everyone.',
  explainOnShared:
    'Season {season} and later seasons are requested as they’re announced. Others follow this series too. Tap to stop yours.',
  explainShared:
    'Someone else follows this series, so season {season} and later seasons are requested as they’re announced.',
  started:
    'Season {season} of {title} and later seasons will be requested as they’re announced.',
  paused: 'New Seasons Paused',
  explainPaused:
    'Paused, so nothing is being requested. Tap to stop following this series.',
  stopped: 'You will no longer get new seasons of {title}.',
  stoppedShared:
    'You no longer follow {title}. New seasons are still requested for the others who follow it.',
  stoppedEveryone:
    'New seasons of {title} will no longer be requested for anyone.',
  failed: 'Something went wrong. Try again.',
});

/** TMDB statuses meaning no more seasons. */
const FINISHED = ['Ended', 'Canceled'];

interface FutureSeasonsButtonProps {
  tmdbId: number;
  title: string;
  /** TMDB status. */
  seriesStatus?: string;
}

export interface FutureSeasonsState {
  following: boolean;
  fromSeason?: number;
  /** Another user follows it, so new seasons arrive anyway. */
  othersFollow?: boolean;
  othersFrom?: number;
  /** Their names; only sent to request managers. */
  others?: string[];
}

/**
 * Follow a series: each unpremiered season is requested once it's announced
 * (at the latest as it premieres), nothing already out. Shows as on for everyone once anyone follows, since
 * seasons arrive for all; request managers can stop it for everyone.
 */
const FutureSeasonsButton = ({
  tmdbId,
  title,
  seriesStatus,
}: FutureSeasonsButtonProps) => {
  const intl = useIntl();
  const { hasPermission } = useUser();
  const { addToast } = useToasts();
  const [busy, setBusy] = useState(false);

  const on = useFeature('newSeasons');
  const canRequest = hasPermission(
    [Permission.REQUEST, Permission.REQUEST_TV],
    {
      type: 'or',
    }
  );
  const manager = hasPermission(Permission.MANAGE_REQUESTS);
  const allowed = on && canRequest;
  const finished = !!seriesStatus && FINISHED.includes(seriesStatus);

  // Fetched even when following isn't allowed, so an existing follower can
  // always stop.
  const { data, mutate } = useSWR<FutureSeasonsState>(
    `/api/v1/tv/${tmdbId}/future-seasons`
  );

  if (
    !data ||
    (!data.following && !(on && data.othersFollow) && (!allowed || finished))
  ) {
    return null;
  }
  const mine = data.following;
  const shared = !!data.othersFollow;
  const followed = mine || shared;
  const paused = mine && !allowed && !shared;
  // Only the follower or a manager can stop someone else's follow.
  const canToggle = !followed || mine || manager;
  const season = Math.min(
    ...[data.fromSeason, data.othersFrom].filter(
      (n): n is number => n !== undefined
    )
  );
  const others = data.others ?? [];

  const toggle = async () => {
    setBusy(true);
    try {
      if (followed && manager) {
        await axios.delete(`/api/v1/tv/${tmdbId}/future-seasons`, {
          params: { everyone: true },
        });
        await mutate({ following: false }, { revalidate: false });
        addToast(intl.formatMessage(messages.stoppedEveryone, { title }), {
          appearance: 'info',
          autoDismiss: true,
        });
      } else if (mine) {
        await axios.delete(`/api/v1/tv/${tmdbId}/future-seasons`);
        await mutate(
          { ...data, following: false, fromSeason: undefined },
          { revalidate: false }
        );
        addToast(
          intl.formatMessage(
            shared ? messages.stoppedShared : messages.stopped,
            {
              title,
            }
          ),
          { appearance: 'info', autoDismiss: true }
        );
      } else {
        const response = await axios.post<FutureSeasonsState>(
          `/api/v1/tv/${tmdbId}/future-seasons`
        );
        await mutate({ ...data, ...response.data }, { revalidate: false });
        addToast(
          intl.formatMessage(messages.started, {
            season: response.data.fromSeason,
            title,
          }),
          { appearance: 'success', autoDismiss: true }
        );
      }
    } catch {
      addToast(intl.formatMessage(messages.failed), {
        appearance: 'error',
        autoDismiss: true,
      });
    } finally {
      setBusy(false);
    }
  };

  const tip = paused
    ? intl.formatMessage(messages.explainPaused)
    : !followed
      ? intl.formatMessage(messages.explain)
      : manager && others.length
        ? intl.formatMessage(messages.explainOnFor, {
            season,
            names: intl.formatList(others, { type: 'conjunction' }),
            count: others.length,
          })
        : !mine
          ? intl.formatMessage(messages.explainShared, { season })
          : shared
            ? intl.formatMessage(messages.explainOnShared, { season })
            : intl.formatMessage(messages.explainOn, { season });

  return (
    <Tooltip content={tip}>
      <Button
        className={`${canToggle ? '' : 'cursor-default'} ${
          followed && !paused
            ? 'border-green-500 bg-success/15 text-success-text hover:border-green-400 hover:bg-success/25 hover:text-success-text active:bg-success/25 active:text-success-text'
            : ''
        }`}
        disabled={busy}
        onClick={canToggle ? toggle : undefined}
        aria-pressed={followed}
        aria-disabled={!canToggle || undefined}
      >
        {followed ? <CheckIcon /> : <CalendarDaysIcon />}
        {paused ? (
          <span>{intl.formatMessage(messages.paused)}</span>
        ) : (
          <>
            {/* Where it has half a row: the tick or calendar says which. */}
            <span className="sm:max-2xl:hidden" aria-hidden>
              {intl.formatMessage(messages.short)}
            </span>
            <span className="max-sm:sr-only 2xl:sr-only">
              {intl.formatMessage(followed ? messages.getting : messages.get)}
            </span>
          </>
        )}
      </Button>
    </Tooltip>
  );
};

export default FutureSeasonsButton;
