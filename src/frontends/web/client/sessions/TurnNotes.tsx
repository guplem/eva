import type { ReactElement } from "react";

/**
 * The notes of a turn, such as an MCP server that did not start, apart from its answer (issue 157).
 * Only a running turn's notes are a live region, so a reload does not read out every old note.
 */
export function TurnNotes({
  notes,
  live = false,
}: {
  readonly notes: readonly string[];
  readonly live?: boolean;
}): ReactElement {
  return (
    <>
      {notes.map((note, index) => (
        <div key={`note-${String(index)}`} className="turn-note" {...(live ? { role: "status" } : {})}>
          {note}
        </div>
      ))}
    </>
  );
}
