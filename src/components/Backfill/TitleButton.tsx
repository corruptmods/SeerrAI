import { useBackfillForTitle } from '@app/components/Backfill/ForTitle';
import type { LibraryTitle } from '@app/components/Backfill/StartSearchModal';
import Button from '@app/components/Common/Button';
import Tooltip from '@app/components/Common/Tooltip';
import useLazyModule from '@app/hooks/useLazyModule';
import defineMessages from '@app/utils/defineMessages';
import { DocumentMagnifyingGlassIcon } from '@heroicons/react/24/outline';
import { useRouter } from 'next/router';
import { useState, type ReactNode } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Backfill.TitleButton', {
  search: 'Search with Backfill',
  open: 'Open in Backfill',
  waiting: 'Backfill: a pack is waiting for approval',
  running: 'Backfill: downloading {progress}%',
  runningMany: 'Backfill: {count} downloads',
});

const loadStart = () => import('@app/components/Backfill/StartSearchModal');

/**
 * What an admin can do with a title in Backfill: open its page there, or
 * start a search when it isn't followed. The dialog loads on open. Nothing
 * without a target.
 */
export const useBackfillAction = (
  /** TMDB id, or MusicBrainz id for an album. */
  id: number | string,
  target: LibraryTitle | undefined
): {
  label: string;
  /** Something is downloading or waits for approval. */
  active: boolean;
  onClick: () => void;
  dialog: ReactNode;
} | null => {
  const intl = useIntl();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const tracked = useBackfillForTitle(id, target);
  const loaded = useLazyModule(loadStart, open, () => setOpen(false));
  const Start = loaded?.default;

  if (!target) {
    return null;
  }
  if (!tracked) {
    return {
      label: intl.formatMessage(messages.search),
      active: false,
      onClick: () => setOpen(true),
      dialog: Start && (
        <Start show={open} onClose={() => setOpen(false)} target={target} />
      ),
    };
  }
  const jobs = tracked.jobs ?? [];
  return {
    label:
      jobs.length > 1
        ? intl.formatMessage(messages.runningMany, { count: jobs.length })
        : tracked.job
          ? intl.formatMessage(messages.running, {
              progress: tracked.job.progress,
            })
          : tracked.readyCount
            ? intl.formatMessage(messages.waiting)
            : intl.formatMessage(messages.open),
    active: tracked.readyCount > 0 || !!tracked.job,
    onClick: () => void router.push(`/backfill/series/${tracked.id}`),
    dialog: null,
  };
};

/** The same as an icon button, on an album's page. */
const BackfillTitleButton = ({
  id,
  target,
}: {
  id: string;
  target: LibraryTitle;
}) => {
  const action = useBackfillAction(id, target);
  if (!action) {
    return null;
  }
  return (
    <>
      <Tooltip content={action.label}>
        <Button
          buttonType="ghost"
          className="media-action-icon relative"
          aria-label={action.label}
          onClick={action.onClick}
        >
          <DocumentMagnifyingGlassIcon className="mr-0!" />
          {action.active && (
            <span className="absolute -top-1 -right-1 h-3 w-3 rounded-full bg-indigo-500" />
          )}
        </Button>
      </Tooltip>
      {action.dialog}
    </>
  );
};

export default BackfillTitleButton;
