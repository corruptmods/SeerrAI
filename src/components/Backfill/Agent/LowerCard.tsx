import Button from '@app/components/Common/Button';
import defineMessages from '@app/utils/defineMessages';
import type { AgentRunDetail } from '@server/interfaces/api/agentInterfaces';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Backfill.Agent.LowerCard', {
  title:
    '{count, plural, one {# episode} other {# episodes}}, only in lower quality',
  titleMovie: 'Only in lower quality',
  about:
    '{qualities}, below the quality profile. {app} can still replace {count, plural, one {it if a better copy turns} other {them if better copies turn}} up.',
  take: '{count, plural, one {Download it} other {Download all #}}',
  leave: '{count, plural, one {Leave it} other {Leave them}}',
  later:
    '{count, plural, one {# more download starts} other {# more downloads start}} by themselves as the daily limit allows.',
});

/** What the agent found only below the quality profile: take it or leave it. */
const LowerCard = ({
  run,
  onDecide,
  busy,
}: {
  run: Pick<AgentRunDetail, 'lower' | 'later' | 'kind'>;
  onDecide: (take: boolean) => void;
  busy: boolean;
}) => {
  const intl = useIntl();
  const { lower, later, kind } = run;
  if (!lower) {
    return later ? (
      <p className="mt-4 rounded-lg bg-gray-800 px-4 py-3 text-sm text-gray-300 ring-1 ring-gray-700">
        {intl.formatMessage(messages.later, { count: later })}
      </p>
    ) : null;
  }
  const { count, qualities } = lower;
  return (
    <section
      aria-labelledby="agent-lower"
      className="mt-4 rounded-lg bg-gray-800 px-4 py-4 ring-1 ring-gray-700"
    >
      <h2 id="agent-lower" className="text-sm font-semibold text-strong">
        {kind === 'movie'
          ? intl.formatMessage(messages.titleMovie)
          : intl.formatMessage(messages.title, { count })}
      </h2>
      <p className="mt-1 text-sm text-muted">
        {intl.formatMessage(messages.about, {
          qualities: intl.formatList(qualities),
          app: kind === 'movie' ? 'Radarr' : 'Sonarr',
          count,
        })}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          buttonType="primary"
          disabled={busy}
          onClick={() => onDecide(true)}
        >
          {intl.formatMessage(messages.take, { count })}
        </Button>
        <Button
          buttonType="default"
          disabled={busy}
          onClick={() => onDecide(false)}
        >
          {intl.formatMessage(messages.leave, { count })}
        </Button>
      </div>
    </section>
  );
};

export default LowerCard;
