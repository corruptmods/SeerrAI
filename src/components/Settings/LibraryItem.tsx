import SlideCheckbox from '@app/components/Common/SlideCheckbox';

interface LibraryItemProps {
  isEnabled?: boolean;
  name: string;
  onToggle: () => void;
}

/** One library and its switch: a row of a `settings-card` list. */
const LibraryItem = ({ isEnabled, name, onToggle }: LibraryItemProps) => (
  <li className="settings-row">
    <span className="settings-row-text">
      <span className="settings-row-title">{name}</span>
    </span>
    <SlideCheckbox
      checked={!!isEnabled}
      label={name}
      onClick={() => onToggle()}
    />
  </li>
);

export default LibraryItem;
