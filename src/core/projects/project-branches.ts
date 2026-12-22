import { rmSync } from "node:fs";
import { chatKind } from "../../shared/chat-kind.ts";
import { EvaError } from "../../shared/errors.ts";
import type { ProcessRunner } from "../../shared/process-runner.ts";
import type { ChatSummarizer } from "../sessions/chat-summary.ts";
import type { RetryFiles } from "../sessions/session-creation.ts";
import type { SessionManager } from "../sessions/session-manager.ts";
import type { SessionRecord } from "../sessions/session-store.ts";
import type { HistoryPoint } from "../sessions/session-tree.ts";
import { copyGivenFiles, withBaseNames } from "./clone-files.ts";
import type { ClonePool } from "./clone-pool.ts";
import { copySnapshot, restoreSnapshot } from "./clone-snapshots.ts";
import type { Clone } from "./clones.ts";
import type { Project } from "./project-catalog.ts";
import { findProject, noClones } from "./project-lookup.ts";

/** Where a fork of a Project chat runs, and from which files (issue 523). */
export type ForkFiles = "snapshot-clone" | "clean-clone" | "same-clone";

/** What a retry of a Project chat does with the files (issue 523). */
export type RetryChoice = RetryFiles | "new-clone";

/** A new branch of a chat, and a note for the person when it could not keep its history, or null. */
export interface BranchResult {
  readonly session: SessionRecord;
  readonly notice: string | null;
}

export interface ProjectBranchesOptions {
  readonly sessions: SessionManager;
  readonly engineEnvironment?: Readonly<Record<string, string>>;
  readonly summarizer?: Pick<ChatSummarizer, "summarize">;
  readonly projects: () => Project[];
  readonly runner: ProcessRunner;
  readonly gitEnvironment: Record<string, string>;
  readonly onClonesChanged?: () => void;
}

/** The forks and the retries of a chat, in its own clone or in a new one (issue 523). */
export class ProjectBranches {
  private readonly options: ProjectBranchesOptions;
  private readonly pool: ClonePool;

  constructor(options: ProjectBranchesOptions, pool: ClonePool) {
    this.options = options;
    this.pool = pool;
  }

  /**
   * A fork of a chat at one answer (issue 523). In the same clone it is a branch of the chat. In a new
   * clone it starts with the files of that answer, or on the default branch, and goes on from the answer.
   */
  async fork(sessionId: string, atMessageId: string, files: ForkFiles = "same-clone"): Promise<BranchResult> {
    const sessions = this.options.sessions;
    const from = sessions.get(sessionId);
    if (chatKind(from) === "specialist" && files !== "same-clone") throw noClones(null);
    if (from.mode !== "project" || files === "same-clone")
      return { session: sessions.fork(sessionId, atMessageId), notice: null };
    const turns = sessions.branchTurns(sessionId);
    const end = turns.findIndex((turn) => turn.lastMessageId === atMessageId);
    // The fork goes on from the engine session that holds the answer: this chat's own, or where a moved turn ran.
    if (end === -1 || !from.turns.some((turn) => turn.lastMessageId === atMessageId))
      throw new EvaError("session_not_found", `Session ${sessionId} has no answer ${atMessageId}.`);
    return this.branchInNewClone({
      from,
      point: sessions.historyPointAt(sessionId, atMessageId),
      snapshot: files === "snapshot-clone" ? sessions.endSnapshotAt(sessionId, atMessageId) : null,
      history: turns.slice(0, end + 1),
      retryTurn: null,
    });
  }

  /**
   * A retry of a turn (issue 523): it undoes the turn's files, keeps them, or runs in a new clone with
   * the files from before the turn. A new clone never starts clean: the retried message needs the earlier work.
   */
  async retry(sessionId: string, turnIndex: number, files: RetryChoice = "keep"): Promise<BranchResult> {
    const sessions = this.options.sessions;
    const from = sessions.get(sessionId);
    if (chatKind(from) === "specialist" && files === "new-clone") throw noClones(null);
    if (from.mode !== "project" || files !== "new-clone")
      return {
        session: await sessions.retry(sessionId, turnIndex, files === "new-clone" ? "keep" : files),
        notice: null,
      };
    const point = sessions.retryPoint(sessionId, turnIndex);
    const turn = from.turns[turnIndex];
    if (turn === undefined)
      throw new EvaError("session_not_found", `Session ${sessionId} has no turn ${String(turnIndex)}.`);
    const turns = sessions.branchTurns(sessionId);
    return this.branchInNewClone({
      from,
      point,
      snapshot: sessions.startSnapshotOf(from, turnIndex),
      history: turns.slice(0, turns.length - (from.turns.length - turnIndex)),
      retryTurn: turn,
    });
  }

  /**
   * Makes a chat in a new clone that goes on from a point of another chat. The clone gets the files of
   * the snapshot, or is a free or new clone with no snapshot. When the engine cannot take the history
   * along, the chat starts from a summary that the person reads first.
   */
  private async branchInNewClone(input: {
    readonly from: SessionRecord;
    readonly point: HistoryPoint | null;
    readonly snapshot: string | null;
    /** The turns up to the point, for a summary. Already redacted. */
    readonly history: SessionRecord["turns"];
    /** The turn whose message to send again at once, for a retry, or null. */
    readonly retryTurn: SessionRecord["turns"][number] | null;
  }): Promise<BranchResult> {
    const { from, point, snapshot } = input;
    const sessions = this.options.sessions;
    if (from.projectId === null) throw new EvaError("project_not_found", "This Project chat names no project.");
    if (from.closed)
      throw new EvaError("session_closed", "This chat is closed, because Eva reused its clone. Start a new chat.");
    const project = findProject(this.options.projects, from.projectId);
    // The chat exists before the next choice starts, so its creation already keeps the clone.
    const { session, carried } = await this.pool.oneCloneChoiceAtATime(project, async () => {
      const clone =
        snapshot === null
          ? await this.pool.freeOrNewClone(project, from.startFolder)
          : await this.cloneAt(project, from, snapshot);
      // The history names the files that the chat was given, so they go along (#706).
      copyGivenFiles(from.startFolder, clone.path);
      const carried =
        point === null ||
        sessions.carryHistory(from.engine, {
          engineSessionId: point.engineSessionId,
          toFolder: clone.path,
          environment: this.options.engineEnvironment ?? {},
        });
      const place = { startFolder: clone.path, clone: clone.name };
      return { session: sessions.createMovedBranch(from.id, carried ? point : null, place), carried };
    });
    if (carried) {
      // The send never rejects: a failure of the turn is its turn_failed event.
      if (input.retryTurn !== null) void sessions.sendAgain(session.id, input.retryTurn);
      return { session: sessions.get(session.id), notice: null };
    }
    const summary =
      this.options.summarizer === undefined
        ? { ok: false as const, reason: "This Eva writes no summaries." }
        : await this.options.summarizer.summarize({
            engine: from.engine,
            model: from.modelAlias,
            // The summary becomes the new chat's first message, so it must name no vault folder (#706).
            turns: input.history.map((turn) => ({ ...turn, userText: withBaseNames(turn.userText) })),
            gitState: null,
          });
    const draft = [summary.ok ? summary.text : null, input.retryTurn?.userText ?? null]
      .filter((part) => part !== null)
      .join("\n\n");
    const notice =
      `Eva could not take the history of this chat to ${session.clone ?? "the new clone"}, so the new chat starts ` +
      (summary.ok
        ? "from a summary. Read it, then send it."
        : `with no history. The summary failed too: ${summary.reason}`);
    return { session: sessions.continueFrom(session.id, from.id, draft.length === 0 ? null : draft), notice };
  }

  /**
   * A new clone with the files of a snapshot of the chat's clone. The snapshot refs are not on GitHub,
   * so the new clone fetches them from the old clone's folder. A failure removes the new clone.
   */
  private async cloneAt(project: Project, from: SessionRecord, snapshot: string): Promise<Clone> {
    const clone = await this.pool.cloneInto(project);
    const run = { runner: this.options.runner, environment: this.options.gitEnvironment };
    try {
      await copySnapshot(from.startFolder, clone.path, snapshot, run);
      await restoreSnapshot(clone.path, snapshot, run);
    } catch (error) {
      rmSync(clone.path, { recursive: true, force: true, maxRetries: 5 });
      this.options.onClonesChanged?.();
      throw error;
    }
    return clone;
  }
}
