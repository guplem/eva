import { cutTitle } from "../../shared/chat-names.ts";
import type { EffortLevel, EngineName, EnginePort, ModelAlias } from "../../shared/engine-port.ts";
import { EvaError } from "../../shared/errors.ts";
import type { Logger } from "../../shared/logger.ts";
import type { Redactor } from "../../shared/redaction.ts";
import type { SessionEvents } from "./session-events.ts";
import type { SessionRuntimes } from "./session-runtimes.ts";
import type { SessionRecord, SessionStore } from "./session-store.ts";
import { assertOpen, type SessionTree } from "./session-tree.ts";

export interface SessionChangesOptions {
  readonly store: SessionStore;
  readonly redactor: Redactor;
  readonly engines: readonly EnginePort[];
  readonly now: () => Date;
  readonly logger?: Logger;
}

/**
 * The changes of one chat that run no turn: its model, effort and engine, its pinned page, the seen
 * turns, the archive, the chat that it continues, and its close.
 */
export class SessionChanges {
  private readonly options: SessionChangesOptions;
  private readonly events: SessionEvents;
  private readonly tree: SessionTree;
  private readonly runtimes: SessionRuntimes;

  constructor(options: SessionChangesOptions, events: SessionEvents, tree: SessionTree, runtimes: SessionRuntimes) {
    this.options = options;
    this.events = events;
    this.tree = tree;
    this.runtimes = runtimes;
  }

  /**
   * Chooses the model of a chat's next turns. The engine session continues, so a change keeps the
   * history, but the next turn reads it again without the cache (lesson 41). A running turn keeps
   * the model it started with.
   */
  setModel(sessionId: string, model: ModelAlias): SessionRecord {
    const session = this.tree.get(sessionId);
    assertOpen(session);
    if (this.runtimes.isBusy(sessionId)) {
      throw new EvaError("session_busy", "The model of a chat cannot change while a turn runs.");
    }
    if (session.modelAlias === model) return session;
    const updated = { ...session, modelAlias: model };
    this.options.store.save(updated);
    this.events.emit(sessionId, { kind: "session_model_changed" });
    return updated;
  }

  /**
   * Chooses how much the model of a chat reasons. It changes no history and costs no cache, so it
   * can change at any time. A running turn keeps the effort it started with.
   */
  setEffort(sessionId: string, effort: EffortLevel): SessionRecord {
    const session = this.tree.get(sessionId);
    if (session.effort === effort) return session;
    const updated = { ...session, effort };
    this.options.store.save(updated);
    this.events.emit(sessionId, { kind: "session_model_changed" });
    return updated;
  }

  /** Chooses the engine of a chat before its first turn, as the composer's chip does. */
  setEngine(sessionId: string, engine: EngineName): SessionRecord {
    const session = this.tree.get(sessionId);
    // The fork's first turn continues its parent's engine session, which only that engine knows.
    // A chat from another clone with no engine history, as after a summary, may still choose.
    if (session.parentId !== null || session.forkFromEngineSessionId !== null)
      throw new EvaError("session_busy", "A fork keeps the engine of its chat.");
    if (session.turns.length > 0 || this.runtimes.isBusy(sessionId)) {
      throw new EvaError("session_busy", "The engine of a chat is chosen before its first message.");
    }
    if (!this.options.engines.some((candidate) => candidate.name === engine)) {
      throw new EvaError("engine_failed", `The engine ${engine} is not available.`);
    }
    const updated = { ...session, engine };
    this.options.store.save(updated);
    return updated;
  }

  /**
   * Pins a saved page beside one branch of a chat, or unpins it with null (#1130). A branch has one
   * pin, so a new pin replaces the old one. The caller saves the page first.
   */
  pinPage(sessionId: string, path: string | null): SessionRecord {
    const session = this.tree.get(sessionId);
    if (path !== null) assertPinnable(session);
    if (session.pinnedPage === path) return session;
    const updated = { ...session, pinnedPage: path };
    this.options.store.save(updated);
    // Every device shows the same column, not only the one where the person pressed Pin.
    this.events.emit(sessionId, { kind: "page_pinned", path });
    return updated;
  }

  /** Unpins a page that the person removed from every chat that pins it, so no column shows a gone page. */
  unpinEverywhere(path: string): void {
    for (const session of this.tree.list()) if (session.pinnedPage === path) this.pinPage(session.id, null);
  }

  /** Moves each pin of a page that a save moved to another place (#1379), so no column shows the old version. */
  repinEverywhere(from: string, to: string): void {
    for (const session of this.tree.list()) if (session.pinnedPage === from) this.pinPage(session.id, to);
  }

  /**
   * Records that the person saw the first `turnCount` turns of a chat. A page that loaded before
   * an answer sends an old count, so the count never goes back. It never goes past the stored
   * turns either, so a turn that ends later stays unseen.
   */
  markSeen(sessionId: string, turnCount: number): SessionRecord {
    const session = this.tree.get(sessionId);
    const seenTurns = Math.max(session.seenTurns, Math.min(turnCount, session.turns.length));
    if (seenTurns === session.seenTurns) return session;
    const updated = { ...session, seenTurns };
    this.options.store.save(updated);
    // Every device shows the chat as seen, not only the one where the person opened it.
    this.events.emit(sessionId, { kind: "session_seen", seenTurns });
    return updated;
  }

  /**
   * Marks the last turn of a chat as unseen again, so the person keeps it as a reminder (#1101). A chat with
   * an unseen turn, or with no turn, stays as it is.
   */
  markUnread(sessionId: string): SessionRecord {
    const session = this.tree.get(sessionId);
    const seenTurns = Math.max(0, session.turns.length - 1);
    if (seenTurns >= session.seenTurns) return session;
    const updated = { ...session, seenTurns };
    this.options.store.save(updated);
    this.events.emit(sessionId, { kind: "session_seen", seenTurns });
    return updated;
  }

  /**
   * Moves a chat to the archive, or brings it back. The web app archives the root chat, and its forks follow it.
   * With `remindAt`, the archived chat comes back by itself at that time (#1521). Without it, no reminder stays.
   */
  setArchived(sessionId: string, archived: boolean, remindAt: string | null = null): SessionRecord {
    const session = this.tree.get(sessionId);
    const due = archived && remindAt !== null ? this.futureTime(remindAt) : null;
    if (session.archived === archived && session.remindAt === due) return session;
    const updated = { ...session, archived, remindAt: due };
    this.options.store.save(updated);
    this.events.emit(sessionId, { kind: "session_archived", archived });
    return updated;
  }

  /**
   * Brings an archived chat back for a new message. Only a message from the person ends its reminder: a result
   * that Eva sends must not lose the time that the person chose.
   */
  showForMessage(sessionId: string, fromPerson: boolean): void {
    const session = this.tree.get(sessionId);
    if (fromPerson) {
      this.setArchived(sessionId, false);
      return;
    }
    if (!session.archived) return;
    this.options.store.save({ ...session, archived: false });
    this.events.emit(sessionId, { kind: "session_archived", archived: false });
  }

  /**
   * Brings back each chat whose reminder is due, with its last turn unseen, so the list and the notification
   * show it until the person opens it. A time that passed while Eva was off counts too.
   */
  wakeReminders(): void {
    const now = this.options.now();
    for (const session of this.tree.list()) {
      if (session.remindAt === null || Date.parse(session.remindAt) > now.getTime()) continue;
      try {
        this.options.store.save({
          ...session,
          archived: false,
          remindAt: null,
          remindedAt: now.toISOString(),
          seenTurns: Math.min(session.seenTurns, Math.max(0, session.turns.length - 1)),
        });
      } catch (error) {
        // Such as a full disk. The old record stays, so the next minute tries again.
        this.options.store.keep(session);
        this.options.logger?.log("warn", "Eva could not bring back a chat at its time.", {
          sessionId: session.id,
          reason: error instanceof Error ? error.message : String(error),
        });
        continue;
      }
      this.events.emit(session.id, { kind: "session_archived", archived: false, reminder: true });
    }
  }

  /** The time in the stored form. */
  private futureTime(time: string): string {
    const at = Date.parse(time);
    if (Number.isNaN(at) || at <= this.options.now().getTime())
      throw new EvaError("reminder_invalid", "Pick a time in the future.");
    return new Date(at).toISOString();
  }

  /**
   * Makes a new, empty chat go on from an old one (issue 522). The summary becomes the draft of its
   * first message: a model wrote it from text of other people, so the person reads it before it goes.
   */
  continueFrom(sessionId: string, fromSessionId: string, summary: string | null): SessionRecord {
    const session = this.tree.get(sessionId);
    const from = this.tree.get(fromSessionId);
    if (session.turns.length > 0 || this.runtimes.isActive(sessionId))
      throw new EvaError("session_busy", "Only a new chat can continue another chat.");
    const draft = summary === null ? null : this.options.redactor.redact(summary).trim();
    const updated: SessionRecord = {
      ...session,
      continuedFrom: from.id,
      firstMessageDraft: draft === null || draft.length === 0 ? null : draft,
      title: cutTitle(`${from.title} (continued)`),
      // The title says which chat this one goes on from, so no first line or model replaces it.
      titleByHand: true,
    };
    this.options.store.save(updated);
    return updated;
  }

  /**
   * Closes a chat and every fork of it, and returns their ids. Eva closes a chat when she reuses its
   * clone (issue 521): a later message would run on another task. The history stays.
   */
  close(sessionId: string): string[] {
    const ids = this.tree.treeOf(sessionId);
    if (ids.some((id) => this.runtimes.isActive(id)))
      throw new EvaError("session_busy", "Eva is still working in this chat. Try again when she finishes.");
    const closed = ids.filter((id) => !this.tree.get(id).closed);
    for (const id of closed) this.options.store.save({ ...this.tree.get(id), closed: true });
    for (const id of closed) this.events.emit(id, { kind: "session_closed" });
    return ids;
  }
}

/**
 * Only a chat with Eva pins a page (#1130). A Project chat is a clean wrapper of its harness: it gets
 * no prompt of Eva about pages, and its view has no pinned column.
 */
export function assertPinnable(session: SessionRecord): void {
  if (session.mode !== "assistant")
    throw new EvaError("page_not_pinnable", "Only a chat with Eva pins a page. A Project chat can save one.");
}
