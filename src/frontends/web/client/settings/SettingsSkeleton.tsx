import type { ReactElement } from "react";
import { Icon } from "../ui/icons.tsx";
import { settingsSections } from "./settings-routes.ts";
import { Skeleton, copies, Text, Ghost } from "../ui/skeleton-parts.tsx";
import { CardsSkeleton } from "../ui/Loading.tsx";

/** The Settings page: the list of sections, the header with the search, and the cards. */
export function SettingsSkeleton({ label }: { readonly label?: string }): ReactElement {
  return (
    <Skeleton label={label} className="main settings-main">
      <div className="settings-shell">
        <div className="settings-nav" {...copies(".settings-nav")}>
          {["Overview", ...settingsSections.map((section) => section.title)].map((title, index) => (
            <button
              key={title}
              className="nav-item"
              disabled
              {...(index === 0 ? copies(".settings-nav .nav-item", "left top right") : {})}
            >
              <Ghost className="icon" />
              <Ghost>{title}</Ghost>
            </button>
          ))}
        </div>
        <div className="settings-content">
          <header className="settings-header" {...copies(".settings-header", "left top right")}>
            <h1>
              <Text width="120px" />
            </h1>
            <label className="search-field skeleton-ghost" {...copies(".settings-header .search-field")}>
              <Icon name="search" />
              <input disabled placeholder="Search settings" />
            </label>
            <button className="restart-button skeleton-ghost" disabled {...copies(".restart-button")}>
              <Icon name="restart" />
              Restart Eva
            </button>
          </header>
          <div className="settings-page">
            <CardsSkeleton />
          </div>
        </div>
      </div>
    </Skeleton>
  );
}
