import type { ReactElement } from "react";
import { Icon } from "../ui/icons.tsx";
import { copies, Ghost } from "../ui/skeleton-parts.tsx";
import { ListSkeleton } from "../ui/Loading.tsx";

/** The Files page: the folder path, the search and the first folder. */
export function FilesSkeleton(): ReactElement {
  return (
    <div className="main">
      <div className="files-page">
        <div className="files-header" {...copies(".files-header", "left top right")}>
          <div className="files-crumbs">
            <h1>
              <Ghost>Vault</Ghost>
            </h1>
          </div>
          <div className="more-picker">
            <button className="icon-button" disabled {...copies(".files-header > .more-picker > button")}>
              <Ghost className="icon" />
            </button>
          </div>
        </div>
        <div className="files-search">
          <div className="search-field skeleton-ghost" {...copies(".files-search .search-field")}>
            <label className="files-search-text">
              <Icon name="search" />
              <input disabled placeholder="Search the vault" />
            </label>
            <span className="files-search-inside">
              <span>Inside files</span>
              <button className="toggle" role="switch" aria-checked={false} disabled />
            </span>
          </div>
        </div>
        <div className="files-columns">
          <div className="files-pane">
            <ListSkeleton shape="files" rows={5} />
          </div>
        </div>
      </div>
    </div>
  );
}
