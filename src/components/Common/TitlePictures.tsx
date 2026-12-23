import CachedImage from '@app/components/Common/CachedImage';
import useSettings from '@app/hooks/useSettings';
import {
  cardPoster,
  titleBackdrop,
  titlePoster,
  tmdbImageSrc,
} from '@app/utils/imageSources';
import { shownFile } from '@app/utils/keptPictures';

/** The picture behind a movie or series page. */
export const PageBackdrop = ({ path }: { path?: string | null }) =>
  path ? (
    <div className="media-page-bg-image">
      <CachedImage
        type="tmdb"
        alt=""
        src={titleBackdrop(path)}
        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
        fill
        priority
      />
      <div className="media-page-fade" />
    </div>
  ) : null;

/**
 * The poster on a movie or series page. Opened from a card, it starts as the
 * card's own poster, which the browser already has, until the larger is in.
 */
export const PagePoster = ({ path }: { path?: string | null }) => {
  const { currentSettings } = useSettings();
  const card = path
    ? shownFile(tmdbImageSrc(cardPoster(path), currentSettings.cacheImages))
    : undefined;
  return (
    <div className="media-poster" data-seerr="poster">
      <CachedImage
        type="tmdb"
        src={path ? titlePoster(path) : '/images/seerr_poster_not_found.png'}
        alt=""
        sizes="100vw"
        style={{
          width: '100%',
          height: 'auto',
          ...(card && {
            backgroundImage: `url("${card}")`,
            backgroundSize: 'cover',
          }),
        }}
        width={600}
        height={900}
        priority
      />
    </div>
  );
};
