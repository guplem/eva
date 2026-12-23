import type { ReactElement } from "react";
import { Icon } from "../ui/icons.tsx";
import { defaultListFilter, inUseRow, statusRow } from "./project-format.ts";
import { copies } from "../ui/skeleton-parts.tsx";
import { ListSkeleton } from "../ui/Loading.tsx";

/** The project list: its title, the Statistics and New project buttons, the search and the status filters. */
export function ProjectListSkeleton(): ReactElement {
  return (
    <div className="sidebar">
      <div className="list-title-row" {...copies(".list-title-row", "left top right")}>
        <h2 className="list-title">Projects</h2>
        <div className="list-title-actions">
          <button className="icon-button skeleton-ghost" disabled {...copies(".list-title-actions .icon-button")}>
            <Icon name="chart" />
          </button>
          <button className="primary skeleton-ghost" disabled {...copies(".list-title-actions .primary")}>
            <Icon name="plus" />
          </button>
        </div>
      </div>
      <label className="chat-search skeleton-ghost" {...copies(".chat-search")}>
        <Icon name="search" />
        <input disabled placeholder="Search projects" />
      </label>
      {/* A chosen chip is wider by its tick, so each row copies the choice that the page starts with. */}
      {[
        { ...statusRow, picked: defaultListFilter.statuses as readonly string[] },
        { ...inUseRow, picked: defaultListFilter.inUse as readonly string[] },
      ].map((row, rowIndex) => (
        <div key={row.name} className="filter-chips">
          <span className="filter-name" aria-hidden="true">
            {row.name}
          </span>
          {row.chips.map((chip, index) => (
            <button
              key={chip.value}
              className="filter-chip skeleton-ghost"
              disabled
              {...(rowIndex === 0 && index === 0 ? copies(".filter-chip") : {})}
            >
              {row.picked.includes(chip.value) && <Icon name="check" className="choice-tick" />}
              {chip.text}
            </button>
          ))}
        </div>
      ))}
      <ListSkeleton shape="projects" rows={3} />
    </div>
  );
}
