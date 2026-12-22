import { SequenceCounter } from "../../shared/clock.ts";
import type { CoreEventPayload, EngineEventPayload, SessionEvent } from "../../shared/events.ts";
import type { Logger } from "../../shared/logger.ts";
import type { Redactor } from "../../shared/redaction.ts";
import { redactPayload } from "./event-redaction.ts";

export type EventListener = (event: SessionEvent) => void;

export interface SessionEventsOptions {
  readonly now: () => Date;
  readonly redactor: Redactor;
  readonly logger?: Logger;
}

/**
 * Sends the events of every chat to the front ends. It owns the listeners, the `seq` of the events,
 * and the reason of the last failed turn of each chat.
 */
export class SessionEvents {
  private readonly options: SessionEventsOptions;
  private readonly listeners: Set<EventListener>;
  /** The listeners whose last call threw, so their error is logged once. */
  private readonly brokenListeners: WeakSet<EventListener>;
  private readonly sequence: SequenceCounter;
  /** The last failure reason of each session, for the history. */
  private readonly lastFailure: Map<string, string>;

  constructor(options: SessionEventsOptions) {
    this.options = options;
    this.listeners = new Set();
    this.brokenListeners = new WeakSet();
    this.sequence = new SequenceCounter();
    this.lastFailure = new Map();
  }

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The `seq` of the last event, for a snapshot that a front end compares with its events (lesson 83). */
  currentSeq(): number {
    return this.sequence.current();
  }

  lastFailureOf(sessionId: string): string | undefined {
    return this.lastFailure.get(sessionId);
  }

  /** Forgets the last failure of a deleted chat. */
  forget(sessionId: string): void {
    this.lastFailure.delete(sessionId);
  }

  emit(sessionId: string, payload: EngineEventPayload | CoreEventPayload): void {
    const event = redactPayload(payload, this.options.redactor);
    if (event.kind === "turn_failed") this.lastFailure.set(sessionId, event.reason);
    const stamped: SessionEvent = {
      ...event,
      sessionId,
      seq: this.sequence.next(),
      at: this.options.now().toISOString(),
    };
    for (const listener of this.listeners) {
      // One broken front end must not break a turn, or keep the event from the other front ends.
      try {
        listener(stamped);
        this.brokenListeners.delete(listener);
      } catch (error) {
        // Once until it works again: a listener that fails on each event would fill the log.
        if (this.brokenListeners.has(listener)) continue;
        this.brokenListeners.add(listener);
        this.options.logger?.log("error", "A front end failed on a chat event.", {
          sessionId,
          kind: stamped.kind,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
}
