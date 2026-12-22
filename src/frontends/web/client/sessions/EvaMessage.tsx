import { useRef, type ReactElement, type ReactNode } from "react";
import type { SessionRecord } from "../api/api.ts";
import { type MorphHandoff, useBubbleMorph } from "./bubble-morph-player.ts";
import { Visor } from "../visor/Visor.tsx";
import type { Face } from "../visor/visor-faces.ts";

/**
 * Eva's card, with her visor at its side. A phone hides the visor to keep the width.
 * In a Project chat, the eyes take the Project colour, so the mode shows at a glance.
 */
export function EvaMessage({
  face,
  mode,
  turnKey,
  settled = false,
  live = false,
  morph,
  children,
}: {
  readonly face: Face;
  readonly mode: SessionRecord["mode"];
  /** The key of its turn, so a pick in the branch map can scroll to it. */
  readonly turnKey?: string | undefined;
  /** The page showed this answer already, so it does not fade in. */
  readonly settled?: boolean;
  /** The answer of a running turn. A part that comes into it fades in. */
  readonly live?: boolean;
  /** The size that the bubble grows from, and the key that notes its sizes (#1331). */
  readonly morph?: MorphHandoff;
  readonly children: ReactNode;
}): ReactElement {
  const bubble = useRef<HTMLDivElement>(null);
  useBubbleMorph(bubble, morph);
  return (
    <div className="msg" data-turn={turnKey}>
      <Visor size={28} face={face} projectEyes={mode === "project"} />
      <div ref={bubble} className={`message answer${settled ? " settled" : ""}${live ? " live" : ""}`}>
        {children}
      </div>
    </div>
  );
}
