import type { ReactElement } from "react";
import { Icon } from "../ui/icons.tsx";
import type { FilterRow } from "./project-format.ts";

/**
 * A row of filter chips that starts with its name (#889). Each chip turns on and off by itself. The
 * group has the name as its label, so a screen reader says it once.
 */
export function FilterRowChips<V extends string>({
  row,
  picked,
  onTap,
}: {
  readonly row: FilterRow<V>;
  readonly picked: readonly V[];
  readonly onTap: (value: V) => void;
}): ReactElement {
  return (
    <div className="filter-chips" role="group" aria-label={row.name}>
      <span className="filter-name" aria-hidden="true">
        {row.name}
      </span>
      {row.chips.map((chip) => (
        <button
          key={chip.value}
          className="filter-chip"
          aria-pressed={picked.includes(chip.value)}
          onClick={() => onTap(chip.value)}
        >
          {picked.includes(chip.value) && <Icon name="check" className="choice-tick" />}
          {chip.text}
        </button>
      ))}
    </div>
  );
}
