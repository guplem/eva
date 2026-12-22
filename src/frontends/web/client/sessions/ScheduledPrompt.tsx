import type { ReactElement } from "react";
import { Icon } from "../ui/icons.tsx";

/**
 * The prompt of a run of Eva's work. The person wrote it once, in the Thing, and rarely needs it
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
          <span className="scheduled-prompt-label">Prompt of Eva's work</span>
          {/* A screen reader reads the name only, and the whole prompt once it opens. */}
          <span className="scheduled-prompt-preview" aria-hidden="true">
            {prompt}
          </span>
          <Icon name="down" className="fold-chevron" />
        </summary>
        <div className="scheduled-prompt-text">{prompt}</div>
      </details>
    </div>
  );
}
