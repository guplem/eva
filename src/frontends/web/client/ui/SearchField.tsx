/** The one search field of the lists: the magnifier and the text box in a pill. The pill shows the focus. */
import type { ReactElement } from "react";
import { Icon } from "./icons.tsx";

export function SearchField({
  label,
  value,
  onChange,
  onSide = false,
  className = "",
}: {
  /** Names the field for a screen reader, and shows in the empty field. */
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** A side list has the colour of the cards, so its field takes the chip fill. On the page, the field is a card. */
  readonly onSide?: boolean;
  readonly className?: string;
}): ReactElement {
  return (
    <label className={`${onSide ? "chat-search" : "search-field"} ${className}`.trim()}>
      <Icon name="search" />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}
