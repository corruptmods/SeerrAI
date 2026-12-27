import Button from '@app/components/Common/Button';
import MusicImage from '@app/components/Music/MusicImage';
import MusicStatusBadge from '@app/components/Music/MusicStatusBadge';
import {
  artistImageUrl,
  requestable,
} from '@app/components/Music/musicHelpers';
import RequestModal from '@app/components/RequestModal';
import CardShell, {
  NoPicture,
  cardImageSizes,
  useCardDetail,
} from '@app/components/TitleCard/CardShell';
import useFeature from '@app/hooks/useFeature';
import useMissingPicture from '@app/hooks/useMissingPicture';
import { Permission, useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { noteMusic } from '@app/utils/knownMusic';
import { ArrowDownTrayIcon } from '@heroicons/react/24/outline';
import type { MediaStatus } from '@server/constants/media';
import { VARIOUS_ARTISTS_MBID } from '@server/constants/media';
import type { MusicArtistResult } from '@server/models/Music';
import { useEffect, useState } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Music.ArtistCard', {
  artist: 'Artist',
});

interface ArtistCardProps {
  artist: MusicArtistResult;
  /** Fills a grid cell instead of a row's fixed width. */
  canExpand?: boolean;
}

/**
 * An artist card: their picture, and on hover or tap their name and
 * disambiguation, with Request (album picker) while Seerr has none of them.
 */
const ArtistCard = ({ artist, canExpand }: ArtistCardProps) => {
  const intl = useIntl();
  const musicOn = useFeature('music');
  const { hasPermission } = useUser();
  const detail = useCardDetail();
  const [requesting, setRequesting] = useState(false);
  const [updating, setUpdating] = useState(false);
  const picture = artistImageUrl(artist.id);
  const [missing, onMissing] = useMissingPicture(picture);
  // Shown right after a request from the card, before the row reloads.
  const [requestedStatus, setRequestedStatus] = useState<MediaStatus>();
  const status = requestedStatus ?? artist.status;

  // The reloaded row now has the real status.
  useEffect(() => {
    setRequestedStatus(undefined);
  }, [artist.status]);

  const canRequest =
    musicOn &&
    artist.id !== VARIOUS_ARTISTS_MBID &&
    hasPermission([Permission.REQUEST, Permission.REQUEST_MUSIC], {
      type: 'or',
    });
  const showRequest = canRequest && requestable(status);
  const href = `/music/artist/${artist.id}`;

  return (
    <CardShell
      captioned
      detail={detail}
      canExpand={canExpand}
      testId="artist-card"
      modals={
        canRequest && (
          <RequestModal
            type="music"
            show={requesting}
            artistMbid={artist.id}
            onUpdating={setUpdating}
            onCancel={() => setRequesting(false)}
            onComplete={(newStatus) => {
              setRequesting(false);
              setRequestedStatus(newStatus);
            }}
          />
        )
      }
      image={
        missing ? (
          <NoPicture />
        ) : (
          <MusicImage
            src={picture}
            fallback="none"
            sizes={cardImageSizes(canExpand)}
            onMissing={onMissing}
          />
        )
      }
      badge={{
        label: intl.formatMessage(messages.artist),
        className: 'border-teal-600 bg-teal-600/fill light:bg-teal-700',
      }}
      indicators={<MusicStatusBadge status={status} mini />}
      updating={updating}
      showOverlay={missing || detail.showDetail || requesting}
      href={href}
      onOpen={() => noteMusic(href, { title: artist.name, status })}
      title={artist.name}
      summary={artist.disambiguation || artist.type}
      roomForActions={showRequest}
      actions={
        showRequest && (
          <Button
            buttonType="primary"
            buttonSize="sm"
            onClick={(e) => {
              e.preventDefault();
              setRequesting(true);
            }}
            className="h-7 w-full"
          >
            <ArrowDownTrayIcon />
            <span>{intl.formatMessage(globalMessages.request)}</span>
          </Button>
        )
      }
    />
  );
};

export default ArtistCard;
