import CachedImage from '@app/components/Common/CachedImage';
import useNearScreen, { NearScreen } from '@app/hooks/useNearScreen';
import { UserCircleIcon } from '@heroicons/react/24/solid';
import Link from 'next/link';
import { useState } from 'react';

interface PersonCardProps {
  personId: number;
  name: string;
  subName?: string;
  profilePath?: string;
  canExpand?: boolean;
}

const PersonCard = ({
  personId,
  name,
  subName,
  profilePath,
  canExpand = false,
}: PersonCardProps) => {
  const [isHovered, setHovered] = useState(false);
  // The photo loads once the card is near the screen.
  const { ref, nearness } = useNearScreen();

  return (
    <Link
      ref={ref}
      href={`/person/${personId}`}
      className={canExpand ? 'w-full' : 'w-36 sm:w-36 md:w-44'}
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
      <div
        className={`relative ${
          canExpand ? 'w-full' : 'w-36 sm:w-36 md:w-44'
        } transform-gpu cursor-pointer rounded-xl text-strong shadow-sm ring-1 transition duration-150 ease-in-out ${
          isHovered
            ? 'scale-105 bg-gray-700 ring-gray-500'
            : 'scale-100 bg-surface ring-subtle'
        }`}
      >
        <div style={{ paddingBottom: '150%' }}>
          <div className="absolute inset-0 flex h-full w-full flex-col items-center p-2">
            <div className="relative mt-2 mb-4 flex h-1/2 w-full justify-center">
              {profilePath ? (
                <div className="relative h-full w-3/4 overflow-hidden rounded-full ring-1 ring-subtle">
                  <NearScreen.Provider value={nearness}>
                    <CachedImage
                      type="tmdb"
                      src={`https://image.tmdb.org/t/p/w300_and_h450_face${profilePath}`}
                      alt=""
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'cover',
                      }}
                      fill
                    />
                  </NearScreen.Provider>
                </div>
              ) : (
                <UserCircleIcon className="h-full" />
              )}
            </div>
            <div className="w-full truncate text-center font-bold">{name}</div>
            {subName && (
              <div
                className="overflow-hidden text-center text-sm whitespace-normal text-default"
                style={{
                  WebkitLineClamp: 2,
                  display: '-webkit-box',
                  overflow: 'hidden',
                  WebkitBoxOrient: 'vertical',
                }}
              >
                {subName}
              </div>
            )}
            <div
              className={`absolute right-0 bottom-0 left-0 h-12 rounded-b-xl bg-linear-to-t/srgb ${
                isHovered ? 'from-surface' : 'from-page'
              }`}
            />
          </div>
        </div>
      </div>
    </Link>
  );
};

export default PersonCard;
