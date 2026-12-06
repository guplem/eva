import type { ReactElement } from "react";
import { Icon } from "./icons.tsx";

/**
 * The prompt of a scheduled run. The person wrote it once, in the schedule, and rarely needs it
 * again, so it starts folded, apart from the person's messages (#1274).
 */
export function ScheduledPrompt({
  prompt,
  turnKey,
}: {
  readonly prompt: string;
  readonly turnKey: string | undefined;
}): ReactElement {
  return (
    <div className="msg me" data-turn={turnKey}>
      <details className="message scheduled-prompt">
        <summary>
          <Icon name="clock" />
          <span className="scheduled-prompt-label">Scheduled prompt</span>
          {/* A screen reader reads the name only, and the whole prompt once it opens. */}
          <span className="scheduled-prompt-preview" aria-hidden="true">
            {prompt}
          </span>
          <Icon name="down" className="scheduled-prompt-chevron" />
        </summary>
        <div className="scheduled-prompt-text">{prompt}</div>
      </details>
    </div>
  );
}
