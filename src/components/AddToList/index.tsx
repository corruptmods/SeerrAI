import PlexListPicker from '@app/components/AddToList/PlexListPicker';
import Button from '@app/components/Common/Button';
import Modal from '@app/components/Common/Modal';
import { messages as requestMessages } from '@app/hooks/useBulkRequest';
import useClickOutside from '@app/hooks/useClickOutside';
import { MARKERS_KEY } from '@app/hooks/useMediaMarkers';
import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import { detailOf } from '@app/utils/detailOf';
import { Transition } from '@headlessui/react';
import { BookmarkIcon, PlusIcon } from '@heroicons/react/24/outline';
import { BookmarkIcon as BookmarkFilledIcon } from '@heroicons/react/24/solid';
import axios from 'axios';
import { useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR, { useSWRConfig } from 'swr';

export const messages = defineMessages('components.AddToList', {
  addtolist: 'Add to List',
  inlist: 'In List',
  newlist: 'New list name',
  create: 'Create',
  nolists: 'No lists yet. Create one below.',
  alreadyon: 'Already on {lists}',
  failed: 'List update failed: {detail}',
  done: 'Done',
});

/** What adding a title new to a list did about requesting it. */
export interface ListAddResult {
  added: boolean;
  request?: {
    outcome: 'requested' | 'here' | 'asked' | 'failed';
    message?: string;
  };
}

interface ListSummary {
  kind?: 'watch' | 'music';
  id: number;
  name: string;
}

interface AddToListProps {
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  /**
   * Icon-only, for title cards. Membership is fetched only when opened, to
   * avoid one lookup per card.
   */
  compact?: boolean;
}

const AddToList = ({ tmdbId, mediaType, compact }: AddToListProps) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { mutate: globalMutate } = useSWRConfig();
  const [isOpen, setOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [pending, setPending] = useState<number[]>([]);
  const [isCreating, setCreating] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  // The menu opens toward the side of the screen with room: a button in the
  // left half of a phone's two-column row would push it off the left edge.
  const [openRight, setOpenRight] = useState(false);
  const [opened, setOpened] = useState(false);
  if (isOpen && !opened) setOpened(true);

  useClickOutside(containerRef, () => {
    if (!compact) {
      setOpen(false);
    }
  });

  // Shared key, so SWR dedupes this across cards.
  const { data: allLists, mutate: revalidateLists } = useSWR<ListSummary[]>(
    !compact || isOpen ? '/api/v1/list' : null
  );
  // Films and series go on watch lists, not playlists.
  const lists = allLists?.filter((list) => list.kind !== 'music');

  const { data: membership, mutate: revalidateMembership } = useSWR<
    { listId: number; listName: string }[]
  >(
    !compact || isOpen
      ? `/api/v1/list/contains?tmdbId=${tmdbId}&mediaType=${mediaType}`
      : null
  );

  const containing = new Set((membership ?? []).map((m) => m.listId));
  const isInAnyList = containing.size > 0;

  const reportError = (e: unknown) => {
    addToast(
      <span>
        {intl.formatMessage(messages.failed, { detail: detailOf(e) })}
      </span>,
      {
        appearance: 'error',
        autoDismiss: true,
      }
    );
  };

  /** Says whether the add requested the title, or why it couldn't. */
  const reportRequest = async (request: ListAddResult['request']) => {
    if (request?.outcome === 'requested') {
      addToast(intl.formatMessage(requestMessages.requested, { count: 1 }), {
        appearance: 'success',
        autoDismiss: true,
      });
      await globalMutate(`/api/v1/${mediaType}/${tmdbId}`);
    } else if (request?.outcome === 'failed') {
      addToast(
        intl.formatMessage(requestMessages.refused, {
          count: 1,
          reason: request.message ?? '',
        }),
        { appearance: 'warning', autoDismiss: true }
      );
    }
  };

  const toggle = async (listId: number) => {
    setPending((current) => [...current, listId]);

    try {
      if (containing.has(listId)) {
        await axios.delete(
          `/api/v1/list/${listId}/item?tmdbId=${tmdbId}&mediaType=${mediaType}`
        );
      } else {
        const { data } = await axios.post<ListAddResult>(
          `/api/v1/list/${listId}/item`,
          { tmdbId, mediaType }
        );
        await reportRequest(data.request);
      }

      await Promise.all([
        revalidateMembership(),
        revalidateLists(),
        globalMutate(MARKERS_KEY),
      ]);
    } catch (e) {
      reportError(e);
    } finally {
      setPending((current) => current.filter((id) => id !== listId));
    }
  };

  const createAndAdd = async () => {
    const name = newName.trim();

    if (!name || isCreating) {
      return;
    }

    setCreating(true);
    try {
      const { data } = await axios.post<{ id: number }>('/api/v1/list', {
        name,
      });
      setNewName('');
      const { data: added } = await axios.post<ListAddResult>(
        `/api/v1/list/${data.id}/item`,
        { tmdbId, mediaType }
      );
      await reportRequest(added.request);
    } catch (e) {
      reportError(e);
    } finally {
      // Also when only the add failed: the new list is there to try again.
      await Promise.all([
        revalidateLists(),
        revalidateMembership(),
        globalMutate(MARKERS_KEY),
      ]).catch(() => undefined);
      setCreating(false);
    }
  };

  const body = (
    <>
      {/* Show existing lists so the title isn't added to a second one unknowingly. */}
      {isInAnyList && (
        <p className="mb-2 border-b border-gray-700 px-2 pb-2 text-xs text-gray-400">
          {intl.formatMessage(messages.alreadyon, {
            lists: (membership ?? [])
              .map((entry) => entry.listName)
              .filter(Boolean)
              .join(', '),
          })}
        </p>
      )}

      {lists?.length ? (
        <ul className="space-y-1 max-h-56 overflow-y-auto">
          {lists.map((list) => (
            <li key={`list-${list.id}`}>
              <button
                className="space-x-2 flex w-full items-center rounded-sm px-2 py-2 text-left text-sm text-gray-200 hover:bg-gray-700 disabled:opacity-50"
                disabled={pending.includes(list.id)}
                onClick={() => toggle(list.id)}
                type="button"
              >
                <input
                  checked={containing.has(list.id)}
                  className="h-4 w-4 rounded-sm border-gray-600 bg-gray-700 text-indigo-600"
                  readOnly
                  type="checkbox"
                />
                <span className="min-w-0 flex-1 wrap-break-word whitespace-normal">
                  {list.name}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-2 py-2 text-sm text-gray-400">
          {intl.formatMessage(messages.nolists)}
        </p>
      )}

      <div className="mt-2 space-x-2 flex items-center border-t border-gray-700 pt-2">
        <input
          className="min-w-0 flex-1 rounded-sm border-gray-600 bg-gray-700 px-2 py-1 text-sm text-white"
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              createAndAdd();
            }
          }}
          placeholder={intl.formatMessage(messages.newlist)}
          type="text"
          value={newName}
        />
        <button
          aria-label={intl.formatMessage(messages.create)}
          className="rounded-sm bg-indigo-600 p-1.5 text-white hover:bg-indigo-500 disabled:opacity-50"
          disabled={!newName.trim() || isCreating}
          onClick={createAndAdd}
          type="button"
        >
          <PlusIcon className="h-4 w-4" />
        </button>
      </div>

      <PlexListPicker
        mediaType={mediaType}
        onRequest={reportRequest}
        tmdbId={tmdbId}
      />
    </>
  );

  return (
    <div className="relative" ref={containerRef}>
      {compact ? (
        <button
          aria-label={intl.formatMessage(messages.addtolist)}
          // On a poster, so dark in every look.
          className="flex h-7 w-7 flex-none items-center justify-center rounded-md bg-[rgb(var(--media-scrim-raised)/0.8)] text-on-media ring-1 ring-gray-600 transition hover:bg-gray-700 light:hover:bg-[rgb(var(--media-scrim-raised))]"
          onClick={(e) => {
            e.preventDefault();
            setOpen((open) => !open);
          }}
          type="button"
        >
          {isInAnyList ? (
            <BookmarkFilledIcon className="h-4 w-4" />
          ) : (
            <BookmarkIcon className="h-4 w-4" />
          )}
        </button>
      ) : (
        <Button
          buttonType={isInAnyList ? 'primary' : 'default'}
          onClick={() => {
            const box = containerRef.current?.getBoundingClientRect();
            setOpenRight(
              !!box && box.left + box.width / 2 < window.innerWidth / 2
            );
            setOpen((open) => !open);
          }}
        >
          {isInAnyList ? <BookmarkFilledIcon /> : <BookmarkIcon />}
          <span>
            {intl.formatMessage(
              isInAnyList ? messages.inlist : messages.addtolist
            )}
          </span>
        </Button>
      )}

      {/* Kept while it goes away, once it has been open. */}
      {opened &&
        (compact ? (
          /*
            A 256px dropdown would be clipped by a ~150px card and is awkward
            on phones, so a portalled modal is used.
          */
          <Transition
            as="div"
            enter="transition-opacity duration-300"
            enterFrom="opacity-0"
            enterTo="opacity-100"
            leave="transition-opacity duration-300"
            leaveFrom="opacity-100"
            leaveTo="opacity-0"
            show={isOpen}
          >
            <Modal
              backgroundClickable
              okText={intl.formatMessage(messages.done)}
              onCancel={() => setOpen(false)}
              onOk={() => setOpen(false)}
              title={intl.formatMessage(messages.addtolist)}
            >
              {body}
            </Modal>
          </Transition>
        ) : (
          <Transition
            as="div"
            appear
            show={isOpen}
            className={`media-action-menu pop-menu pop-menu-glass absolute z-50 mt-2 w-64 max-w-[calc(100vw-2rem)] rounded-2xl border border-subtle p-2.5 shadow-xl ${
              openRight ? 'left-0 origin-top-left!' : 'right-0'
            }`}
          >
            {body}
          </Transition>
        ))}
    </div>
  );
};

export default AddToList;
