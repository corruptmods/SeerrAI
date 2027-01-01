interface PlaceholderProps {
  canExpand?: boolean;
}

/**
 * A card still to come. The browser stops its pulse while it is off the screen
 * (content-visibility): rows keep many waiting, and an animation that never
 * ends made scrolling stutter. The shape is the outer element's, so it takes
 * the same room either way.
 */
const Placeholder = ({ canExpand = false }: PlaceholderProps) => {
  return (
    <div
      className={`relative aspect-[2/3] [content-visibility:auto] ${
        canExpand ? 'w-full' : 'w-36 sm:w-36 md:w-44'
      }`}
    >
      <div className="h-full w-full animate-pulse rounded-xl bg-gray-700" />
    </div>
  );
};

export default Placeholder;
