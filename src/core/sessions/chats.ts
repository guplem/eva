import { chatKind } from "../../shared/chat-kind.ts";
import type { EngineName, SessionMode } from "../../shared/engine-port.ts";
import { EvaError } from "../../shared/errors.ts";
import { checkMentions, withBaseNames } from "../projects/clone-files.ts";
import type { BranchResult, ForkFiles, RetryChoice } from "../projects/project-branches.ts";
import type { NewChatInput, ProjectWork } from "../projects/project-work.ts";
import type { LiveSettings } from "../settings/live-settings.ts";
import type { UndoPreview } from "../vault/vault-snapshots.ts";
import type { VaultUpkeep } from "../vault/vault-upkeep.ts";
import { requireVault } from "../vault/vault-presence.ts";
import type { ChatNamer } from "./chat-namer.ts";
import type { ChatSummarizer } from "./chat-summary.ts";
import { answersToUndo } from "./retry-undo.ts";
import type { ChatDefaults } from "./session-creation.ts";
import type { SessionManager } from "./session-manager.ts";
import type { SessionRecord } from "./session-store.ts";

export interface ChatsOptions {
  readonly sessions: SessionManager;
  readonly projectWork: Pick<ProjectWork, "gitState" | "createSession" | "fork" | "retry">;
  readonly vaultPath: string | null;
  /** The start value of the default engine. */
  readonly defaultEngine: EngineName;
  readonly live: Pick<LiveSettings, "config">;
  /** Null when no vault is configured. */
  readonly namer: Pick<ChatNamer, "nameFromChat"> | null;
  readonly summarizer: Pick<ChatSummarizer, "summarize">;
  readonly vault: Pick<VaultUpkeep, "undoPreview" | "undo">;
  /** Saves the outward actions that the person allows for good. */
  readonly updateSettings: (patch: Readonly<Record<string, unknown>>) => unknown;
}

/** What the person does with a chat: start it, fork it, retry a turn, go on from a summary, name it and allow its requests. */
export class Chats {
  private readonly options: ChatsOptions;

  constructor(options: ChatsOptions) {
    this.options = options;
  }

  /** The model and effort from Settings for a new chat of a mode, read at each call (#1261). */
  defaults(mode: SessionMode): ChatDefaults {
    const engines = this.options.live.config.engines;
    return mode === "project"
      ? { model: engines.projectDefaultModel, effort: engines.projectDefaultEffort }
      : { model: engines.defaultModel, effort: engines.defaultEffort };
  }

  /** Starts an Assistant chat in the vault. */
  createAssistant(input: NewChatInput): SessionRecord {
    const vaultPath = requireVault(this.options.vaultPath);
    return this.options.sessions.createSession({
      mode: "assistant",
      engine: input.engine ?? this.options.defaultEngine,
      ...(input.model === undefined ? {} : { model: input.model }),
      ...(input.effort === undefined ? {} : { effort: input.effort }),
      startFolder: vaultPath,
      source: input.source,
      ...(input.telegramTopicId === undefined ? {} : { telegramTopicId: input.telegramTopicId }),
      ...(input.title === undefined ? {} : { title: input.title }),
    });
  }

  /** What the undo before a retry of this turn would do now (#525). A Project chat has nothing to undo. */
  undoPreview(sessionId: string, turnIndex: number): Promise<UndoPreview> {
    this.options.sessions.get(sessionId);
    return this.options.vault.undoPreview(answersToUndo(this.options.sessions.list(), sessionId, turnIndex));
  }

  /**
   * Runs a turn again on a new branch. With `undo`, Eva first restores the files that the answers
   * from this turn on changed. A failed undo refuses the retry, so the person sees why.
   */
  async retryTurn(sessionId: string, turnIndex: number, undo: boolean): Promise<SessionRecord> {
    const answers = undo ? answersToUndo(this.options.sessions.list(), sessionId, turnIndex) : [];
    if (answers.length > 0) await this.options.vault.undo(answers);
    return this.options.sessions.retry(sessionId, turnIndex);
  }

  /**
   * Opens a new chat that goes on from a summary of another chat (issue 522). An Assistant chat
   * goes on in the vault, and a Project chat in a clone that the usual choice picks. A failed
   * summary still opens the chat, with no draft, and gives the reason.
   */
  async continueFromSummary(
    sessionId: string,
    source: SessionRecord["source"],
  ): Promise<{ readonly session: SessionRecord; readonly summaryFailure: string | null }> {
    const old = this.options.sessions.get(sessionId);
    // A specialist folder is no repository: git there would read the vault (#703).
    const gitState = chatKind(old) === "project" ? await this.options.projectWork.gitState(old.startFolder) : null;
    const summary = await this.options.summarizer.summarize({
      engine: old.engine,
      model: old.modelAlias,
      // A chat in a clone must never learn a vault folder from its own summary (#706).
      turns: this.options.sessions
        .branchTurns(old.id)
        .map((turn) => (old.clone === null ? turn : { ...turn, userText: withBaseNames(turn.userText) })),
      gitState,
    });
    // The summary takes long, and the person may delete the old chat meanwhile: then no new chat opens.
    this.options.sessions.get(old.id);
    const input = { source, model: old.modelAlias, effort: old.effort, engine: old.engine };
    let created: SessionRecord;
    if (old.mode === "assistant") created = this.createAssistant(input);
    else if (old.projectId === null) throw new EvaError("project_not_found", "This Project chat names no project.");
    else created = await this.options.projectWork.createSession({ ...input, projectId: old.projectId });
    return {
      session: this.options.sessions.continueFrom(created.id, old.id, summary.ok ? summary.text : null),
      summaryFailure: summary.ok ? null : summary.reason,
    };
  }

  /**
   * Names a chat or one fork from the turns of a branch, by the chat name settings (#996, #1288).
   * "chat" renames the whole chat, and "fork" names the branch itself. The person asked for it, so a
   * Telegram topic follows it, and it removes the lock that a rename by hand set.
   */
  async renameAutomatically(branchId: string, target: "chat" | "fork"): Promise<SessionRecord> {
    const namer = this.options.namer;
    if (namer === null) throw new EvaError("vault_not_found", "Eva needs a vault to name a chat.");
    const branch = this.options.sessions.get(branchId);
    const named = target === "fork" ? branch : this.options.sessions.chatOf(branch.id);
    const result = await namer.nameFromChat({
      engine: branch.engine,
      model: branch.modelAlias,
      turns: this.options.sessions.branchTurns(branch.id),
      currentName: target === "fork" ? branch.forkName : named.title,
      earlierNames: named.autoNames,
    });
    if (!result.ok) throw new EvaError("engine_failed", result.reason);
    // The call takes a while, and the person may delete the chat meanwhile: then get throws.
    return target === "fork"
      ? this.options.sessions.nameForkAutomatically(branch.id, result.text)
      : this.options.sessions.renameAutomatically(named.id, result.text);
  }

  /**
   * A fork of a chat at one answer. A fork of a Project chat can run in a new clone, with the files of
   * that answer or a clean clone (issue 523). The notice says why a fork lost its history, or is null.
   */
  fork(sessionId: string, atMessageId: string, files?: ForkFiles): Promise<BranchResult> {
    return this.options.projectWork.fork(sessionId, atMessageId, files);
  }

  /**
   * A retry of a turn. A retry of a Project chat can undo the turn's files, or run in a new clone (issue 523).
   * A specialist works in the vault, so its undo goes through the vault, as for an Assistant chat (#703).
   */
  async retry(sessionId: string, turnIndex: number, files?: RetryChoice): Promise<BranchResult> {
    if (files === "undo" && chatKind(this.options.sessions.get(sessionId)) === "specialist")
      return { session: await this.retryTurn(sessionId, turnIndex, true), notice: null };
    return this.options.projectWork.retry(sessionId, turnIndex, files);
  }

  /**
   * Throws the first problem of a file that a message to a Project chat mentions, such as a gone
   * file, so the message is not sent and the person hears why (#706, #753).
   */
  checkMessage(sessionId: string, text: string): void {
    const chat = this.options.sessions.get(sessionId);
    if (chatKind(chat) !== "assistant") checkMentions(requireVault(this.options.vaultPath), text);
  }

  /**
   * The "Do not ask again" answer: sets each category of the request to Allow, then allows the
   * request and every other waiting request that the save now covers. The save comes first, so a
   * failed save leaves the question open. A request that is gone is ignored, as any late answer is.
   */
  allowApprovalAlways(requestId: string): void {
    const pending = this.options.sessions.pendingApprovals().find((approval) => approval.requestId === requestId);
    if (pending === undefined) return;
    const categories = pending.categories ?? [];
    if (categories.length === 0) {
      throw new EvaError("approval_invalid", "This approval has no action to allow for good.");
    }
    this.options.updateSettings({
      outwardActions: Object.fromEntries(categories.map((category) => [category, "allow"])),
    });
    this.options.sessions.answerApproval(requestId, "allow");
    // Subagents ask in parallel: the other requests of this action would otherwise stay open
    // though the person said not to ask again.
    const levels = this.options.live.config.outwardActions;
    for (const other of this.options.sessions.pendingApprovals()) {
      const otherCategories = other.categories ?? [];
      if (otherCategories.length > 0 && otherCategories.every((category) => levels[category] === "allow")) {
        this.options.sessions.answerApproval(other.requestId, "allow");
      }
    }
  }

  /**
   * An Assistant chat and a specialist chat both work in the vault (#703). `except` is a chat whose
   * turn ends now, so it no longer counts.
   */
  vaultTurnRunning(except?: string): boolean {
    return this.options.sessions
      .list()
      .some(
        (session) =>
          chatKind(session) !== "project" && session.id !== except && this.options.sessions.isBusy(session.id),
      );
  }
}
