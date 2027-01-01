import Button from '@app/components/Common/Button';
import RowMenu from '@app/components/Common/RowMenu';
import SlideCheckbox from '@app/components/Common/SlideCheckbox';
import Tag from '@app/components/Common/Tag';
import CompanyTag from '@app/components/CompanyTag';
import CreateSlider from '@app/components/Discover/CreateSlider';
import { sliderTitles } from '@app/components/Discover/constants';
import GenreTag from '@app/components/GenreTag';
import KeywordTag from '@app/components/KeywordTag';
import PersonTag from '@app/components/PersonTag';
import { WatchProviderTags } from '@app/components/Selector';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import {
  Bars3Icon,
  ChevronDownIcon,
  ChevronUpIcon,
  EyeIcon,
  EyeSlashIcon,
  PencilIcon,
  XMarkIcon,
} from '@heroicons/react/24/solid';
import { DiscoverSliderType } from '@server/constants/discover';
import type DiscoverSlider from '@server/entity/DiscoverSlider';
import axios from 'axios';
import { useRef, useState } from 'react';
import { useDrag, useDrop } from 'react-aria';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Discover.DiscoverSliderEdit', {
  deletesuccess: 'Row removed.',
  deletefail: 'The row could not be removed.',
  remove: 'Remove',
  moveUp: 'Move up',
  moveDown: 'Move down',
  more: 'More for {row}',
  showRow: 'Show {row}',
  spotlight: 'Big trending title',
  spotlightTip: 'The large picture at the top.',
  hideForEveryone: 'Hide from everyone',
  showToEveryone: 'Show to everyone',
  hiddenFromEveryone: 'Hidden from everyone',
  choose: 'Choose',
  chooseNetworks: 'Choose networks',
});

const Position = {
  None: 'None',
  Above: 'Above',
  Below: 'Below',
} as const;

type DiscoverSliderEditProps = {
  slider: Partial<DiscoverSlider>;
  onEnable: () => void;
  onDelete: () => void;
  onPositionUpdate: (
    updatedItemId: number,
    position: keyof typeof Position,
    isClickable: boolean
  ) => void;
  /** What the row shows, when a person can choose that too. */
  children?: React.ReactNode;
  disableUpButton: boolean;
  disableDownButton: boolean;
  /** Non-admin: can only show or hide it for themselves. */
  personalOnly?: boolean;
  /** Hidden by the current user for themselves. */
  hiddenForMe?: boolean;
  onToggleMine?: () => void;
};

const DiscoverSliderEdit = ({
  slider,
  children,
  onEnable,
  onDelete,
  onPositionUpdate,
  disableUpButton,
  disableDownButton,
  personalOnly = false,
  hiddenForMe = false,
  onToggleMine,
}: DiscoverSliderEditProps) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const [isEditing, setIsEditing] = useState(false);
  const [isChoosing, setIsChoosing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [hoverPosition, setHoverPosition] = useState<keyof typeof Position>(
    Position.None
  );

  const { dragProps, isDragging } = useDrag({
    getItems() {
      return [{ id: (slider.id ?? -1).toString(), title: slider.title ?? '' }];
    },
  });

  const deleteSlider = async () => {
    try {
      await axios.delete(`/api/v1/settings/discover/${slider.id}`);
      addToast(intl.formatMessage(messages.deletesuccess), {
        appearance: 'success',
        autoDismiss: true,
      });
      onDelete();
    } catch {
      addToast(intl.formatMessage(messages.deletefail), {
        appearance: 'error',
        autoDismiss: true,
      });
    }
  };

  const { dropProps } = useDrop({
    ref,
    onDropMove: (e) => {
      if (ref.current) {
        const middlePoint = ref.current.offsetHeight / 2;

        if (e.y < middlePoint) {
          setHoverPosition(Position.Above);
        } else {
          setHoverPosition(Position.Below);
        }
      }
    },
    onDropExit: () => {
      setHoverPosition(Position.None);
    },
    onDrop: async (e) => {
      const items = await Promise.all(
        e.items
          .filter((item) => item.kind === 'text' && item.types.has('id'))
          .map(async (item) => {
            if (item.kind === 'text') {
              return item.getText('id');
            }
          })
      );
      if (items?.[0]) {
        const dropped = Number(items[0]);
        onPositionUpdate(dropped, hoverPosition, false);
      }
    },
  });

  const getSliderTitle = (slider: Partial<DiscoverSlider>): string => {
    switch (slider.type) {
      case DiscoverSliderType.SPOTLIGHT:
        return intl.formatMessage(messages.spotlight);
      case DiscoverSliderType.RECENTLY_ADDED:
        return intl.formatMessage(sliderTitles.recentlyAdded);
      case DiscoverSliderType.RECENT_REQUESTS:
        return intl.formatMessage(sliderTitles.recentrequests);
      case DiscoverSliderType.PLEX_WATCHLIST:
        return intl.formatMessage(sliderTitles.plexwatchlist);
      case DiscoverSliderType.SUGGESTED:
        return intl.formatMessage(sliderTitles.suggested);
      case DiscoverSliderType.DELETING_SOON:
        return intl.formatMessage(sliderTitles.deletingSoon);
      case DiscoverSliderType.TRENDING:
        return intl.formatMessage(sliderTitles.trending);
      case DiscoverSliderType.POPULAR_MOVIES:
        return intl.formatMessage(sliderTitles.popularmovies);
      case DiscoverSliderType.MOVIE_GENRES:
        return intl.formatMessage(sliderTitles.moviegenres);
      case DiscoverSliderType.UPCOMING_MOVIES:
        return intl.formatMessage(sliderTitles.upcoming);
      case DiscoverSliderType.STUDIOS:
        return intl.formatMessage(sliderTitles.studios);
      case DiscoverSliderType.POPULAR_TV:
        return intl.formatMessage(sliderTitles.populartv);
      case DiscoverSliderType.TV_GENRES:
        return intl.formatMessage(sliderTitles.tvgenres);
      case DiscoverSliderType.UPCOMING_TV:
        return intl.formatMessage(sliderTitles.upcomingtv);
      case DiscoverSliderType.NETWORKS:
        return intl.formatMessage(sliderTitles.networks);
      case DiscoverSliderType.ANIME:
        return intl.formatMessage(sliderTitles.anime);
      case DiscoverSliderType.MUSIC_RECENTLY_ADDED:
        return intl.formatMessage(sliderTitles.musicRecentlyAdded);
      case DiscoverSliderType.MUSIC_RECENT_REQUESTS:
        return intl.formatMessage(sliderTitles.musicRecentRequests);
      case DiscoverSliderType.MUSIC_NEW_RELEASES:
        return intl.formatMessage(sliderTitles.musicNewReleases);
      case DiscoverSliderType.MUSIC_TOP_SONGS:
        return intl.formatMessage(sliderTitles.musicTopSongs);
      case DiscoverSliderType.MUSIC_TRENDING:
        return intl.formatMessage(sliderTitles.musicTrending);
      case DiscoverSliderType.MUSIC_POPULAR_ALBUMS:
        return intl.formatMessage(sliderTitles.musicTopAlbums);
      case DiscoverSliderType.MUSIC_POPULAR_ARTISTS:
        return intl.formatMessage(sliderTitles.musicTopArtists);
      case DiscoverSliderType.TMDB_MOVIE_KEYWORD:
        return intl.formatMessage(sliderTitles.tmdbmoviekeyword);
      case DiscoverSliderType.TMDB_TV_KEYWORD:
        return intl.formatMessage(sliderTitles.tmdbtvkeyword);
      case DiscoverSliderType.TMDB_MOVIE_GENRE:
        return intl.formatMessage(sliderTitles.tmdbmoviegenre);
      case DiscoverSliderType.TMDB_TV_GENRE:
        return intl.formatMessage(sliderTitles.tmdbtvgenre);
      case DiscoverSliderType.TMDB_STUDIO:
        return intl.formatMessage(sliderTitles.tmdbstudio);
      case DiscoverSliderType.TMDB_NETWORK:
        return intl.formatMessage(sliderTitles.tmdbnetwork);
      case DiscoverSliderType.TMDB_PERSON:
        return intl.formatMessage(sliderTitles.tmdbperson);
      case DiscoverSliderType.TMDB_SEARCH:
        return intl.formatMessage(sliderTitles.tmdbsearch);
      case DiscoverSliderType.TMDB_MOVIE_STREAMING_SERVICES:
        return intl.formatMessage(sliderTitles.tmdbmoviestreamingservices);
      case DiscoverSliderType.TMDB_TV_STREAMING_SERVICES:
        return intl.formatMessage(sliderTitles.tmdbtvstreamingservices);
      default:
        return 'Unknown Slider';
    }
  };

  const title = getSliderTitle(slider);
  const shown = !!slider.enabled && !hiddenForMe;
  // An admin turning on a row nobody sees shows it to everyone.
  const toggle = () => {
    if (!slider.enabled) {
      onEnable();
      if (!hiddenForMe) return;
    }
    onToggleMine?.();
  };

  return (
    <div
      data-testid="discover-slider-edit-mode"
      className={`relative ${isDragging ? 'opacity-0' : 'opacity-100'}`}
      {...(personalOnly ? {} : dragProps)}
      {...(personalOnly ? {} : dropProps)}
      ref={ref}
    >
      {hoverPosition !== Position.None && (
        <div
          className={`absolute left-0 z-10 w-full border-t-4 border-indigo-500 ${
            hoverPosition === Position.Above ? '-top-0.5' : '-bottom-0.5'
          }`}
        />
      )}
      <div className="settings-row gap-3!">
        {!personalOnly && (
          <Bars3Icon
            className="h-5 w-5 flex-none cursor-grab text-gray-500"
            aria-hidden="true"
          />
        )}
        <div className="settings-row-text">
          <span className="settings-row-title">
            {slider.isBuiltIn ? title : slider.title || title}
          </span>
          {slider.type === DiscoverSliderType.SPOTLIGHT && (
            <span className="settings-row-description">
              {intl.formatMessage(messages.spotlightTip)}
            </span>
          )}
          {!slider.isBuiltIn && (
            <span className="settings-row-description">{title}</span>
          )}
          {!slider.enabled && (
            <span className="settings-row-description">
              {intl.formatMessage(messages.hiddenFromEveryone)}
            </span>
          )}
          {slider.data && !slider.isBuiltIn && (
            <div className="pointer-events-none mt-1.5">
              {(slider.type === DiscoverSliderType.TMDB_MOVIE_KEYWORD ||
                slider.type === DiscoverSliderType.TMDB_TV_KEYWORD) && (
                <div className="space-x-2 flex">
                  {slider.data?.split(',').map((keywordId) => (
                    <KeywordTag
                      key={`slider-keywords-${slider.id}-${keywordId}`}
                      keywordId={Number(keywordId)}
                    />
                  ))}
                </div>
              )}
              {(slider.type === DiscoverSliderType.TMDB_NETWORK ||
                slider.type === DiscoverSliderType.TMDB_STUDIO) && (
                <CompanyTag
                  type={
                    slider.type === DiscoverSliderType.TMDB_STUDIO
                      ? 'studio'
                      : 'network'
                  }
                  companyId={Number(slider.data)}
                />
              )}
              {(slider.type === DiscoverSliderType.TMDB_TV_GENRE ||
                slider.type === DiscoverSliderType.TMDB_MOVIE_GENRE) && (
                <GenreTag
                  type={
                    slider.type === DiscoverSliderType.TMDB_MOVIE_GENRE
                      ? 'movie'
                      : 'tv'
                  }
                  genreId={Number(slider.data)}
                />
              )}
              {slider.type === DiscoverSliderType.TMDB_PERSON && (
                <div className="flex flex-wrap gap-2">
                  {slider.data.split(',').map((personId) => (
                    <PersonTag
                      key={`slider-person-${slider.id}-${personId}`}
                      personId={Number(personId)}
                    />
                  ))}
                </div>
              )}
              {slider.type === DiscoverSliderType.TMDB_SEARCH && (
                <Tag iconSvg={<MagnifyingGlassIcon />}>{slider.data}</Tag>
              )}
              {(slider.type ===
                DiscoverSliderType.TMDB_MOVIE_STREAMING_SERVICES ||
                slider.type ===
                  DiscoverSliderType.TMDB_TV_STREAMING_SERVICES) && (
                <WatchProviderTags
                  type={
                    slider.type ===
                    DiscoverSliderType.TMDB_MOVIE_STREAMING_SERVICES
                      ? 'movie'
                      : 'tv'
                  }
                  data={slider.data}
                />
              )}
            </div>
          )}
        </div>
        <div className="settings-row-end gap-2!">
          {children && (
            <Button
              buttonSize="sm"
              onClick={() => setIsChoosing(!isChoosing)}
              aria-expanded={isChoosing}
              aria-label={intl.formatMessage(messages.chooseNetworks)}
            >
              {intl.formatMessage(messages.choose)}
            </Button>
          )}
          {!personalOnly && (
            <>
              <div className="hidden sm:flex">
                <button
                  type="button"
                  className="p-1 text-muted hover:text-strong disabled:text-gray-700"
                  onClick={() =>
                    onPositionUpdate(Number(slider.id), Position.Above, true)
                  }
                  disabled={disableUpButton}
                  aria-label={intl.formatMessage(messages.moveUp)}
                >
                  <ChevronUpIcon className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  className="p-1 text-muted hover:text-strong disabled:text-gray-700"
                  onClick={() =>
                    onPositionUpdate(Number(slider.id), Position.Below, true)
                  }
                  disabled={disableDownButton}
                  aria-label={intl.formatMessage(messages.moveDown)}
                >
                  <ChevronDownIcon className="h-5 w-5" />
                </button>
              </div>
              <RowMenu
                label={intl.formatMessage(messages.more, { row: title })}
                items={[
                  {
                    key: 'everyone',
                    label: intl.formatMessage(
                      slider.enabled
                        ? messages.hideForEveryone
                        : messages.showToEveryone
                    ),
                    icon: slider.enabled ? <EyeSlashIcon /> : <EyeIcon />,
                    onClick: onEnable,
                  },
                  {
                    key: 'up',
                    label: intl.formatMessage(messages.moveUp),
                    icon: <ChevronUpIcon />,
                    disabled: disableUpButton,
                    onClick: () =>
                      onPositionUpdate(Number(slider.id), Position.Above, true),
                  },
                  {
                    key: 'down',
                    label: intl.formatMessage(messages.moveDown),
                    icon: <ChevronDownIcon />,
                    disabled: disableDownButton,
                    onClick: () =>
                      onPositionUpdate(Number(slider.id), Position.Below, true),
                  },
                  ...(slider.isBuiltIn
                    ? []
                    : [
                        {
                          key: 'edit',
                          label: intl.formatMessage(globalMessages.edit),
                          icon: <PencilIcon />,
                          onClick: () => setIsEditing(true),
                        },
                        {
                          key: 'remove',
                          label: intl.formatMessage(messages.remove),
                          icon: <XMarkIcon />,
                          danger: true,
                          onClick: () => {
                            deleteSlider();
                          },
                        },
                      ]),
                ]}
              />
            </>
          )}
          <SlideCheckbox
            label={intl.formatMessage(messages.showRow, { row: title })}
            onClick={toggle}
            checked={shown}
          />
        </div>
      </div>
      {isChoosing && <div className="settings-more-plain">{children}</div>}
      {isEditing && (
        <div className="settings-more-plain">
          <CreateSlider
            onCreate={() => {
              onDelete();
              setIsEditing(false);
            }}
            slider={slider}
          />
          <Button
            buttonSize="sm"
            className="mt-2"
            onClick={() => setIsEditing(false)}
          >
            {intl.formatMessage(globalMessages.cancel)}
          </Button>
        </div>
      )}
    </div>
  );
};

export default DiscoverSliderEdit;
