import { contextGroups, type ContextPart } from "../../shared/chat-context.ts";
import type {
  ApprovalAnswer,
  CarryHistoryInput,
  EffortLevel,
  EngineName,
  EnginePort,
  ModelAlias,
  SessionMode,
} from "../../shared/engine-port.ts";
import type { MessageOrigin, QuestionAnswers } from "../../shared/events.ts";
import type { Logger } from "../../shared/logger.ts";
import type { OutwardActionLevels } from "../../shared/outward-actions.ts";
import type { Redactor } from "../../shared/redaction.ts";
import { boundedDetail } from "../../shared/tool-details.ts";
import type { StepDetail } from "../../shared/turn-steps.ts";
import type { MessageOptions } from "./message-batch.ts";
import { MessageQueue, type IdleListener } from "./message-queue.ts";
import { RunningTurns, type TaskSnapshot, type TurnSnapshot } from "./running-turns.ts";
import { SessionApprovals, type AnswerTimeouts, type PendingApproval } from "./session-approvals.ts";
import { SessionChanges } from "./session-changes.ts";
import { SessionCreation, type ChatDefaults, type NewSessionInput, type RetryFiles } from "./session-creation.ts";
import { SessionDeletion } from "./session-deletion.ts";
import { SessionEvents, type EventListener } from "./session-events.ts";
import { SessionNames, type ChatNaming } from "./session-names.ts";
import { SessionRuntimes, type ProjectWorkStarted } from "./session-runtimes.ts";
import type { SessionRecord, SessionStore } from "./session-store.ts";
import { SessionTree, type HistoryPoint, type Turn } from "./session-tree.ts";
import type { ChatPromptStore } from "./chat-prompt-store.ts";
import type { StepDetailsStore } from "./step-details-store.ts";
import { preparerOf, type TurnPreparers } from "./turn-preparer.ts";
import { TurnRecords } from "./turn-records.ts";
import { TurnRunner } from "./turn-runner.ts";
import { TurnSnapshots } from "./turn-snapshots.ts";
import { TurnWaits } from "./turn-waits.ts";

export interface SessionManagerOptions {
  /** Names the branches of chats. Without it, a chat keeps the first line of its first message. */
  readonly chatNaming?: ChatNaming;
  readonly engines: readonly EnginePort[];
  /** The model and the effort of a new chat of a mode that names none, read at each new chat. Default: Smart, Medium. */
  readonly chatDefaults?: (mode: SessionMode) => ChatDefaults;
  /** The level of each outward action, read at each tool call. Default: every level on Ask. */
  readonly outwardActionLevels?: () => OutwardActionLevels;
  readonly store: SessionStore;
  /** Keeps the whole input and output of each tool step. Without it, Eva keeps none. */
  readonly stepDetails?: StepDetailsStore;
  /** The prompt of each Assistant chat. A fork gets a copy, and a deleted chat loses its own (#1464). */
  readonly chatPrompts?: ChatPromptStore;
  /** By chat kind: a specialist chat is stored as a Project chat with no clone (#703). */
  readonly preparers: TurnPreparers;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly redactor: Redactor;
  /** How long a first message waits for more messages to join its turn (lesson 51). */
  readonly gatherMs: number;
  /** How long a permission and a question wait for the person, read at each one. Null: no limit. */
  readonly answerTimeouts: () => AnswerTimeouts;
  /** A turn that runs longer is stopped, so a hung engine never keeps a chat busy for good. */
  readonly turnTimeoutMs: number;
  /** A turn stops after this time even while it waits for the person: a running chat pauses the vault sync. */
  readonly turnCapMs: number;
  /**
   * Nobody watches a scheduled run, so its permission waits until this long before the cap,
   * not the person's time to answer (#1405). The run then still has time to tell the person.
   */
  readonly scheduledAnswerMarginMs?: number;
  /** Where an error of the work after a turn goes. The turn has its end event already. */
  readonly logger?: Logger;
}

/**
 * Runs conversations: one turn at a time per session, with message gathering and queueing,
 * forks and retries, approvals, and exactly one end event per turn
 * (lessons 44, 47, 48, 49, 51, 114). It owns no state of a chat. It connects the parts, and passes each
 * call on to the part of its subject. Each part reads the same options, so a change of a setting applies at once.
 */
export class SessionManager {
  private readonly options: SessionManagerOptions;
  private readonly events: SessionEvents;
  private readonly tree: SessionTree;
  private readonly runtimes: SessionRuntimes;
  private readonly running: RunningTurns;
  private readonly approvals: SessionApprovals;
  private readonly names: SessionNames;
  private readonly changes: SessionChanges;
  private readonly records: TurnRecords;
  private readonly queue: MessageQueue;
  private readonly creation: SessionCreation;
  private readonly deletion: SessionDeletion;

  constructor(options: SessionManagerOptions) {
    this.options = options;
    const events = new SessionEvents(options);
    const tree = new SessionTree(options);
    const runtimes = new SessionRuntimes(options);
    const running = new RunningTurns(events);
    const shared = { events, tree, runtimes, running };
    const snapshots = new TurnSnapshots(options, events, tree);
    const waits = new TurnWaits(events, runtimes);
    this.events = events;
    this.tree = tree;
    this.runtimes = runtimes;
    this.running = running;
    this.approvals = new SessionApprovals(options, events, running);
    this.names = new SessionNames(options, events, tree);
    this.changes = new SessionChanges(options, events, tree, runtimes);
    this.records = new TurnRecords(options, events, tree, running);
    const { approvals, names, changes, records } = this;
    const runner = new TurnRunner(options, { ...shared, approvals, names, snapshots, records, waits });
    this.queue = new MessageQueue(options, { ...shared, names, changes, runner });
    this.creation = new SessionCreation(options, tree, this.queue);
    this.deletion = new SessionDeletion(options, { ...shared, snapshots, queue: this.queue });
  }

  createSession(input: NewSessionInput): SessionRecord {
    return this.creation.createSession(input);
  }

  get(sessionId: string): SessionRecord {
    return this.tree.get(sessionId);
  }

  list(): SessionRecord[] {
    return this.tree.list();
  }

  /** Chooses the model of a chat's next turns. A running turn refuses the change. */
  setModel(sessionId: string, model: ModelAlias): SessionRecord {
    return this.changes.setModel(sessionId, model);
  }

  /** Chooses how much the model of a chat reasons, from its next turn on. */
  setEffort(sessionId: string, effort: EffortLevel): SessionRecord {
    return this.changes.setEffort(sessionId, effort);
  }

  /** Chooses the engine of a chat before its first turn, as the composer's chip does. */
  setEngine(sessionId: string, engine: EngineName): SessionRecord {
    return this.changes.setEngine(sessionId, engine);
  }

  /** Gives a chat the person's title, and locks it against automatic names (#1288). */
  rename(sessionId: string, title: string): SessionRecord {
    return this.names.rename(sessionId, title);
  }

  /** Gives a chat a name that the person asked a model for (#996). It removes the lock. */
  renameAutomatically(sessionId: string, title: string): SessionRecord {
    return this.names.renameAutomatically(sessionId, title);
  }

  /** Gives a branch the person's name (issue 637), and locks it against automatic names (#1288). */
  nameFork(sessionId: string, name: string): SessionRecord {
    return this.names.nameFork(sessionId, name);
  }

  /** Gives a branch a name that the person asked a model for (#996). It removes the lock of the fork name. */
  nameForkAutomatically(sessionId: string, name: string): SessionRecord {
    return this.names.nameForkAutomatically(sessionId, name);
  }

  /** Pins a saved page beside one branch of a chat, or unpins it with null (#1130). The caller saves the page first. */
  pinPage(sessionId: string, path: string | null): SessionRecord {
    return this.changes.pinPage(sessionId, path);
  }

  /** Unpins a page that the person removed from every chat that pins it. */
  unpinEverywhere(path: string): void {
    this.changes.unpinEverywhere(path);
  }

  /** Moves each pin of a page that a save moved to another place (#1379). */
  repinEverywhere(from: string, to: string): void {
    this.changes.repinEverywhere(from, to);
  }

  /** Records that the person saw the first `turnCount` turns of a chat. The count never goes back. */
  markSeen(sessionId: string, turnCount: number): SessionRecord {
    return this.changes.markSeen(sessionId, turnCount);
  }

  /** Marks the last turn of a chat as unseen again, so the person keeps it as a reminder (#1101). */
  markUnread(sessionId: string): SessionRecord {
    return this.changes.markUnread(sessionId);
  }

  /** Moves a chat to the archive, or brings it back. With `remindAt`, it comes back by itself at that time (#1521). */
  setArchived(sessionId: string, archived: boolean, remindAt: string | null = null): SessionRecord {
    return this.changes.setArchived(sessionId, archived, remindAt);
  }

  /** Moves one branch of a chat to the archive, or brings it back (#1589). The other branches stay. */
  setBranchArchived(sessionId: string, archived: boolean, remindAt: string | null = null): SessionRecord {
    return this.changes.setBranchArchived(sessionId, archived, remindAt);
  }

  /** The branch that a front end with no branches opens for a chat (#1589). */
  openBranchOf(chatId: string): SessionRecord {
    return this.changes.openBranchOf(chatId);
  }

  /** Brings back each chat or branch whose reminder is due. Eva calls it once a minute. */
  wakeReminders(): void {
    this.changes.wakeReminders();
  }

  /** Makes a new, empty chat go on from an old one (issue 522). The summary is the draft of its first message. */
  continueFrom(sessionId: string, fromSessionId: string, summary: string | null): SessionRecord {
    return this.changes.continueFrom(sessionId, fromSessionId, summary);
  }

  /** Closes a chat and every fork of it, and returns their ids, before Eva reuses its clone (issue 521). */
  close(sessionId: string): string[] {
    return this.changes.close(sessionId);
  }

  subscribe(listener: EventListener): () => void {
    return this.events.subscribe(listener);
  }

  /** Calls the listener each time a session is free again. A turn end alone does not say that Eva is done. */
  onIdle(listener: IdleListener): () => void {
    return this.queue.onIdle(listener);
  }

  isBusy(sessionId: string): boolean {
    return this.runtimes.isBusy(sessionId);
  }

  /** False already when the end event of the turn goes out. */
  isTurnRunning(sessionId: string): boolean {
    return this.runtimes.isTurnRunning(sessionId);
  }

  /** Busy, or holding a gathered message whose turn has not started yet. */
  isActive(sessionId: string): boolean {
    return this.runtimes.isActive(sessionId);
  }

  /** True when the chat was created, got a message, or started or ended a turn in the last `ms`. */
  hadActivityWithin(sessionId: string, ms: number): boolean {
    return this.runtimes.hadActivityWithin(sessionId, ms);
  }

  /** The messages that wait for the running turn to end. They run together as the next turn. */
  waitingMessages(sessionId: string): number {
    return this.runtimes.waitingMessages(sessionId);
  }

  /** Stops the running turn of a chat. False when no turn runs. */
  stop(sessionId: string): boolean {
    return this.runtimes.stop(sessionId);
  }

  /** Sends a message. It resolves when the session is free again: its turn, queued turns and follow-ups have ended. */
  send(sessionId: string, text: string, origin: MessageOrigin = "eva", options: MessageOptions = {}): Promise<void> {
    return this.queue.send(sessionId, text, origin, options);
  }

  /** Sends a message, and gives the failure reason of the turn that carried it, or null. It never rejects. */
  sendWithResult(sessionId: string, text: string, origin: MessageOrigin): Promise<string | null> {
    return this.queue.sendWithResult(sessionId, text, origin);
  }

  /** Sends the message of a stored turn again, as a retry does, with the sender that the turn had. */
  sendAgain(sessionId: string, turn: Turn): Promise<void> {
    return this.queue.sendAgain(sessionId, turn);
  }

  /** True when a message with this client id came to the chat already, so a send of it again runs nothing. */
  knowsClientId(sessionId: string, clientId: string): boolean {
    return this.queue.knowsClientId(sessionId, clientId);
  }

  /** True when a turn started with the message of this client id, so that turn shows it. */
  startedClientId(sessionId: string, clientId: string): boolean {
    return this.queue.startedClientId(sessionId, clientId);
  }

  /** Takes back a message that waits in line, by its client id (#1341). False only when its turn started already. */
  withdraw(sessionId: string, clientId: string): boolean {
    return this.queue.withdraw(sessionId, clientId);
  }

  /** Deletes a chat and every fork of it, and returns their ids. */
  delete(sessionId: string, options: { readonly forgetSnapshots?: boolean } = {}): string[] {
    return this.deletion.delete(sessionId, options);
  }

  /** Deletes one branch of a chat, and keeps its forks (issue 647). The oldest fork takes its place. */
  deleteBranch(sessionId: string): { deleted: string[]; heirId: string | null } {
    return this.deletion.deleteBranch(sessionId);
  }

  /** Every turn that a branch's engine session holds, oldest first, with the turns of its parents. */
  branchTurns(sessionId: string): SessionRecord["turns"] {
    return this.tree.branchTurns(sessionId);
  }

  /** The chat that a branch belongs to: the chat itself, or the chat that a fork branches from. */
  chatOf(sessionId: string): SessionRecord {
    return this.tree.chatOf(sessionId);
  }

  /** Tells the front ends that a chat gave work to a project, and which Project chat runs it. */
  announceProjectWork(sessionId: string, work: { projectId: string; projectSessionId: string; request: string }): void {
    // The turn keeps the request, so it gets the redaction that `emit` gives the event.
    const payload: ProjectWorkStarted = {
      kind: "project_work_started",
      ...work,
      request: this.options.redactor.redact(work.request),
    };
    // `eva work` runs in the shell of a turn, so the work is a task of the answer that started it.
    this.runtimes.find(sessionId)?.addProjectWork?.(payload);
    this.events.emit(sessionId, payload);
  }

  /** A new branch of a conversation, up to and including one message. Its first message starts it. */
  fork(sessionId: string, atMessageId: string): SessionRecord {
    return this.creation.fork(sessionId, atMessageId);
  }

  /** Runs a turn again on a new branch, and returns the branch at once. The old answer stays in its own branch. */
  retry(sessionId: string, turnIndex: number, files: RetryFiles = "keep"): Promise<SessionRecord> {
    return this.creation.retry(sessionId, turnIndex, files);
  }

  /** The snapshot of the files before a turn, for a retry that undoes it. */
  startSnapshotOf(session: SessionRecord, turnIndex: number): string {
    return this.tree.startSnapshotOf(session, turnIndex);
  }

  /** The snapshot of the files after the answer with this message, for a fork at it. */
  endSnapshotAt(sessionId: string, atMessageId: string): string {
    return this.tree.endSnapshotAt(sessionId, atMessageId);
  }

  /** Where a retry of a turn goes on from. Null: the retry starts with no history. */
  retryPoint(sessionId: string, turnIndex: number): HistoryPoint | null {
    return this.tree.retryPoint(sessionId, turnIndex);
  }

  /** The history point at an answer of a branch, in the engine session that holds it (issue 647). */
  historyPointAt(sessionId: string, atMessageId: string): HistoryPoint {
    return this.tree.historyPointAt(sessionId, atMessageId);
  }

  /** A new chat in another clone that goes on from a point of a chat (issue 523). */
  createMovedBranch(
    fromSessionId: string,
    point: HistoryPoint | null,
    place: { readonly startFolder: string; readonly clone: string },
  ): SessionRecord {
    return this.creation.createMovedBranch(fromSessionId, point, place);
  }

  /**
   * Each part of the chat's context that the agent reads before the conversation, for the chat
   * details: the engine's parts and the mode's parts, grouped. Each group keeps the engine's parts first.
   */
  async context(sessionId: string): Promise<ContextPart[]> {
    const session = this.get(sessionId);
    const mode = await preparerOf(this.options.preparers, session).describe?.(session);
    if (mode === undefined) return [];
    const engine = this.options.engines.find((candidate) => candidate.name === session.engine);
    // A file outside the vault, such as the engine's own CLAUDE.md, can hold a token, as any text that leaves the core.
    const parts = [...(engine?.describeContext?.(mode.engine) ?? []), ...mode.parts].map((part) =>
      part.text === null ? part : { ...part, text: boundedDetail(this.options.redactor.redact(part.text)) },
    );
    return contextGroups.flatMap((group) => parts.filter((part) => part.group === group));
  }

  /**
   * Makes the history of an engine session readable from another folder, before a chat there goes on
   * from it. False when the engine could not. An engine without the step needs none.
   */
  carryHistory(engineName: EngineName, input: CarryHistoryInput): boolean {
    const engine = this.options.engines.find((candidate) => candidate.name === engineName);
    if (engine === undefined) return false;
    if (engine.carryHistory === undefined) return true;
    try {
      return engine.carryHistory(input);
    } catch {
      return false;
    }
  }

  /** Answers an approval of a turn. The first answer wins. */
  answerApproval(requestId: string, answer: ApprovalAnswer, answers?: QuestionAnswers): void {
    this.approvals.answer(requestId, answer, answers);
  }

  /** The approvals that wait for an answer, so a front end that missed the event still shows them. */
  pendingApprovals(): PendingApproval[] {
    return this.approvals.pending();
  }

  /** The tasks of the running turns, so a front end that missed the events still shows them. */
  backgroundTasks(): TaskSnapshot {
    return this.running.backgroundTasks();
  }

  /** The steps of the running turns, so a front end that missed the events still shows the answer. */
  runningTurns(): TurnSnapshot {
    return this.running.runningTurns();
  }

  /** The whole input and output of one step, or null when Eva kept none. */
  stepDetail(sessionId: string, stepId: string): StepDetail | null {
    return this.records.stepDetail(sessionId, stepId);
  }
}
