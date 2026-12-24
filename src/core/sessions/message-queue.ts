import type { MessageOrigin, TurnMessage } from "../../shared/events.ts";
import type { Logger } from "../../shared/logger.ts";
import type { Redactor } from "../../shared/redaction.ts";
import { createBatch, redactReport, senderOf, type MessageOptions, type PendingBatch } from "./message-batch.ts";
import type { RunningTurns } from "./running-turns.ts";
import type { SessionChanges } from "./session-changes.ts";
import type { SessionEvents } from "./session-events.ts";
import type { SessionNames } from "./session-names.ts";
import type { SessionRuntime, SessionRuntimes } from "./session-runtimes.ts";
import type { SessionStore } from "./session-store.ts";
import { assertOpen, type SessionTree, type Turn } from "./session-tree.ts";
import type { TurnRunner } from "./turn-runner.ts";

/** `stopped`: the person stopped a turn of this run. */
export type IdleListener = (sessionId: string, state: { readonly stopped: boolean }) => void;

const maxFollowUps = 20;
/** The client ids that each chat keeps, so a message that a page sends again runs once (#945). */
const keptClientIds = 100;

/** The key of a taken-back message: no session id holds a line break. */
function withdrawnKey(sessionId: string, clientId: string): string {
  return `${sessionId}\n${clientId}`;
}

export interface MessageQueueOptions {
  readonly store: SessionStore;
  readonly now: () => Date;
  readonly redactor: Redactor;
  readonly gatherMs: number;
  readonly logger?: Logger;
}

export interface MessageQueueParts {
  readonly events: SessionEvents;
  readonly tree: SessionTree;
  readonly runtimes: SessionRuntimes;
  readonly running: RunningTurns;
  readonly names: SessionNames;
  readonly changes: SessionChanges;
  readonly runner: TurnRunner;
}

/**
 * The messages that wait in each chat. It gathers them, and runs one turn at a time per chat. It owns
 * the client ids that came or were taken back, and the listeners for a free chat.
 */
export class MessageQueue {
  private readonly options: MessageQueueOptions;
  private readonly events: SessionEvents;
  private readonly tree: SessionTree;
  private readonly runtimes: SessionRuntimes;
  private readonly running: RunningTurns;
  private readonly names: SessionNames;
  private readonly changes: SessionChanges;
  private readonly runner: TurnRunner;
  private readonly idleListeners: Set<IdleListener>;
  /**
   * The newest client ids of each chat, oldest first, with the promise of their first send. A page
   * that lost the answer sends a message again with the same id, and Eva must not run it twice (#945).
   */
  private readonly clientSends: Map<string, Map<string, Promise<void>>>;
  /** The newest messages that a page took back, oldest first, so a second tap after a lost answer still says yes (#1341). */
  private readonly withdrawnIds: Set<string>;

  constructor(options: MessageQueueOptions, parts: MessageQueueParts) {
    this.options = options;
    this.events = parts.events;
    this.tree = parts.tree;
    this.runtimes = parts.runtimes;
    this.running = parts.running;
    this.names = parts.names;
    this.changes = parts.changes;
    this.runner = parts.runner;
    this.idleListeners = new Set();
    this.clientSends = new Map();
    this.withdrawnIds = new Set();
  }

  /**
   * Calls the listener each time a session is free again: its turn, the queued turns and the
   * follow-ups of the mode have ended. A turn end alone does not say that Eva is done.
   */
  onIdle(listener: IdleListener): () => void {
    this.idleListeners.add(listener);
    return () => this.idleListeners.delete(listener);
  }

  /** Sends a message. It resolves when the session is free again: its turn, queued turns and follow-ups have ended. */
  send(sessionId: string, text: string, origin: MessageOrigin = "eva", options: MessageOptions = {}): Promise<void> {
    const { clientId } = options;
    if (clientId === undefined) return this.enqueue(sessionId, text, origin, options).done;
    // The person took this message back, so a late copy of its send runs nothing (#1341).
    if (this.withdrawnIds.has(withdrawnKey(sessionId, clientId))) return Promise.resolve();
    const sent = this.clientSends.get(sessionId) ?? new Map<string, Promise<void>>();
    const first = sent.get(clientId);
    if (first !== undefined) return first;
    const done = this.enqueue(sessionId, text, origin, options).done;
    sent.set(clientId, done);
    // A page tries a message for a few minutes at most, so the newest ids are enough.
    if (sent.size > keptClientIds) sent.delete(sent.keys().next().value ?? "");
    this.clientSends.set(sessionId, sent);
    return done;
  }

  /** True when a message with this client id came to the chat already, so a send of it again runs nothing. */
  knowsClientId(sessionId: string, clientId: string): boolean {
    if (this.withdrawnIds.has(withdrawnKey(sessionId, clientId))) return true;
    return this.clientSends.get(sessionId)?.has(clientId) ?? false;
  }

  /**
   * True when a turn started with the message of this client id, so that turn shows it. A message
   * that waits in line behind a running turn is known, but no turn shows it yet.
   */
  startedClientId(sessionId: string, clientId: string): boolean {
    if (!this.knowsClientId(sessionId, clientId)) return false;
    const waiting = this.runtimes.find(sessionId)?.pending?.messages ?? [];
    return !waiting.some((message) => message.clientId === clientId);
  }

  /**
   * Takes back a message that waits in line, by its client id, so Eva never runs it (#1341). False
   * only when its turn started already. An id that Eva never got, such as before a restart, never runs.
   */
  withdraw(sessionId: string, clientId: string): boolean {
    const runtime = this.runtimes.find(sessionId);
    const batch = runtime?.pending ?? null;
    if (this.withdrawnIds.has(withdrawnKey(sessionId, clientId))) return true;
    const index = batch?.messages.findIndex((message) => message.clientId === clientId) ?? -1;
    const message = batch?.messages[index];
    if (runtime === undefined || batch === null || message === undefined) {
      if (this.knowsClientId(sessionId, clientId)) return false;
      this.noteWithdrawn(sessionId, clientId);
      return true;
    }
    // A follow-up of the mode is a text with no message, so the message's own text goes by its place among equals.
    const equalsBefore = batch.messages.slice(0, index).filter((earlier) => earlier.text === message.text).length;
    const textIndex = batch.texts.map((text, at) => ({ text, at })).filter(({ text }) => text === message.text)[
      equalsBefore
    ]?.at;
    batch.messages.splice(index, 1);
    if (textIndex !== undefined) batch.texts.splice(textIndex, 1);
    // The id stays known, so a late copy of this send runs nothing. A page whose answer got lost taps again.
    this.noteWithdrawn(sessionId, clientId);
    if (batch.texts.length > 0) return true;
    runtime.pending = null;
    if (runtime.timer !== null) {
      clearTimeout(runtime.timer);
      runtime.timer = null;
    }
    batch.resolve();
    return true;
  }

  private noteWithdrawn(sessionId: string, clientId: string): void {
    this.withdrawnIds.add(withdrawnKey(sessionId, clientId));
    if (this.withdrawnIds.size > keptClientIds) this.withdrawnIds.delete(this.withdrawnIds.values().next().value ?? "");
  }

  /** Sends the message of a stored turn again, as a retry does, with the sender that the turn had. */
  sendAgain(sessionId: string, turn: Turn): Promise<void> {
    const { fromEva, projectReports, personText } = turn;
    // The live event names one result, so a front end shows its summary instead of the raw text.
    const report = fromEva ? projectReports[0] : undefined;
    return this.send(sessionId, turn.userText, "eva", {
      sender: { fromEva, projectReports, personText },
      ...(report === undefined ? {} : { projectReport: report }),
      ...(fromEva ? {} : { fromPerson: true }),
    });
  }

  /**
   * Sends a message, as `send` does. It resolves to the failure reason of the turn that carried
   * the message, or null. A send never rejects, and a later turn of the chat must not count.
   * A stop of the person is null too: the person chose it, so it is no failure.
   */
  async sendWithResult(sessionId: string, text: string, origin: MessageOrigin): Promise<string | null> {
    const batch = this.enqueue(sessionId, text, origin);
    await batch.done;
    return batch.outcome.stopped ? null : batch.outcome.failure;
  }

  /** Forgets the client ids of a deleted chat. */
  forget(sessionId: string): void {
    this.clientSends.delete(sessionId);
  }

  private enqueue(sessionId: string, text: string, origin: MessageOrigin, options: MessageOptions = {}): PendingBatch {
    assertOpen(this.tree.get(sessionId));
    // A new answer must not hide in the archive. A retry has the origin of Eva, but the person asked for it.
    const fromPerson = origin === "api" || origin === "telegram" || options.fromPerson === true;
    this.changes.showForMessage(this.tree.chatOf(sessionId).id, fromPerson);
    this.names.nameByFirstLine(sessionId, text);
    const runtime = this.runtimes.of(sessionId);
    const batch = runtime.pending ?? createBatch();
    runtime.pending = batch;
    batch.texts.push(text);
    const { projectReport } = options;
    batch.messages.push({
      text,
      origin,
      ...(options.fromPerson === true ? { fromPerson: true } : {}),
      ...(options.sender === undefined ? {} : { sender: options.sender }),
      ...(options.clientId === undefined ? {} : { clientId: options.clientId }),
      ...(projectReport === undefined ? {} : { projectReport: redactReport(projectReport, this.options.redactor) }),
    });
    this.runtimes.noteActivity(sessionId);
    if (!runtime.busy) this.startGathering(sessionId, runtime);
    return batch;
  }

  /** Waits a moment for more messages, then runs the turn (lesson 51). */
  private startGathering(sessionId: string, runtime: SessionRuntime): void {
    if (runtime.timer !== null) return;
    runtime.timer = setTimeout(() => {
      runtime.timer = null;
      void this.drain(sessionId);
    }, this.options.gatherMs);
  }

  private logAfterTurnError(sessionId: string, error: unknown): void {
    this.options.logger?.log("error", "The work after a turn failed.", {
      sessionId,
      reason: error instanceof Error ? error.message : String(error),
    });
  }

  private async drain(sessionId: string): Promise<void> {
    const runtime = this.runtimes.of(sessionId);
    if (runtime.busy) return;
    const handled: PendingBatch[] = [];
    let followUps = 0;
    let scheduledRun = false;
    // The busy flag is set with no await before it, so a second drain can never start (lesson 49).
    runtime.busy = true;
    try {
      while (runtime.pending !== null) {
        const batch = runtime.pending;
        runtime.pending = null;
        handled.push(batch);
        // A new message after a stop is new work, so the stop no longer counts. A follow-up of the mode has no message.
        if (batch.messages.length > 0) runtime.stopped = false;
        // When the turn starts, not at the send: a message sent during a turn joins the next one
        // (lesson 114), so a front end shows each message just before its own answer.
        for (const { text, origin, projectReport } of batch.messages)
          this.events.emit(sessionId, {
            kind: "message_received",
            text,
            origin,
            ...(projectReport === undefined ? {} : { projectReport }),
          });
        const prompt = batch.texts.join("\n\n");
        const sender = senderOf(batch, this.options.redactor);
        const message: TurnMessage = {
          userText: this.options.redactor.redact(prompt),
          ...sender,
          turnIndex: this.options.store.get(sessionId)?.turns.length ?? 0,
          clientIds: batch.messages.flatMap((sent) => sent.clientId ?? []),
          startedAt: this.options.now().toISOString(),
        };
        this.running.setMessage(sessionId, message);
        // A follow-up of the mode has no message, so it belongs to the run that it follows.
        if (batch.messages.length > 0) scheduledRun = batch.messages.every((sent) => sent.origin === "schedule");
        this.running.setScheduled(sessionId, scheduledRun);
        this.events.emit(sessionId, { kind: "turn_started", message });
        let followUp: string | null = null;
        try {
          followUp = await this.runner.runTurn(sessionId, prompt, sender, batch.outcome);
          // Telegram showed the answer where the person asked, so the web app must not show it as unread.
          // A follow-up of the mode has no message, so its answer stays unread.
          const fromTelegram =
            batch.messages.length > 0 && batch.messages.every((message) => message.origin === "telegram");
          const recorded = this.options.store.get(sessionId);
          if (fromTelegram && recorded !== undefined) this.changes.markSeen(sessionId, recorded.turns.length);
        } catch (error) {
          // The turn sent its end event already. Only the work after it failed, such as a save, so
          // the messages that wait still get their turn.
          this.logAfterTurnError(sessionId, error);
        } finally {
          // The end event forgets the message too. This also covers a turn that throws before it.
          this.running.endRun(sessionId);
        }
        // After a stop, the person wants Eva to end the work, not to go on with the mode's next step.
        if (followUp !== null && !runtime.stopped && followUps < maxFollowUps) {
          followUps += 1;
          runtime.pending ??= createBatch();
          runtime.pending.texts.unshift(followUp);
        }
      }
    } catch (error) {
      // Nobody awaits the drain, so a rejection would go nowhere.
      this.logAfterTurnError(sessionId, error);
    } finally {
      runtime.busy = false;
      // A batch that came while the chat was busy set no timer. Without one, it waits for good,
      // and the chat stays active, which blocks a delete and a restart for an update.
      if (runtime.pending !== null) this.startGathering(sessionId, runtime);
      const stopped = runtime.stopped;
      runtime.stopped = false;
      for (const listener of this.idleListeners) {
        // A listener's failure must never keep the senders waiting.
        try {
          listener(sessionId, { stopped });
        } catch {
          // The listener logs its own problems.
        }
      }
      for (const batch of handled) batch.resolve();
    }
  }
}
