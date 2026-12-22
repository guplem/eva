import { isEvaError } from "../../shared/errors.ts";
import type { Logger } from "../../shared/logger.ts";
import type { Redactor } from "../../shared/redaction.ts";
import type { SessionEvents } from "./session-events.ts";
import type { SessionRecord, SessionStore } from "./session-store.ts";
import type { SessionTree } from "./session-tree.ts";
import { preparerOf, type TurnPreparer, type TurnPreparers } from "./turn-preparer.ts";

export interface TurnSnapshotsOptions {
  readonly store: SessionStore;
  readonly preparers: TurnPreparers;
  readonly newId: () => string;
  readonly redactor: Redactor;
  readonly logger?: Logger;
}

/**
 * The snapshots of a chat's files around its turns (issue 523): take one, bring one back, delete
 * them. The mode keeps the files. This class owns the refusal that each chat showed.
 */
export class TurnSnapshots {
  private readonly options: TurnSnapshotsOptions;
  private readonly events: SessionEvents;
  private readonly tree: SessionTree;
  /** The snapshot refusal that each chat showed in its turn (#1131), so it shows once, not at both snapshots. */
  private readonly lastRefusal: Map<string, string>;

  constructor(options: TurnSnapshotsOptions, events: SessionEvents, tree: SessionTree) {
    this.options = options;
    this.events = events;
    this.tree = tree;
    this.lastRefusal = new Map();
  }

  /** A new snapshot of the chat's folder, or null when the mode keeps none or it failed. The turn goes on. */
  async takeSnapshot(session: SessionRecord, preparer: TurnPreparer): Promise<string | null> {
    if (preparer.snapshot === undefined) return null;
    const id = this.options.newId();
    try {
      const kept = await preparer.snapshot(session, id);
      this.lastRefusal.delete(session.id);
      if (kept) return id;
    } catch (error) {
      // Eva runs no git in a repository whose git data could start a program, and the person must see why.
      if (isEvaError(error, "repository_refused") && this.lastRefusal.get(session.id) !== error.message) {
        this.lastRefusal.set(session.id, error.message);
        this.events.emit(session.id, { kind: "notice", text: this.options.redactor.redact(error.message) });
      }
      if (!isEvaError(error, "repository_refused")) this.lastRefusal.delete(session.id);
      this.options.logger?.log("warn", "Eva could not keep a snapshot of the files of a chat.", {
        sessionId: session.id,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    return null;
  }

  /**
   * Brings back the files that an undo retry asked for, while the turn holds the folder (issue 523).
   * A failed restore fails the turn and keeps the request, so the next message tries again.
   */
  async restorePending(session: SessionRecord, preparer: TurnPreparer): Promise<void> {
    const snapshot = this.tree.get(session.id).pendingRestore;
    if (snapshot === null || preparer.restore === undefined) return;
    // The files now can hold changes that the person made after the last turn: keep them first.
    const before = await this.takeSnapshot(session, preparer);
    if (before === null) throw new Error("Eva could not keep the files as they are now, so she did not undo them.");
    this.options.logger?.log("info", "Eva kept the files of a clone before an undo.", {
      sessionId: session.id,
      snapshot: before,
    });
    try {
      await preparer.restore(session, snapshot);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Eva could not bring back the files of this answer: ${reason}`, { cause: error });
    }
    this.options.store.save({ ...this.tree.get(session.id), pendingRestore: null });
  }

  /**
   * Lets the mode delete the snapshots of a chat's own turns. A branch's pending restore names a turn
   * of another chat, which may stay, so it is not among them. `keep` names the snapshots that another
   * branch still uses.
   */
  forgetSnapshots(session: SessionRecord, keep: ReadonlySet<string> = new Set()): void {
    const preparer = preparerOf(this.options.preparers, session);
    const ids = session.turns
      .flatMap((turn) => [turn.startSnapshot, turn.endSnapshot])
      .filter((id): id is string => id !== null && !keep.has(id));
    if (preparer.forget === undefined || ids.length === 0) return;
    try {
      preparer.forget(session, ids);
    } catch {
      // A snapshot left behind costs only a ref, which a reuse of the clone deletes.
    }
  }

  /** The next refusal of the chat shows again. */
  forgetRefusal(sessionId: string): void {
    this.lastRefusal.delete(sessionId);
  }
}
