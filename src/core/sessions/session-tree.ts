/** How the chats and their branches hang together, and which history a branch goes on from. */
import type { TurnHistory } from "../../shared/engine-port.ts";
import { EvaError } from "../../shared/errors.ts";
import type { SessionRecord, SessionStore } from "./session-store.ts";

/** Where a branch's history goes on from: a message of an engine session. */
export interface HistoryPoint {
  readonly engineSessionId: string;
  readonly atMessageId: string;
}

export type Turn = SessionRecord["turns"][number];

export interface SessionTreeOptions {
  readonly store: SessionStore;
}

/** Every branch of the chat that a branch belongs to, the first chat first. */
export function branchesOf(tree: SessionTree, sessionId: string): SessionRecord[] {
  return tree.treeOf(tree.chatOf(sessionId).id).map((id) => tree.get(id));
}

/** The branch with the newest turn. The first one wins a tie. */
export function newestOf(branches: readonly SessionRecord[]): SessionRecord | undefined {
  return branches.reduce<SessionRecord | undefined>(
    (newest, branch) =>
      newest === undefined || (branch.lastTurnAt ?? "") > (newest.lastTurnAt ?? "") ? branch : newest,
    undefined,
  );
}

/** Reads the chats and the tree of their branches. It owns no state, and it changes no record. */
export class SessionTree {
  private readonly options: SessionTreeOptions;

  constructor(options: SessionTreeOptions) {
    this.options = options;
  }

  get(sessionId: string): SessionRecord {
    const record = this.options.store.get(sessionId);
    if (record === undefined) throw new EvaError("session_not_found", `No session ${sessionId}.`);
    return record;
  }

  list(): SessionRecord[] {
    return this.options.store.list();
  }

  /** A chat and every fork of it, through every level. */
  treeOf(sessionId: string): string[] {
    this.get(sessionId);
    const ids = [sessionId];
    // The loop also visits the ids that it adds, so it walks the whole tree.
    for (const parentId of ids) {
      for (const session of this.list()) if (session.parentId === parentId) ids.push(session.id);
    }
    return ids;
  }

  /** The chat that a branch belongs to: the chat itself, or the chat that a fork branches from. */
  chatOf(sessionId: string): SessionRecord {
    return this.rootOf(this.get(sessionId));
  }

  /** The chat that a fork branches from, through every level. A missing parent ends the walk. */
  private rootOf(session: SessionRecord): SessionRecord {
    let root = session;
    // The bound stops a loop of parents, which only a damaged file can hold.
    for (let depth = 0; root.parentId !== null && depth < 1000; depth += 1) {
      const parent = this.options.store.get(root.parentId);
      if (parent === undefined) break;
      root = parent;
    }
    return root;
  }

  /**
   * Every turn that a branch's engine session holds, oldest first: the parent's turns up to the
   * fork point, then the branch's own. A retry from the start keeps none of its parent's turns.
   */
  branchTurns(sessionId: string): SessionRecord["turns"] {
    const chain: SessionRecord[] = [];
    // The bound stops a loop of parents, which only a damaged file can hold.
    for (let session: SessionRecord | undefined = this.get(sessionId); session !== undefined && chain.length < 1000;) {
      chain.unshift(session);
      session = session.parentId === null ? undefined : this.options.store.get(session.parentId);
    }
    const turns: SessionRecord["turns"][number][] = [];
    for (const [index, session] of chain.entries()) {
      const forkAt = chain[index + 1]?.forkAtMessageId;
      if (forkAt === undefined) turns.push(...session.turns);
      else if (forkAt === null) turns.length = 0;
      else {
        const end = session.turns.findIndex((turn) => turn.lastMessageId === forkAt);
        turns.push(...session.turns.slice(0, end + 1));
      }
    }
    return turns;
  }

  turnOf(session: SessionRecord, turnIndex: number): SessionRecord["turns"][number] {
    const turn = session.turns[turnIndex];
    if (turn === undefined)
      throw new EvaError("session_not_found", `Session ${session.id} has no turn ${String(turnIndex)}.`);
    return turn;
  }

  /** The snapshot of the files before a turn, for a retry that undoes it. */
  startSnapshotOf(session: SessionRecord, turnIndex: number): string {
    const snapshot = this.turnOf(session, turnIndex).startSnapshot;
    if (snapshot === null)
      throw new EvaError("snapshot_missing", "Eva kept no snapshot of the files before this answer.");
    return snapshot;
  }

  /** The snapshot of the files after the answer with this message, for a fork at it. */
  endSnapshotAt(sessionId: string, atMessageId: string): string {
    const turn = this.get(sessionId).turns.find((candidate) => candidate.lastMessageId === atMessageId);
    if (turn?.endSnapshot === null || turn?.endSnapshot === undefined)
      throw new EvaError("snapshot_missing", "Eva kept no snapshot of the files at this answer.");
    return turn.endSnapshot;
  }

  /**
   * Where a retry of a turn goes on from: the newest answer before it in the branch, or the point
   * that the branch itself started from. Null: the retry starts with no history.
   */
  retryPoint(sessionId: string, turnIndex: number): HistoryPoint | null {
    const session = this.get(sessionId);
    this.turnOf(session, turnIndex);
    const earlier = session.turns.slice(0, turnIndex).findLast((turn) => turn.lastMessageId !== null)?.lastMessageId;
    if (earlier !== undefined && earlier !== null) return pointAt(session, earlier);
    const parent = session.parentId === null ? undefined : this.options.store.get(session.parentId);
    if (parent !== undefined && session.forkAtMessageId !== null) return pointAt(parent, session.forkAtMessageId);
    return this.movedPoint(session);
  }

  /** The history point at an answer of a branch, in the engine session that holds it (issue 647). */
  historyPointAt(sessionId: string, atMessageId: string): HistoryPoint {
    return pointAt(this.get(sessionId), atMessageId);
  }

  /** The history point of a chat that came from another clone, or of a branch of it that starts at the start. */
  movedPoint(session: SessionRecord): HistoryPoint | null {
    const from = session.forkedFrom;
    if (from?.engineSessionId === undefined || from.engineSessionId === null || from.atMessageId === null) return null;
    return { engineSessionId: from.engineSessionId, atMessageId: from.atMessageId };
  }
}

/** Eva closes a chat when she reuses its clone (issue 521), so it takes no message and no branch. */
export function assertOpen(session: SessionRecord): void {
  if (session.closed)
    throw new EvaError("session_closed", "This chat is closed, because Eva reused its clone. Start a new chat.");
}

/** What the engine continues in the next turn of a branch. */
export function historyOf(session: SessionRecord): TurnHistory {
  if (session.historyLost) return { kind: "new", engineSessionId: session.engineSessionId };
  const own = session.turns.filter(ranHere);
  if (own.some((turn) => turn.failure === null)) {
    return { kind: "continue", engineSessionId: session.engineSessionId };
  }
  // A fork that took turns from a deleted branch, and ran none yet, goes on from the last one.
  const moved = session.turns.findLast((turn) => !ranHere(turn) && turn.lastMessageId !== null);
  if (moved !== undefined && moved.lastMessageId !== null)
    return { kind: "fork", fromEngineSessionId: engineOf(session, moved), atMessageId: moved.lastMessageId };
  // A fork learns its engine id only from a finished turn, so after a failed fork turn it forks again.
  // A chat from another clone keeps its point in `forkedFrom`: it is no branch of a chat here.
  const forkAt = session.forkAtMessageId ?? session.forkedFrom?.atMessageId ?? null;
  if (session.forkFromEngineSessionId !== null && forkAt !== null) {
    return { kind: "fork", fromEngineSessionId: session.forkFromEngineSessionId, atMessageId: forkAt };
  }
  // A failed or stopped turn may have created the engine session already. A second "new"
  // with the same id would then fail on every later message.
  if (own.length > 0) return { kind: "continue", engineSessionId: session.engineSessionId };
  return { kind: "new", engineSessionId: session.engineSessionId };
}

/** False for a turn that a delete moved here from another engine session (issue 647). */
function ranHere(turn: Turn): boolean {
  return (turn.ranIn?.engineSessionId ?? null) === null;
}

/** The engine session that holds a turn: where a moved turn ran, or the branch's own. */
function engineOf(session: SessionRecord, turn: Turn): string {
  return turn.ranIn?.engineSessionId ?? session.engineSessionId;
}

/** The history point at a message of a branch, in the engine session that holds it. */
export function pointAt(session: SessionRecord, messageId: string): HistoryPoint {
  const turn = session.turns.find((candidate) => candidate.lastMessageId === messageId);
  return {
    engineSessionId: turn === undefined ? session.engineSessionId : engineOf(session, turn),
    atMessageId: messageId,
  };
}
