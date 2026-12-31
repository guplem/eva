import { chatKind } from "../../shared/chat-kind.ts";
import { defaultChatTitle } from "../../shared/chat-names.ts";
import type { EffortLevel, EngineName, ModelAlias, SessionMode } from "../../shared/engine-port.ts";
import type { ChatPromptStore } from "./chat-prompt-store.ts";
import type { MessageQueue } from "./message-queue.ts";
import type { SessionRecord, SessionStore } from "./session-store.ts";
import { assertOpen, pointAt, type HistoryPoint, type SessionTree } from "./session-tree.ts";

/** What a retry does with the files of a Project chat's clone (issue 523). */
export type RetryFiles = "keep" | "undo";

export interface NewSessionInput {
  readonly mode: SessionMode;
  readonly engine: EngineName;
  /** Without one, the default model of the chat's mode in the settings. */
  readonly model?: ModelAlias;
  /** Without one, the default effort of the chat's mode in the settings. */
  readonly effort?: EffortLevel;
  readonly startFolder: string;
  readonly source: SessionRecord["source"];
  readonly projectId?: string;
  readonly clone?: string;
  readonly telegramTopicId?: number;
  /** A fixed title, such as a schedule's name. Without one, the first message names the chat. */
  readonly title?: string;
  /** The Assistant chat that this Project chat does a work for. */
  readonly reportsTo?: string;
}

/** What the person's settings choose for a new chat. */
export interface ChatDefaults {
  readonly model: ModelAlias;
  readonly effort: EffortLevel;
}

export interface SessionCreationOptions {
  readonly store: SessionStore;
  readonly chatPrompts?: ChatPromptStore;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly chatDefaults?: (mode: SessionMode) => ChatDefaults;
}

/** Makes chats: a new one, a fork, the branch of a retry, and a branch in another clone. */
export class SessionCreation {
  private readonly options: SessionCreationOptions;
  private readonly tree: SessionTree;
  private readonly queue: MessageQueue;

  constructor(options: SessionCreationOptions, tree: SessionTree, queue: MessageQueue) {
    this.options = options;
    this.tree = tree;
    this.queue = queue;
  }

  createSession(input: NewSessionInput): SessionRecord {
    const defaults = this.options.chatDefaults?.(input.mode) ?? { model: "opus", effort: "medium" };
    const record: SessionRecord = {
      id: this.options.newId(),
      engineSessionId: this.options.newId(),
      engine: input.engine,
      mode: input.mode,
      modelAlias: input.model ?? defaults.model,
      effort: input.effort ?? defaults.effort,
      startFolder: input.startFolder,
      projectId: input.projectId ?? null,
      clone: input.clone ?? null,
      parentId: null,
      forkAtMessageId: null,
      forkFromEngineSessionId: null,
      title: input.title ?? defaultChatTitle,
      createdAt: this.options.now().toISOString(),
      lastTurnAt: null,
      source: input.source,
      telegramTopicId: input.telegramTopicId ?? null,
      historyLost: false,
      turns: [],
      seenTurns: 0,
      archived: false,
      remindAt: null,
      branchArchived: false,
      branchRemindAt: null,
      remindedAt: null,
      closed: false,
      continuedFrom: null,
      firstMessageDraft: null,
      pendingRestore: null,
      forkedFrom: null,
      reportsTo: input.reportsTo ?? null,
      forkName: null,
      pinnedPage: null,
      // A title from the start, such as a schedule's name, is no first line: no automatic name replaces it.
      titleByHand: input.title !== undefined,
      forkNameByHand: false,
      autoNames: [],
    };
    this.options.store.save(record);
    return record;
  }

  /** A new branch of a conversation, up to and including one message. Its first message starts it. */
  fork(sessionId: string, atMessageId: string): SessionRecord {
    const parent = this.tree.get(sessionId);
    assertOpen(parent);
    const record: SessionRecord = {
      ...this.createSession({
        mode: parent.mode,
        engine: parent.engine,
        model: parent.modelAlias,
        effort: parent.effort,
        startFolder: parent.startFolder,
        source: parent.source,
        ...(parent.projectId === null ? {} : { projectId: parent.projectId }),
        ...(parent.clone === null ? {} : { clone: parent.clone }),
      }),
      parentId: parent.id,
      forkAtMessageId: atMessageId,
      forkFromEngineSessionId: pointAt(parent, atMessageId).engineSessionId,
      title: parent.title,
    };
    // Now, not at its first turn: the parent can go before that (#1464).
    this.options.chatPrompts?.copy(parent.id, record.id);
    this.options.store.save(record);
    return record;
  }

  /**
   * Runs a turn again on a new branch; the old answer stays in its own branch. It returns the
   * branch at once: a long turn must not hold the request past the idle time-out of the server.
   */
  retry(sessionId: string, turnIndex: number, files: RetryFiles = "keep"): Promise<SessionRecord> {
    // A refusal still comes as a rejection, as the caller awaits it.
    return Promise.resolve().then(() => {
      const session = this.tree.get(sessionId);
      assertOpen(session);
      const turn = this.tree.turnOf(session, turnIndex);
      // Only a chat in a clone has files that a snapshot keeps. A chat in the vault undoes through the vault.
      const restore =
        files === "undo" && chatKind(session) === "project" ? this.tree.startSnapshotOf(session, turnIndex) : null;
      const created = this.retryBranch(session, turnIndex);
      const branch = restore === null ? created : { ...created, pendingRestore: restore };
      if (branch !== created) this.options.store.save(branch);
      // The send never rejects: a failure of the turn is its turn_failed event.
      void this.queue.sendAgain(branch.id, turn);
      return this.tree.get(branch.id);
    });
  }

  /**
   * A new chat in another clone that goes on from a point of a chat (issue 523). It is the root of
   * the chat tree of its clone, so closing or deleting the chat it came from leaves it.
   */
  createMovedBranch(
    fromSessionId: string,
    point: HistoryPoint | null,
    place: { readonly startFolder: string; readonly clone: string },
  ): SessionRecord {
    const from = this.tree.get(fromSessionId);
    assertOpen(from);
    const record: SessionRecord = {
      ...this.createSession({
        mode: from.mode,
        engine: from.engine,
        model: from.modelAlias,
        effort: from.effort,
        startFolder: place.startFolder,
        source: from.source,
        ...(from.projectId === null ? {} : { projectId: from.projectId }),
        clone: place.clone,
      }),
      forkFromEngineSessionId: point?.engineSessionId ?? null,
      title: from.title,
      // A new root takes the name of its chat, with the lock and the earlier names.
      titleByHand: this.tree.chatOf(from.id).titleByHand,
      autoNames: this.tree.chatOf(from.id).autoNames,
      forkedFrom: {
        sessionId: from.id,
        clone: from.clone,
        engineSessionId: point?.engineSessionId ?? null,
        atMessageId: point?.atMessageId ?? null,
      },
    };
    this.options.store.save(record);
    return record;
  }

  /**
   * The branch for a retry, with all the history before the turn. A failed turn has no message
   * to branch at, so the branch starts at the newest answer before it. A fork's history before
   * its own turns is in its parent.
   */
  private retryBranch(session: SessionRecord, turnIndex: number): SessionRecord {
    const earlier = session.turns.slice(0, turnIndex).findLast((turn) => turn.lastMessageId !== null);
    const atMessageId = earlier?.lastMessageId ?? null;
    if (atMessageId !== null) return this.fork(session.id, atMessageId);
    const parent = session.parentId === null ? undefined : this.options.store.get(session.parentId);
    if (parent !== undefined && session.forkAtMessageId !== null) return this.fork(parent.id, session.forkAtMessageId);
    return this.retryFromStart(session);
  }

  /** A chat that came from another clone keeps its history point, so its branch from the start keeps it too. */
  private retryFromStart(session: SessionRecord): SessionRecord {
    const moved = this.tree.movedPoint(session);
    const record: SessionRecord = {
      ...this.createSession({
        mode: session.mode,
        engine: session.engine,
        model: session.modelAlias,
        effort: session.effort,
        startFolder: session.startFolder,
        source: session.source,
      }),
      projectId: session.projectId,
      clone: session.clone,
      parentId: session.id,
      title: session.title,
      ...(moved === null ? {} : { forkFromEngineSessionId: moved.engineSessionId, forkedFrom: session.forkedFrom }),
    };
    this.options.store.save(record);
    return record;
  }
}
