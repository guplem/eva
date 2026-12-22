import type { TaskState, TurnMessage } from "../../shared/events.ts";
import type { TurnStep } from "../../shared/turn-steps.ts";
import type { SessionEvents } from "./session-events.ts";
import type { SessionRecord } from "./session-store.ts";
import type { Turn } from "./session-tree.ts";
import type { TurnClock } from "./turn-clock.ts";

/** A background task of a running turn, in its last state. The description is already redacted. */
export interface BackgroundTask {
  readonly taskId: string;
  readonly sessionId: string;
  readonly description: string;
  readonly state: TaskState;
}

export interface TaskSnapshot {
  /**
   * The `seq` of the last event before the snapshot. The reply and the events travel apart, so
   * a front end keeps its own tasks of a chat with a newer event (lesson 83).
   */
  readonly seq: number;
  readonly tasks: readonly BackgroundTask[];
}

/** The steps of each running turn so far, so a page that missed the events shows the answer again. */
export interface TurnSnapshot {
  /** The `seq` of the last event in the steps. The page applies its newer events again (lesson 83). */
  readonly seq: number;
  /** The steps are already redacted. */
  readonly turns: readonly {
    readonly sessionId: string;
    readonly steps: readonly TurnStep[];
    /** The sent text of the block that the engine writes now, or "". An older Eva sends none. */
    readonly draft?: string;
    /** The message of the turn. An older Eva sends none. */
    readonly message?: TurnMessage;
  }[];
}

/**
 * The state of each running turn that a front end can ask for before the record has it: its message,
 * its steps, its draft and its tasks. It also owns the clock of the turn, whether a schedule started
 * it, and the turns that moved before it.
 */
export class RunningTurns {
  private readonly events: SessionEvents;
  /** The clock of each running turn, by session id: it stops while the turn waits for the person. */
  private readonly turnClocks: Map<string, TurnClock>;
  /**
   * The tasks of each running turn, by session id and task id. A task cannot outlive its turn.
   * The engine process ends with the turn. The stream drops each later event.
   */
  private readonly tasks: Map<string, BackgroundTask>;
  /** The steps of each running turn, by session id. The record gets them only at the turn end. */
  private readonly turnSteps: Map<string, readonly TurnStep[]>;
  private readonly turnDrafts: Map<string, string>;
  /** The message of each running turn, by session id, from the turn start: the steps start later. */
  private readonly turnMessages: Map<string, TurnMessage>;
  /** The sessions whose running turn a schedule started, with no message of the person (#1405). */
  private readonly scheduledTurns: Set<string>;
  /** The count of turns that a branch delete put before each running turn (issue 1312). */
  private readonly movedBeforeTurn: Map<string, number>;

  constructor(events: SessionEvents) {
    this.events = events;
    this.turnClocks = new Map();
    this.tasks = new Map();
    this.turnSteps = new Map();
    this.turnDrafts = new Map();
    this.turnMessages = new Map();
    this.scheduledTurns = new Set();
    this.movedBeforeTurn = new Map();
  }

  /** The tasks of the running turns, so a front end that missed the events still shows them. */
  backgroundTasks(): TaskSnapshot {
    return { seq: this.events.currentSeq(), tasks: [...this.tasks.values()] };
  }

  /** The steps of the running turns, so a front end that missed the events still shows the answer. */
  runningTurns(): TurnSnapshot {
    const running = new Set([...this.turnMessages.keys(), ...this.turnSteps.keys()]);
    const turns = [...running].map((sessionId) => {
      const message = this.turnMessages.get(sessionId);
      return {
        sessionId,
        steps: this.turnSteps.get(sessionId) ?? [],
        draft: this.turnDrafts.get(sessionId) ?? "",
        ...(message === undefined ? {} : { message }),
      };
    });
    return { seq: this.events.currentSeq(), turns };
  }

  setMessage(sessionId: string, message: TurnMessage): void {
    this.turnMessages.set(sessionId, message);
  }

  setScheduled(sessionId: string, scheduled: boolean): void {
    if (scheduled) this.scheduledTurns.add(sessionId);
    else this.scheduledTurns.delete(sessionId);
  }

  isScheduled(sessionId: string): boolean {
    return this.scheduledTurns.has(sessionId);
  }

  setSteps(sessionId: string, steps: readonly TurnStep[]): void {
    this.turnSteps.set(sessionId, steps);
  }

  /** Adds a sent piece of the block that the engine writes now. */
  addDraft(sessionId: string, text: string, startsBlock: boolean): void {
    this.turnDrafts.set(sessionId, (startsBlock ? "" : (this.turnDrafts.get(sessionId) ?? "")) + text);
  }

  endDraft(sessionId: string): void {
    this.turnDrafts.delete(sessionId);
  }

  setTask(task: BackgroundTask): void {
    // The engine names a task, so two chats may use the same id.
    this.tasks.set(`${task.sessionId}\n${task.taskId}`, task);
  }

  setClock(sessionId: string, clock: TurnClock): void {
    this.turnClocks.set(sessionId, clock);
  }

  clockOf(sessionId: string): TurnClock | undefined {
    return this.turnClocks.get(sessionId);
  }

  clearClock(sessionId: string): void {
    this.turnClocks.delete(sessionId);
  }

  /** A running turn ends after the turns that moved before it, so a front end shows its answer in the right place. */
  shiftTurn(sessionId: string, moved: number): void {
    const message = this.turnMessages.get(sessionId);
    if (message === undefined || moved === 0) return;
    this.turnMessages.set(sessionId, { ...message, turnIndex: message.turnIndex + moved });
    this.movedBeforeTurn.set(sessionId, (this.movedBeforeTurn.get(sessionId) ?? 0) + moved);
  }

  /**
   * Where the running turn started, when a branch delete put turns before it. Its vault snapshots carry
   * that index, so an undo still finds them. Empty when no turn moved.
   */
  ranInOf(current: SessionRecord): Pick<Turn, "ranIn"> | Record<string, never> {
    const moved = this.movedBeforeTurn.get(current.id) ?? 0;
    return moved === 0
      ? {}
      : { ranIn: { sessionId: current.id, turnIndex: current.turns.length - moved, engineSessionId: null } };
  }

  /** Forgets what a front end can ask about the turn, when its end event goes out. */
  forget(sessionId: string): void {
    for (const [key, task] of this.tasks) if (task.sessionId === sessionId) this.tasks.delete(key);
    this.turnSteps.delete(sessionId);
    this.turnDrafts.delete(sessionId);
    this.turnMessages.delete(sessionId);
  }

  /** Forgets the message, the schedule and the moved turns, after the work of the turn. */
  endRun(sessionId: string): void {
    this.turnMessages.delete(sessionId);
    this.scheduledTurns.delete(sessionId);
    this.movedBeforeTurn.delete(sessionId);
  }
}
