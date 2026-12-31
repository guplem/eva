/**
 * The marks of the Thing files in the lists of files (#1590): the word, the sign and the tone of each state, and one
 * read of the states that every mark of the page shares.
 */
import type { ThingFileState, ThingFileStates } from "../../../../core/things/thing-states.ts";
import type { IconName } from "../ui/icons.tsx";
import { stateOf, type StateTone, type ThingStateLabel } from "./thing-form.ts";

/** The state of a Thing file. Null while Eva does not know it, such as for a file in a clone. */
export type MarkState = ThingFileState | "broken" | null;

export interface Mark {
  readonly words: string;
  /** The drawing in the checkbox. A Thing that is ready has an empty one. */
  readonly sign: IconName | null;
  readonly tone: StateTone | "unknown";
}

const signs: Readonly<Record<ThingStateLabel, IconName | null>> = {
  Ready: null,
  Waiting: "clock",
  Blocked: "ban",
  "Done for now": "restart",
  Done: "check",
  Deleted: "x",
};

export function markOf(state: MarkState): Mark {
  if (state === null) return { words: "Thing", sign: null, tone: "unknown" };
  if (state === "broken") return { words: "Thing: Eva cannot read it", sign: "alert", tone: "failed" };
  // Off comes before the state, as in the row of a Things list. A deleted Thing is no longer on or off.
  if (state.off && !state.deleted) return { words: "Thing: Off", sign: "pause", tone: "idle" };
  const { label, tone } = stateOf(state);
  return { words: `Thing: ${label}`, sign: signs[label], tone };
}

/** One spelling for a path: the disk can give a name in another Unicode form than the address. */
const keyOf = (path: string): string => path.normalize("NFC");

/** The states of the Thing files, read only while a mark shows. */
export class ThingMarks {
  private readonly read: () => Promise<ThingFileStates>;
  private readonly followSession: (minutesLeft: number | null) => void;
  private readonly listeners: Set<() => void>;
  private states: ReadonlyMap<string, MarkState>;
  /** "again" when something changed during a read: its answer can be old. */
  private reading: "no" | "yes" | "again";

  constructor(read: () => Promise<ThingFileStates>, followSession: (minutesLeft: number | null) => void) {
    this.read = read;
    this.followSession = followSession;
    this.listeners = new Set();
    this.states = new Map();
    this.reading = "no";
  }

  of(path: string): MarkState {
    return this.states.get(keyOf(path)) ?? null;
  }

  /** Each new mark reads the states again, so a folder that opens shows the state of now. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    this.refresh();
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Reads the states again. Many calls at once, such as from each row of a folder, make one read. */
  refresh(): void {
    if (this.reading !== "no") {
      this.reading = "again";
      return;
    }
    this.reading = "yes";
    queueMicrotask(() => void this.run());
  }

  private async run(): Promise<void> {
    // The calls of the same moment are part of this read.
    this.reading = "yes";
    if (this.listeners.size > 0) {
      try {
        const { things, broken, sessionMinutesLeft } = await this.read();
        this.states = new Map<string, MarkState>([
          ...broken.map((path) => [keyOf(path), "broken"] as const),
          ...things.map((thing) => [keyOf(thing.path), thing] as const),
        ]);
        this.followSession(sessionMinutesLeft);
        for (const listener of this.listeners) listener();
      } catch {
        // The marks keep their last state. The next change or folder reads again.
      }
    }
    // A call can change the field during the wait above, which the compiler does not see.
    const again = (this.reading as "yes" | "again") === "again";
    this.reading = "no";
    if (again) this.refresh();
  }
}
