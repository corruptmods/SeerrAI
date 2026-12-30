import CachedImage from '@app/components/Common/CachedImage';
import { withProperties } from '@app/utils/typeHelpers';
import Link from 'next/link';
import { useState } from 'react';

interface GenreCardProps {
  name: string;
  image: string;
  url: string;
  canExpand?: boolean;
}

const GenreCard = ({ image, url, name, canExpand = false }: GenreCardProps) => {
  const [isHovered, setHovered] = useState(false);

  return (
    <Link
      href={url}
      className={`relative flex items-center justify-center ${
        canExpand ? 'h-32 w-full p-8 sm:h-36' : 'h-16 w-40 px-3 sm:w-48'
      } transform-gpu cursor-pointer shadow-sm ring-1 transition duration-300 ease-in-out ${
        // Dark behind the white name in every look, before and around the image.
        isHovered
          ? 'scale-105 bg-gray-700/100 ring-gray-500 light:bg-[rgb(var(--media-scrim-raised))]'
          : 'scale-100 bg-[rgb(var(--media-scrim-raised)/0.8)] ring-subtle'
      } overflow-hidden rounded-xl bg-cover bg-center`}
      onMouseEnter={() => {
        setHovered(true);
      }}
      onMouseLeave={() => setHovered(false)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          setHovered(true);
        }
      }}
      role="link"
      tabIndex={0}
    >
      <CachedImage
        type="tmdb"
        src={image}
        alt=""
        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
        fill
      />
      <div
        className={`absolute inset-0 z-10 h-full w-full transition duration-300 ${
          isHovered
            ? 'bg-[rgb(var(--media-scrim-raised)/0.1)]'
            : 'bg-[rgb(var(--media-scrim-raised)/0.3)]'
        }`}
      />
      <div
        className={`relative z-20 w-full text-center font-bold whitespace-normal text-on-media ${
          canExpand
            ? 'truncate text-2xl sm:text-3xl'
            : 'line-clamp-2 leading-tight'
        }`}
      >
        {name}
      </div>
    </Link>
  );
};

const GenreCardPlaceholder = () => {
  return (
    <div className="relative h-16 w-40 [content-visibility:auto] sm:w-48">
      <div className="h-full w-full animate-pulse rounded-xl bg-gray-700" />
    </div>
  );
};

export default withProperties(GenreCard, { Placeholder: GenreCardPlaceholder });
