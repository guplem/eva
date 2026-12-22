/** The skeletons of the Things page and of the page of Eva's work. */
import type { ReactElement } from "react";
import { evaWorkTitle } from "../app/navigation.ts";
import { copies, Text } from "../ui/skeleton-parts.tsx";
import { ListSkeleton } from "../ui/Loading.tsx";

/** The page of Eva's work, laid out as a Life page: its title, then the card of her Things. */
export function EvaWorkSkeleton(): ReactElement {
  return (
    <div className="main life-view">
      <div className="main-header" {...copies(".life-view .main-header", "left top right")}>
        <div className="header-text">
          <h1>{evaWorkTitle}</h1>
          <div className="sub">
            <Text width="240px" />
          </div>
        </div>
      </div>
      <div className="life-page life-entity">
        {/* Eva can have no work, so the skeleton promises no row. */}
        <ListSkeleton rows={3} />
      </div>
    </div>
  );
}

/** The Things page (#1440): its title, its tools, and the rows of the list. */
export function ThingsSkeleton(): ReactElement {
  return (
    <div className="main life-view">
      <div className="main-header" {...copies(".life-view .main-header", "left top right")}>
        <div className="header-text">
          <h1>Things</h1>
          <div className="sub">
            <Text width="200px" />
          </div>
        </div>
      </div>
      <div className="life-page things-page">
        <ListSkeleton rows={5} />
      </div>
    </div>
  );
}
