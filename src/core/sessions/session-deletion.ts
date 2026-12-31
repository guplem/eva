import { EvaError } from "../../shared/errors.ts";
import type { ChatPromptStore } from "./chat-prompt-store.ts";
import type { MessageQueue } from "./message-queue.ts";
import type { RunningTurns } from "./running-turns.ts";
import type { SessionEvents } from "./session-events.ts";
import type { SessionRuntimes } from "./session-runtimes.ts";
import type { SessionRecord, SessionStore } from "./session-store.ts";
import { branchesOf, newestOf, type SessionTree, type Turn } from "./session-tree.ts";
import type { StepDetailsStore } from "./step-details-store.ts";
import type { TurnSnapshots } from "./turn-snapshots.ts";

export interface SessionDeletionOptions {
  readonly store: SessionStore;
  readonly stepDetails?: StepDetailsStore;
  readonly chatPrompts?: ChatPromptStore;
}

export interface SessionDeletionParts {
  readonly events: SessionEvents;
  readonly tree: SessionTree;
  readonly runtimes: SessionRuntimes;
  readonly running: RunningTurns;
  readonly snapshots: TurnSnapshots;
  readonly queue: MessageQueue;
}

/**
 * Deletes a whole chat, or one branch of it, whose turns then move to the forks that share them. Each
 * part of the session manager that keeps something about a chat forgets it here.
 */
export class SessionDeletion {
  private readonly options: SessionDeletionOptions;
  private readonly events: SessionEvents;
  private readonly tree: SessionTree;
  private readonly runtimes: SessionRuntimes;
  private readonly running: RunningTurns;
  private readonly snapshots: TurnSnapshots;
  private readonly queue: MessageQueue;

  constructor(options: SessionDeletionOptions, parts: SessionDeletionParts) {
    this.options = options;
    this.events = parts.events;
    this.tree = parts.tree;
    this.runtimes = parts.runtimes;
    this.running = parts.running;
    this.snapshots = parts.snapshots;
    this.queue = parts.queue;
  }

  /**
   * Deletes a chat and every fork of it, and returns their ids. A fork left behind would point
   * at a parent that is gone. The engine keeps its own transcript. The snapshots of their turns go
   * too, unless the caller deletes the whole folder: git must not run in a folder that goes.
   */
  delete(sessionId: string, options: { readonly forgetSnapshots?: boolean } = {}): string[] {
    const ids = this.tree.treeOf(sessionId);
    // A queued message would run on a deleted record, so a gathered one refuses the delete too.
    if (ids.some((id) => this.runtimes.isActive(id)))
      throw new EvaError("session_busy", "Eva is still working in this chat. Try again when she finishes.");
    for (const id of options.forgetSnapshots === false ? [] : ids) this.snapshots.forgetSnapshots(this.tree.get(id));
    const moved = new Map(ids.map((id) => [id, this.tree.get(id).turns]));
    const chatId = this.tree.chatOf(sessionId).id;
    for (const id of ids) this.dropRecord(id);
    if (chatId !== sessionId) this.archiveIfNoBranchShows(chatId);
    // Only after the whole tree is gone: a front end that reloads the list must not find a fork.
    for (const id of ids)
      this.events.emit(id, { kind: "session_deleted", ...this.snapshotsOf(id, moved.get(id) ?? []) });
    return ids;
  }

  /**
   * Deletes one branch of a chat, and keeps its forks (issue 647). The oldest fork that shares its
   * history takes its place, with the turns that it shared. A later fork takes the turns that only it
   * shared, and forks from the heir. A branch with no fork goes as a whole chat.
   */
  deleteBranch(sessionId: string): { deleted: string[]; heirId: string | null } {
    const branch = this.tree.get(sessionId);
    // A stable sort: forks made in the same millisecond keep the order of the list.
    const forks = this.tree
      .list()
      .filter((session) => session.parentId === branch.id)
      .sort((first, second) => first.createdAt.localeCompare(second.createdAt));
    const [oldest] = forks;
    if (oldest === undefined) return { deleted: this.delete(sessionId), heirId: null };
    // A running turn would end on a record that is gone. A turn in a fork may run: it reads its
    // record again when it ends, so the turns that move before its own do not break it (issue 1312).
    if (this.runtimes.isActive(branch.id))
      throw new EvaError("session_busy", "Eva is still working in this chat. Try again when she finishes.");
    const heir = forks.find((fork) => fork.forkAtMessageId !== null) ?? oldest;
    // The heir shares the turns up to this index; -1 when it shares none.
    const shared = heir.forkAtMessageId === null ? -1 : sharedEnd(branch, heir.forkAtMessageId);
    const isRoot = branch.parentId === null;
    const updates: SessionRecord[] = [
      {
        ...movedTo(heir, branch, 0, shared),
        ...(isRoot ? chatFields(branch, heir) : {}),
        parentId: branch.parentId,
        forkAtMessageId: shared === -1 ? null : branch.forkAtMessageId,
        createdAt: branch.createdAt,
      },
    ];
    // The branches that took turns, each with the last turn that it shares, in the order of the history.
    // A later fork forks from the one before it, so no two branches hold the same moved turn.
    const receivers = [{ id: heir.id, end: shared }];
    const later = forks
      .filter((fork) => fork !== heir)
      .map((fork) => ({ fork, end: fork.forkAtMessageId === null ? -1 : sharedEnd(branch, fork.forkAtMessageId) }))
      .sort((first, second) => first.end - second.end);
    for (const { fork, end } of later) {
      if (end <= shared) {
        updates.push({ ...fork, parentId: heir.id });
        continue;
      }
      const parent = receivers.at(-1) ?? { id: heir.id, end: shared };
      // A fork at the same answer as the one before it takes no turn, so it holds no fork point of a later fork.
      if (end === parent.end) {
        updates.push({ ...fork, parentId: parent.id });
        continue;
      }
      receivers.push({ id: fork.id, end });
      updates.push({
        ...movedTo(fork, branch, parent.end + 1, end),
        parentId: parent.id,
        forkAtMessageId: branch.turns[parent.end]?.lastMessageId ?? heir.forkAtMessageId,
      });
    }
    const kept = Math.max(...receivers.map((receiver) => receiver.end));
    for (const update of updates) {
      const before = this.tree.get(update.id).turns.length;
      this.options.store.save(update);
      this.running.shiftTurn(update.id, update.turns.length - before);
    }
    // Other chats that name the branch, such as a Project chat that reports to it, now name the heir.
    for (const session of this.tree.list()) {
      const moved = {
        ...session,
        reportsTo: session.reportsTo === branch.id ? heir.id : session.reportsTo,
        continuedFrom: session.continuedFrom === branch.id ? heir.id : session.continuedFrom,
        forkedFrom:
          session.forkedFrom?.sessionId === branch.id
            ? { ...session.forkedFrom, sessionId: heir.id }
            : session.forkedFrom,
      };
      if (
        moved.reportsTo !== session.reportsTo ||
        moved.continuedFrom !== session.continuedFrom ||
        moved.forkedFrom !== session.forkedFrom
      )
        this.options.store.save(moved);
    }
    for (const { id, end } of receivers) if (end >= 0) this.options.stepDetails?.copy(branch.id, id);
    this.snapshots.forgetSnapshots({ ...branch, turns: branch.turns.slice(kept + 1) }, this.pendingRestores());
    this.dropRecord(branch.id);
    this.archiveIfNoBranchShows(heir.id);
    this.events.emit(branch.id, {
      kind: "session_deleted",
      heirId: heir.id,
      ...this.snapshotsOf(branch.id, branch.turns.slice(kept + 1)),
    });
    return { deleted: [branch.id], heirId: heir.id };
  }

  /**
   * The gone branches where some of these dropped turns ran (issue 647), so the vault can delete the
   * snapshots that no turn names any more. Empty when every turn ran in a branch that stays.
   */
  private snapshotsOf(ownId: string, dropped: SessionRecord["turns"]): { snapshotsOf?: string[] } {
    const gone = new Set(
      dropped.flatMap((turn) =>
        turn.ranIn === undefined ||
        turn.ranIn.sessionId === ownId ||
        this.options.store.get(turn.ranIn.sessionId) !== undefined
          ? []
          : [turn.ranIn.sessionId],
      ),
    );
    return gone.size === 0 ? {} : { snapshotsOf: [...gone] };
  }

  /** The snapshots that a branch still waits to bring back. */
  private pendingRestores(): Set<string> {
    return new Set(
      this.tree.list().flatMap((session) => (session.pendingRestore === null ? [] : [session.pendingRestore])),
    );
  }

  /**
   * When the last branch in the list goes, only branches that the person archived alone stay (#1589). The whole chat
   * then goes to the archive, on its newest branch, so the list shows no empty chat.
   */
  private archiveIfNoBranchShows(sessionId: string): void {
    const branches = branchesOf(this.tree, sessionId);
    const newest = newestOf(branches);
    if (newest === undefined || branches.some((branch) => !branch.branchArchived)) return;
    this.options.store.save({ ...newest, branchArchived: false, branchRemindAt: null });
    const chat = this.tree.chatOf(sessionId);
    if (!chat.archived) this.options.store.save({ ...chat, archived: true, remindAt: newest.branchRemindAt });
  }

  private dropRecord(id: string): void {
    this.options.store.delete(id);
    this.options.stepDetails?.delete(id);
    this.options.chatPrompts?.delete(id);
    this.runtimes.forget(id);
    this.events.forget(id);
    this.snapshots.forgetRefusal(id);
    this.queue.forget(id);
    this.running.endRun(id);
  }
}

/**
 * The index of the branch's turn with the message. Only a damaged file has a fork at a message that
 * the branch does not hold. The web app then shows the fork after the whole branch, so the fork takes it all.
 */
function sharedEnd(branch: SessionRecord, messageId: string): number {
  const index = branch.turns.findIndex((turn) => turn.lastMessageId === messageId);
  return index === -1 ? branch.turns.length - 1 : index;
}

/**
 * The fork with the branch's turns `from` to `to` before its own. Every moved turn keeps where it
 * ran, so its vault snapshots and its engine session stay found.
 */
function movedTo(fork: SessionRecord, branch: SessionRecord, from: number, to: number): SessionRecord {
  const taken = branch.turns.slice(from, to + 1).map((turn, offset) => ({
    ...turn,
    ranIn: {
      sessionId: turn.ranIn?.sessionId ?? branch.id,
      turnIndex: turn.ranIn?.turnIndex ?? from + offset,
      engineSessionId: turn.ranIn?.engineSessionId ?? branch.engineSessionId,
    },
  }));
  if (taken.length === 0) return fork;
  const own = fork.turns.map((turn, index): Turn => ({
    ...turn,
    ranIn: turn.ranIn ?? { sessionId: fork.id, turnIndex: index, engineSessionId: null },
  }));
  // The seen count is a count of first turns: an unseen moved turn makes the turns after it unseen too.
  const seenTaken = Math.max(0, Math.min(branch.seenTurns - from, taken.length));
  return {
    ...fork,
    turns: [...taken, ...own],
    // Its own turns are newer than the moved ones. With none yet, the moved turns are its activity,
    // so its chat keeps its place in the list.
    lastTurnAt: fork.lastTurnAt ?? taken.at(-1)?.at ?? null,
    seenTurns: seenTaken < taken.length ? seenTaken : taken.length + fork.seenTurns,
  };
}

/** The fields of a whole chat, which the heir of its first branch takes. */
function chatFields(branch: SessionRecord, heir: SessionRecord): Partial<SessionRecord> {
  return {
    title: branch.title,
    titleByHand: branch.titleByHand,
    autoNames: branch.autoNames,
    source: branch.source,
    telegramTopicId: branch.telegramTopicId,
    archived: branch.archived,
    remindAt: branch.remindAt,
    remindedAt: branch.remindedAt,
    continuedFrom: branch.continuedFrom,
    firstMessageDraft: branch.firstMessageDraft,
    reportsTo: branch.reportsTo,
    // An heir that shares no turn shares no history point either.
    forkedFrom: heir.forkAtMessageId === null ? heir.forkedFrom : branch.forkedFrom,
  };
}
