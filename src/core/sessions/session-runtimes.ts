import type { CoreEventPayload } from "../../shared/events.ts";
import type { PendingBatch } from "./message-batch.ts";
import type { SessionStore } from "./session-store.ts";

export interface SessionRuntime {
  busy: boolean;
  /** From the start of a turn to its end event. The busy flag also covers the work after the turn, such as the vault sync. */
  turnRunning: boolean;
  /** Stops the running turn; null when no turn runs. */
  controller: AbortController | null;
  timer: ReturnType<typeof setTimeout> | null;
  pending: PendingBatch | null;
  /** True after a stop, until the session is free again. */
  stopped: boolean;
  /** Adds project work to the running turn as one of its tasks; null when no turn runs. */
  addProjectWork: ((work: ProjectWorkStarted) => void) | null;
}

export type ProjectWorkStarted = Extract<CoreEventPayload, { kind: "project_work_started" }>;

export interface SessionRuntimesOptions {
  readonly store: SessionStore;
  readonly now: () => Date;
}

/**
 * What each chat does now: free, busy, stopped, or with messages that wait. It owns one runtime for
 * each chat, which the message queue and the turn runner change, and the time of its last activity.
 */
export class SessionRuntimes {
  private readonly options: SessionRuntimesOptions;
  private readonly runtimes: Map<string, SessionRuntime>;
  /** The last message or turn start of each chat, in ms. The record keeps only the turn ends. */
  private readonly lastActivity: Map<string, number>;

  constructor(options: SessionRuntimesOptions) {
    this.options = options;
    this.runtimes = new Map();
    this.lastActivity = new Map();
  }

  /** The runtime of a chat that did something since Eva started. */
  find(sessionId: string): SessionRuntime | undefined {
    return this.runtimes.get(sessionId);
  }

  /** The runtime of a chat, made at its first use. */
  of(sessionId: string): SessionRuntime {
    let runtime = this.runtimes.get(sessionId);
    if (runtime === undefined) {
      runtime = {
        busy: false,
        turnRunning: false,
        controller: null,
        timer: null,
        pending: null,
        stopped: false,
        addProjectWork: null,
      };
      this.runtimes.set(sessionId, runtime);
    }
    return runtime;
  }

  isBusy(sessionId: string): boolean {
    return this.runtimes.get(sessionId)?.busy ?? false;
  }

  /** A front end reads the list again on a turn end event, so this is already false when that event goes out. */
  isTurnRunning(sessionId: string): boolean {
    return this.runtimes.get(sessionId)?.turnRunning ?? false;
  }

  /** Busy, or holding a gathered message whose turn has not started yet. */
  isActive(sessionId: string): boolean {
    const runtime = this.runtimes.get(sessionId);
    return runtime !== undefined && (runtime.busy || runtime.pending !== null);
  }

  /** True when the chat was created, got a message, or started or ended a turn in the last `ms`. */
  hadActivityWithin(sessionId: string, ms: number): boolean {
    const record = this.options.store.get(sessionId);
    if (record === undefined) return false;
    const times = [Date.parse(record.createdAt), this.lastActivity.get(sessionId) ?? Number.NaN];
    if (record.lastTurnAt !== null) times.push(Date.parse(record.lastTurnAt));
    const last = Math.max(...times.filter((time) => !Number.isNaN(time)));
    return this.options.now().getTime() - last < ms;
  }

  /** A message came or a turn started now. */
  noteActivity(sessionId: string): void {
    this.lastActivity.set(sessionId, this.options.now().getTime());
  }

  /** The messages that wait for the running turn to end. They run together as the next turn. */
  waitingMessages(sessionId: string): number {
    const runtime = this.runtimes.get(sessionId);
    return runtime?.busy === true ? (runtime.pending?.messages.length ?? 0) : 0;
  }

  /** Stops the running turn of a chat. False when no turn runs. */
  stop(sessionId: string): boolean {
    const controller = this.runtimes.get(sessionId)?.controller ?? null;
    if (controller === null) return false;
    const runtime = this.runtimes.get(sessionId);
    if (runtime !== undefined) runtime.stopped = true;
    controller.abort();
    return true;
  }

  /** Forgets a deleted chat. */
  forget(sessionId: string): void {
    this.runtimes.delete(sessionId);
    this.lastActivity.delete(sessionId);
  }
}
