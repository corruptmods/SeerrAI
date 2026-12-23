import Button from '@app/components/Common/Button';
import ConfirmButton from '@app/components/Common/ConfirmButton';
import { SliderRowsSkeleton } from '@app/components/Common/PageSkeleton';
import PageTitle from '@app/components/Common/PageTitle';
import RowBoundary from '@app/components/Common/RowBoundary';
import { SettingsGroup } from '@app/components/Common/SettingsCards';
import Tooltip from '@app/components/Common/Tooltip';
import DeletingSoonSlider from '@app/components/Discover/DeletingSoonSlider';
import MovieGenreSlider from '@app/components/Discover/MovieGenreSlider';
import NetworkSlider from '@app/components/Discover/NetworkSlider';
import PlexWatchlistSlider from '@app/components/Discover/PlexWatchlistSlider';
import RecentRequestsSlider from '@app/components/Discover/RecentRequestsSlider';
import RecentlyAddedSlider from '@app/components/Discover/RecentlyAddedSlider';
import Spotlight from '@app/components/Discover/Spotlight';
import StudioSlider from '@app/components/Discover/StudioSlider';
import TvGenreSlider from '@app/components/Discover/TvGenreSlider';
import { sliderTitles } from '@app/components/Discover/constants';
import {
  parseDiscoverNetworks,
  serializeDiscoverNetworks,
} from '@app/components/Discover/networks';
import MediaSlider from '@app/components/MediaSlider';
import MusicSlider from '@app/components/Music/MusicSlider';
import {
  musicRowFor,
  musicRowLink,
  musicRowUrl,
} from '@app/components/Music/musicRows';
import { useDeletingRow } from '@app/hooks/useDeletingSoon';
import { HomeRowsContext } from '@app/hooks/useEmptyRow';
import { useFeatureCheck } from '@app/hooks/useFeature';
import useLazyModule from '@app/hooks/useLazyModule';
import usePageReturn from '@app/hooks/usePageReturn';
import useToasts from '@app/hooks/useToasts';
import { Permission, useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { firstRowUrls, posterRow } from '@app/utils/homeRows';
import { beenHere, rowNoteCookie, rowNotesFrom } from '@app/utils/rowNotes';
import { ArrowPathIcon, PencilIcon } from '@heroicons/react/24/solid';
import { DiscoverSliderType, MUSIC_SLIDERS } from '@server/constants/discover';
import { MAX_DISCOVER_NETWORKS } from '@server/constants/discoverNetworks';
import { ApiErrorCode } from '@server/constants/error';
import type DiscoverSlider from '@server/entity/DiscoverSlider';
import { localDay } from '@server/lib/seasons';
import axios from 'axios';
import Head from 'next/head';
import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

// Heavy editor modules (drag-and-drop, selects) load only when editing
// starts.
const loadEditor = () =>
  Promise.all([
    import('@app/components/Discover/CreateSlider'),
    import('@app/components/Discover/DiscoverSliderEdit'),
    import('@app/components/Discover/NetworkSlider/Editor'),
  ]).then(([create, edit, networks]) => ({
    CreateSlider: create.default,
    DiscoverSliderEdit: edit.default,
    NetworkSliderEditor: networks.default,
  }));

const messages = defineMessages('components.Discover', {
  discover: 'Discover',
  couldnotedit:
    'The editor could not be opened. Check your connection and try again.',
  emptywatchlist:
    'Titles on your <PlexWatchlistSupportLink>Plex Watchlist</PlexWatchlistSupportLink> show here.',
  resettodefault: 'Reset to Default',
  resetwarning: 'Puts every row back as it was and deletes the ones you added.',
  updatesuccess: 'Discover settings saved.',
  updatefailed: 'Something went wrong while saving the Discover settings.',
  resetsuccess: 'Discover reset to default.',
  resetfailed: 'Something went wrong while resetting Discover.',
  customize: 'Customize this page',
  customizetip: 'The switches change only your own page.',
  customizeadmintip:
    'The switches change only your own page. The order, new rows and “Hide from everyone” (in a row’s ⋯) change it for everybody.',
  addrow: 'Add a row',
  showall: 'Show All Rows',
  personalsaved: 'Your home page is saved.',
  personalfailed: 'Your home page could not be saved.',
  toomanynetworks: 'You can add up to {maxNetworks} networks.',
  invalidnetworklist: 'The list of networks is not valid.',
});

/**
 * Merges the server's list into the edited one, keeping unsaved order,
 * toggles and Networks list.
 */
const mergeRefreshedSliders = (
  current: Partial<DiscoverSlider>[],
  refreshed: DiscoverSlider[]
): Partial<DiscoverSlider>[] => {
  const refreshedById = new Map(refreshed.map((s) => [s.id, s]));
  const currentIds = new Set(current.map((s) => s.id));
  // New sliders are created at order -1, so they go first.
  const added = refreshed.filter((s) => !currentIds.has(s.id));
  const kept = current.flatMap((slider) => {
    const fresh = refreshedById.get(slider.id as number);
    if (!fresh) return [];
    // Built-in sliders only change here, so the local copy is newer.
    return [
      fresh.isBuiltIn
        ? slider
        : { ...slider, title: fresh.title, type: fresh.type, data: fresh.data },
    ];
  });
  return [...added, ...kept];
};

/** Rows a direct visit starts with: some are hidden when empty. */
const FIRST_SLIDERS = 6;

/** How long the rows wait to know whether Deleting Soon is one of them. */
const DELETING_WAIT_MS = 600;
/** How long a first visit waits to know which rows have something. */
const FIRST_VISIT_WAIT_MS = 1000;

/** What saving would store: the rows, their order and which are shown. */
const layoutOf = (sliders: Partial<DiscoverSlider>[]) =>
  JSON.stringify(
    sliders.map(({ id, type, enabled, title, data }) => [
      id,
      type,
      !!enabled,
      title ?? null,
      data ?? null,
    ])
  );

interface DiscoverProps {
  /** Sent with the page on a direct visit, so it arrives with its rows. */
  firstRows?: {
    sliders: DiscoverSlider[];
    today: string;
    /** Which rows had something last time (see rowNotes). */
    notes: string[];
  };
}

const Discover = ({ firstRows }: DiscoverProps) => {
  const intl = useIntl();
  // The server's day until the page has started, so both draw the same.
  const [started, setStarted] = useState(false);
  useEffect(() => setStarted(true), []);
  // A direct visit starts with the rows on screen; the rest follow once those
  // are up, in the background, as every row drawn delays the first posters.
  const [allRows, setAllRows] = useState(!firstRows);
  useEffect(() => startTransition(() => setAllRows(true)), []);
  const today = firstRows && !started ? firstRows.today : localDay(new Date());
  const featureIsOn = useFeatureCheck();
  const { user, hasPermission, revalidate: revalidateUser } = useUser();
  const isAdmin = hasPermission(Permission.ADMIN);
  // The user's own hidden rows: saved and draft.
  const savedHidden = user?.settings?.hiddenSliders ?? [];
  const [myHidden, setMyHidden] = useState<number[]>(savedHidden);
  // The user's own Networks list (null: the default): saved and draft.
  const savedNetworks = user?.settings?.discoverNetworks ?? null;
  const [myNetworks, setMyNetworks] = useState<string | null>(savedNetworks);
  const { addToast } = useToasts();
  const {
    data: discoverData,
    error: discoverError,
    mutate,
  } = useSWR<DiscoverSlider[]>('/api/v1/settings/discover', {
    fallbackData: firstRows?.sliders,
  });
  // Rows from the cache on the first render, so a step back has the page's
  // height before the browser puts its scroll back.
  const [sliders, setSliders] = useState<Partial<DiscoverSlider>[]>(
    () => discoverData ?? []
  );
  const [isEditing, setIsEditing] = useState(false);
  const editor = useLazyModule(loadEditor, isEditing, () => {
    addToast(intl.formatMessage(messages.couldnotedit), {
      appearance: 'error',
      autoDismiss: true,
    });
    setIsEditing(false);
  });
  const CreateSlider = editor?.CreateSlider;
  const DiscoverSliderEdit = editor?.DiscoverSliderEdit;
  const NetworkSliderEditor = editor?.NetworkSliderEditor;

  // Local copy so edits stay unsaved until the user saves.
  useEffect(() => {
    if (discoverData && !isEditing) {
      setSliders(discoverData);
    }
  }, [discoverData, isEditing]);
  const savedHiddenKey = savedHidden.join(',');
  useEffect(() => {
    if (!isEditing) {
      setMyHidden(savedHiddenKey ? savedHiddenKey.split(',').map(Number) : []);
    }
  }, [savedHiddenKey, isEditing]);
  useEffect(() => {
    if (!isEditing) {
      setMyNetworks(savedNetworks);
    }
  }, [savedNetworks, isEditing]);
  // Coming back after a reload or resume: the scroll, once the rows are laid
  // out (each row keeps its sideways scroll itself).
  usePageReturn('home', {
    isReady: () => allRows && (!!discoverData || !!discoverError),
  });

  // By content: a refresh that lands while editing isn't a change.
  const layoutChanged = () =>
    isAdmin && layoutOf(discoverData ?? []) !== layoutOf(sliders);
  const hiddenChanged = () =>
    [...myHidden].sort().join(',') !== [...savedHidden].sort().join(',');
  const networksChanged = () => myNetworks !== savedNetworks;
  const mineChanged = () => hiddenChanged() || networksChanged();
  const hasChanged = () => layoutChanged() || mineChanged();
  const hiddenForMe = (id?: number) =>
    id !== undefined && myHidden.includes(id);

  const refreshSliders = async () => {
    const refreshed = await mutate();
    if (refreshed) {
      setSliders((current) => mergeRefreshedSliders(current, refreshed));
    }
  };

  const updateSliders = async () => {
    try {
      if (layoutChanged()) {
        await axios.post('/api/v1/settings/discover', sliders);
      }
      if ((hiddenChanged() || networksChanged()) && user) {
        await axios.post(`/api/v1/user/${user.id}/settings/discover`, {
          hidden: myHidden,
          networks: myNetworks,
        });
      }
      if (mineChanged()) {
        await revalidateUser();
      }

      addToast(
        intl.formatMessage(
          isAdmin ? messages.updatesuccess : messages.personalsaved
        ),
        {
          appearance: 'success',
          autoDismiss: true,
        }
      );
      setEditing(false);
      mutate();
    } catch (e) {
      // A rejected Networks list returns 400 with a reason code.
      const code =
        axios.isAxiosError(e) && e.response?.status === 400
          ? e.response.data?.message
          : undefined;
      addToast(
        code === ApiErrorCode.TooManyNetworks
          ? intl.formatMessage(messages.toomanynetworks, {
              maxNetworks: MAX_DISCOVER_NETWORKS,
            })
          : code === ApiErrorCode.InvalidNetworkList
            ? intl.formatMessage(messages.invalidnetworklist)
            : intl.formatMessage(
                isAdmin ? messages.updatefailed : messages.personalfailed
              ),
        {
          appearance: 'error',
          autoDismiss: true,
        }
      );
    }
  };

  const resetSliders = async () => {
    try {
      await axios.post('/api/v1/settings/discover/reset');

      addToast(intl.formatMessage(messages.resetsuccess), {
        appearance: 'success',
        autoDismiss: true,
      });
      setEditing(false);
      mutate();
    } catch {
      addToast(intl.formatMessage(messages.resetfailed), {
        appearance: 'error',
        autoDismiss: true,
      });
    }
  };

  // The button is at the end of the page, and the list is shorter than it.
  const setEditing = (editing: boolean) => {
    setIsEditing(editing);
    window.scrollTo(0, 0);
  };

  const shownSliders = discoverData?.filter(
    (slider) => slider.enabled && !hiddenForMe(slider.id)
  );
  // Whether Deleting Soon shows is known before the rows are drawn, so it
  // never comes in above rows already there. Not for long: if Maintainerr
  // hasn't answered by then, the others don't wait for it.
  const { known: deletingKnown } = useDeletingRow(
    !!shownSliders?.some(
      (slider) => slider.type === DiscoverSliderType.DELETING_SOON
    )
  );
  const [notes] = useState(
    () => firstRows?.notes ?? rowNotesFrom(globalThis.document?.cookie)
  );
  // Nothing is known of the rows on a first visit: they are shown together,
  // once it is clear which have something.
  const [together, setTogether] = useState(() =>
    beenHere(notes, user?.id ?? 0)
  );
  const unknownRows = useRef(new Set<string>());
  const waiting = useCallback((row: string, isWaiting: boolean) => {
    if (isWaiting) {
      unknownRows.current.add(row);
      return;
    }
    unknownRows.current.delete(row);
    if (!unknownRows.current.size) {
      setTogether(true);
    }
  }, []);
  const [waited, setWaited] = useState(!!firstRows);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), DELETING_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const visitNote = user && `${user.id}.home`;
  useEffect(() => {
    // Even if none of the rows leaves a note of its own.
    const cookie =
      together && visitNote && rowNoteCookie(document.cookie, visitNote, false);
    if (cookie) {
      document.cookie = cookie;
    }
  }, [together, visitNote]);
  const rowsKnown =
    (!!discoverData || !!discoverError) && (deletingKnown || waited);
  useEffect(() => {
    if (!rowsKnown || together) {
      return;
    }
    // The rows have started by now: none of them may need waiting for.
    if (!unknownRows.current.size) {
      setTogether(true);
      return;
    }
    const timer = setTimeout(() => setTogether(true), FIRST_VISIT_WAIT_MS);
    return () => clearTimeout(timer);
  }, [rowsKnown, together]);
  const onScreenRows = useMemo(
    () => ({ notes, shown: together, waiting }),
    [notes, together, waiting]
  );
  const laterRows = useMemo(() => ({ notes, shown: true }), [notes]);
  if (!rowsKnown) {
    return <SliderRowsSkeleton />;
  }

  if (isEditing && DiscoverSliderEdit && CreateSlider && NetworkSliderEditor) {
    const actions = (testId?: string) => (
      <div className="flex flex-none gap-2">
        <Button onClick={() => setEditing(false)}>
          <span>{intl.formatMessage(globalMessages.cancel)}</span>
        </Button>
        <Button
          buttonType="primary"
          disabled={!hasChanged()}
          onClick={() => updateSliders()}
          data-testid={testId}
        >
          <span>{intl.formatMessage(globalMessages.save)}</span>
        </Button>
      </div>
    );
    return (
      <>
        <PageTitle title={intl.formatMessage(messages.customize)} />
        <div className="mt-4 mb-5 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-64">
            <h2 className="text-xl font-bold text-strong">
              {intl.formatMessage(messages.customize)}
            </h2>
            <p className="mt-1 text-sm text-muted">
              {intl.formatMessage(
                isAdmin ? messages.customizeadmintip : messages.customizetip
              )}
            </p>
          </div>
          {actions('discover-customize-submit')}
        </div>
        <div className="settings-card">
          {sliders.map((slider, index) => {
            // Others choose among the rows an admin shows, and music rows are
            // absent without music. Positions are those of the whole list.
            if (
              (!isAdmin && !slider.enabled) ||
              (slider.type &&
                MUSIC_SLIDERS.includes(slider.type) &&
                !featureIsOn('music'))
            ) {
              return null;
            }
            return (
              <DiscoverSliderEdit
                key={`discover-slider-${slider.id}-edit`}
                slider={slider}
                personalOnly={!isAdmin}
                hiddenForMe={hiddenForMe(slider.id)}
                onToggleMine={() => {
                  if (slider.id === undefined) return;
                  const id = slider.id;
                  setMyHidden((current) =>
                    current.includes(id)
                      ? current.filter((x) => x !== id)
                      : [...current, id]
                  );
                }}
                onDelete={refreshSliders}
                onEnable={() => {
                  // Copy: the objects are shared with SWR's cache.
                  setSliders(
                    sliders.map((s, i) =>
                      i === index ? { ...s, enabled: !s.enabled } : s
                    )
                  );
                }}
                onPositionUpdate={(
                  updatedItemId,
                  position,
                  hasClickedArrows
                ) => {
                  const originalPosition = sliders.findIndex(
                    (item) => item.id === updatedItemId
                  );
                  const originalItem = sliders[originalPosition];

                  const tempSliders = sliders.slice();

                  tempSliders.splice(originalPosition, 1);
                  if (hasClickedArrows) {
                    tempSliders.splice(
                      position === 'Above' ? index - 1 : index + 1,
                      0,
                      originalItem
                    );
                  } else {
                    tempSliders.splice(
                      position === 'Above' && index > originalPosition
                        ? Math.max(index - 1, 0)
                        : index,
                      0,
                      originalItem
                    );
                  }

                  setSliders(tempSliders);
                }}
                disableUpButton={index === 0}
                disableDownButton={index === sliders.length - 1}
              >
                {slider.type === DiscoverSliderType.NETWORKS && (
                  <NetworkSliderEditor
                    networks={parseDiscoverNetworks(myNetworks)}
                    onChange={(networks) =>
                      setMyNetworks(serializeDiscoverNetworks(networks))
                    }
                  />
                )}
              </DiscoverSliderEdit>
            );
          })}
        </div>
        {isAdmin && (
          <div className="mt-6">
            <SettingsGroup title={intl.formatMessage(messages.addrow)}>
              <div className="p-4" data-testid="create-slider">
                <CreateSlider onCreate={refreshSliders} />
              </div>
            </SettingsGroup>
          </div>
        )}
        <div className="mt-6 flex flex-wrap justify-between gap-3">
          {isAdmin ? (
            <Tooltip content={intl.formatMessage(messages.resetwarning)}>
              <ConfirmButton
                onClick={() => resetSliders()}
                confirmText={intl.formatMessage(globalMessages.areyousure)}
              >
                <ArrowPathIcon />
                <span>{intl.formatMessage(messages.resettodefault)}</span>
              </ConfirmButton>
            </Tooltip>
          ) : (
            <Button onClick={() => setMyHidden([])} disabled={!myHidden.length}>
              <ArrowPathIcon />
              <span>{intl.formatMessage(messages.showall)}</span>
            </Button>
          )}
          {actions()}
        </div>
      </>
    );
  }

  return (
    <>
      <PageTitle title={intl.formatMessage(messages.discover)} />
      {firstRows && (
        <Head>
          {firstRowUrls(
            firstRows.sliders.filter(
              (slider) => slider.enabled && !savedHidden.includes(slider.id)
            ),
            {
              today: firstRows.today,
              music: featureIsOn('music'),
              suggested: featureIsOn('suggestedForYou'),
              recentlyAdded: hasPermission(
                [Permission.MANAGE_REQUESTS, Permission.RECENT_VIEW],
                { type: 'or' }
              ),
            }
          ).map((url) => (
            <link
              key={url}
              rel="preload"
              as="fetch"
              crossOrigin="anonymous"
              href={url}
            />
          ))}
        </Head>
      )}

      {!together && <SliderRowsSkeleton />}
      <div
        // Laid out but not seen, so they know which of them are near.
        className={together ? undefined : 'invisible absolute inset-x-0 top-0'}
        inert={!together}
      >
        {(allRows ? shownSliders : shownSliders?.slice(0, FIRST_SLIDERS))?.map(
          (slider, index) => {
            let sliderComponent: React.ReactNode;

            // Music rows are absent without the music feature.
            const musicRow = musicRowFor(slider.type);
            if (musicRow && !featureIsOn('music')) {
              return null;
            }
            if (musicRow) {
              sliderComponent = (
                <MusicSlider
                  sliderKey={`music-${musicRow.show}`}
                  title={intl.formatMessage(musicRow.title)}
                  url={musicRowUrl(musicRow)}
                  linkUrl={musicRowLink(musicRow)}
                />
              );
            }

            switch (slider.type) {
              case DiscoverSliderType.SPOTLIGHT:
                sliderComponent = <Spotlight />;
                break;
              case DiscoverSliderType.DELETING_SOON:
                // Renders only while Maintainerr has items due and it is on.
                sliderComponent = <DeletingSoonSlider />;
                break;
              case DiscoverSliderType.RECENTLY_ADDED:
                sliderComponent = <RecentlyAddedSlider />;
                break;
              case DiscoverSliderType.RECENT_REQUESTS:
                sliderComponent = <RecentRequestsSlider />;
                break;
              case DiscoverSliderType.MUSIC_RECENT_REQUESTS:
                if (!featureIsOn('music')) {
                  return null;
                }
                sliderComponent = <RecentRequestsSlider music />;
                break;
              case DiscoverSliderType.PLEX_WATCHLIST:
                sliderComponent = <PlexWatchlistSlider />;
                break;
              case DiscoverSliderType.MOVIE_GENRES:
                sliderComponent = <MovieGenreSlider />;
                break;
              case DiscoverSliderType.STUDIOS:
                sliderComponent = <StudioSlider />;
                break;
              case DiscoverSliderType.TV_GENRES:
                sliderComponent = <TvGenreSlider />;
                break;
              case DiscoverSliderType.NETWORKS:
                sliderComponent = (
                  // The user's own list, or the default.
                  <NetworkSlider data={savedNetworks} />
                );
                break;
              default: {
                const row = posterRow(slider, today);
                // Suggested is per user; hidden when off or empty.
                if (
                  row &&
                  (slider.type !== DiscoverSliderType.SUGGESTED ||
                    featureIsOn('suggestedForYou'))
                ) {
                  const { title, ...rest } = row;
                  sliderComponent = (
                    <MediaSlider
                      {...rest}
                      title={
                        title
                          ? intl.formatMessage(sliderTitles[title])
                          : (slider.title ?? '')
                      }
                    />
                  );
                }
              }
            }

            if (!slider.enabled || hiddenForMe(slider.id)) {
              return null;
            }

            return (
              <div key={`discover-slider-${slider.id}`}>
                <HomeRowsContext.Provider
                  value={index < FIRST_SLIDERS ? onScreenRows : laterRows}
                >
                  <RowBoundary name={`${slider.type}-${slider.id}`}>
                    {sliderComponent}
                  </RowBoundary>
                </HomeRowsContext.Provider>
              </div>
            );
          }
        )}
      </div>

      {user && allRows && together && (
        <div className="mt-8 mb-4 flex justify-end">
          <Button
            onClick={() => setEditing(true)}
            data-testid="discover-start-editing"
          >
            <PencilIcon />
            <span>{intl.formatMessage(messages.customize)}</span>
          </Button>
        </div>
      )}
    </>
  );
};

export default Discover;
