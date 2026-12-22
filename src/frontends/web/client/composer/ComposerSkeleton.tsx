import type { ReactElement } from "react";
import { copies, Text, Ghost } from "../ui/skeleton-parts.tsx";

/** The message box of a chat, and of the home page. */
export function ComposerSkeleton(): ReactElement {
  return (
    <div className="composer">
      <div className="composer-box" {...copies(".composer-box")}>
        <span className="skeleton-composer-text">
          <Text width="96px" />
        </span>
        <div className="composer-row">
          <Ghost className="icon composer-icon" />
          <Ghost className="composer-chip" />
          <span className="grow" />
          <button className="send skeleton-ghost" disabled {...copies(".composer .send")} />
        </div>
      </div>
    </div>
  );
}
