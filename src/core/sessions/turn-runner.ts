import { takesEffort, type EnginePort, type QuestionsOutcome } from "../../shared/engine-port.ts";
import { EvaError } from "../../shared/errors.ts";
import { isTurnEnd, type EngineEventPayload } from "../../shared/events.ts";
import { defaultOutwardActionLevels, type OutwardActionLevels } from "../../shared/outward-actions.ts";
import { TextStreamRedactor, type Redactor } from "../../shared/redaction.ts";
import { maxTurnDetailLength } from "../../shared/tool-details.ts";
import { addNote, addStep, type TurnStep } from "../../shared/turn-steps.ts";
import { redactPayload } from "./event-redaction.ts";
import type { TurnResult, TurnSender } from "./message-batch.ts";
import type { RunningTurns } from "./running-turns.ts";
import type { SessionApprovals } from "./session-approvals.ts";
import type { SessionEvents } from "./session-events.ts";
import type { SessionNames } from "./session-names.ts";
import type { SessionRuntimes } from "./session-runtimes.ts";
import { historyOf, type SessionTree } from "./session-tree.ts";
import { TurnClock } from "./turn-clock.ts";
import { preparerOf, type TurnPreparers } from "./turn-preparer.ts";
import type { TurnRecords } from "./turn-records.ts";
import type { TurnSnapshots } from "./turn-snapshots.ts";
import type { TurnWaits } from "./turn-waits.ts";

export interface TurnRunnerOptions {
  readonly engines: readonly EnginePort[];
  readonly preparers: TurnPreparers;
  readonly redactor: Redactor;
  readonly outwardActionLevels?: () => OutwardActionLevels;
  readonly turnTimeoutMs: number;
  readonly turnCapMs: number;
}

export interface TurnRunnerParts {
  readonly events: SessionEvents;
  readonly tree: SessionTree;
  readonly runtimes: SessionRuntimes;
  readonly running: RunningTurns;
  readonly approvals: SessionApprovals;
  readonly names: SessionNames;
  readonly snapshots: TurnSnapshots;
  readonly records: TurnRecords;
  readonly waits: TurnWaits;
}

/**
 * Runs one turn of a chat from its start to exactly one end event. It owns nothing after the turn: the
 * state of a turn is local to `runTurn`, and the order of the steps there is a contract with the front ends.
 */
export class TurnRunner {
  private readonly options: TurnRunnerOptions;
  private readonly events: SessionEvents;
  private readonly tree: SessionTree;
  private readonly runtimes: SessionRuntimes;
  private readonly running: RunningTurns;
  private readonly approvals: SessionApprovals;
  private readonly names: SessionNames;
  private readonly snapshots: TurnSnapshots;
  private readonly records: TurnRecords;
  private readonly waits: TurnWaits;

  constructor(options: TurnRunnerOptions, parts: TurnRunnerParts) {
    this.options = options;
    this.events = parts.events;
    this.tree = parts.tree;
    this.runtimes = parts.runtimes;
    this.running = parts.running;
    this.approvals = parts.approvals;
    this.names = parts.names;
    this.snapshots = parts.snapshots;
    this.records = parts.records;
    this.waits = parts.waits;
  }

  /** Runs one turn, writes its failure into `result`, and returns the follow-up message of the mode, if any. */
  async runTurn(sessionId: string, prompt: string, sender: TurnSender, result: TurnResult): Promise<string | null> {
    // The record is read once at the start, so a change made during the turn cannot move it (lesson 48).
    const session = this.tree.get(sessionId);
    const engine = this.options.engines.find((candidate) => candidate.name === session.engine);
    const preparer = preparerOf(this.options.preparers, session);
    const turn = { ended: false };
    let finished: Extract<EngineEventPayload, { kind: "turn_finished" }> | null = null;
    let lastText: string | null = null;
    const answerParts: string[] = [];
    const activity = { toolCount: 0, commandCount: 0, taskCount: 0 };
    // A task sends several events as its state changes, so each task counts once.
    const taskIds = new Set<string>();
    let steps: readonly TurnStep[] = [];
    let notes: readonly string[] = [];
    // The characters of tool details that the turn kept so far.
    let detailLength = 0;
    const draft = new TextStreamRedactor(this.options.redactor);
    let blockStarts = false;

    const runtime = this.runtimes.of(sessionId);
    const emit = (payload: EngineEventPayload): void => {
      if (turn.ended) return;
      if (isTurnEnd(payload)) {
        turn.ended = true;
        runtime.turnRunning = false;
        // Before the event: a front end that reads the tasks or steps after it must not get them back.
        this.running.forget(sessionId);
      }
      this.events.emit(sessionId, payload);
    };

    const controller = new AbortController();
    runtime.controller = controller;
    runtime.turnRunning = true;
    this.running.setSteps(sessionId, steps);
    runtime.addProjectWork = (work) => {
      if (turn.ended) return;
      taskIds.add(work.projectSessionId);
      activity.taskCount = taskIds.size;
      steps = addStep(steps, work);
      this.running.setSteps(sessionId, steps);
    };
    // A stopped turn waits for no answer any more, so its open questions end now.
    controller.signal.addEventListener("abort", () => {
      this.approvals.expire(sessionId, runtime.stopped);
    });
    let clock: TurnClock | undefined;
    // An object, as only the timer callback sets it.
    const timeLimit = { reached: false };
    let releaseFolder = (): void => undefined;
    let historyLost = false;
    let startSnapshot: string | null = null;
    let endSnapshot: string | null = null;
    let engineRan = false;
    try {
      releaseFolder = await this.waits.takeFolder(session, controller.signal);
      await this.waits.waitForAskingTurn(session, controller.signal);
      this.runtimes.noteActivity(sessionId);
      // After the wait: the other turn may itself run up to the time-out.
      clock = TurnClock.start({
        limitMs: this.options.turnTimeoutMs,
        capMs: this.options.turnCapMs,
        onLimit: () => {
          timeLimit.reached = true;
          controller.abort();
        },
      });
      this.running.setClock(sessionId, clock);
      if (engine === undefined) throw new EvaError("engine_failed", `The engine ${session.engine} is not available.`);
      const prepared = await preparer.prepare(session, {
        ask: async (question, detail) => {
          const outcome = await this.approvals.request(sessionId, question, detail, null, controller.signal);
          // A mode's question has no questions of the model, so it never ends with answers.
          return typeof outcome === "object" ? "allow" : outcome;
        },
      });
      if (controller.signal.aborted) {
        // A stop of the person wins: after a time-out alone, nobody pressed Stop, so the reason must not say so.
        throw new Error(
          timeLimit.reached && !runtime.stopped
            ? "The turn ran past its time limit before the engine started."
            : "The turn stopped before the engine started.",
        );
      }
      // A refusal shows again in each turn, so a later undo still says why.
      this.snapshots.forgetRefusal(session.id);
      await this.snapshots.restorePending(session, preparer);
      startSnapshot = await this.snapshots.takeSnapshot(session, preparer);
      const engineText = preparer.engineMessage?.(session, prompt) ?? prompt;
      engineRan = true;
      const history = historyOf(session);
      // A continue after failed turns only: the engine may never have created its session. Its
      // lost-history retry then starts one, and nothing was lost, so the person sees no notice.
      const isContinueAfterFailure =
        history.kind === "continue" && !session.turns.some((past) => past.failure === null);
      const previousModel = session.turns.at(-1)?.modelAlias;
      const stream = engine.runTurn({
        mode: session.mode,
        history,
        startFolder: prepared.startFolder,
        projectFolder: prepared.projectFolder,
        prompt:
          prepared.messagePrefix === null
            ? engineText
            : `${prepared.messagePrefix}

${engineText}`,
        model: session.modelAlias,
        ...(previousModel === undefined ? {} : { previousModel }),
        effort: takesEffort(session.engine, session.modelAlias) ? session.effort : null,
        appendSystemPrompt: prepared.appendSystemPrompt,
        pluginFolders: prepared.pluginFolders,
        mcpServers: prepared.mcpServers,
        trusted: prepared.trusted,
        harnessMemory: prepared.harnessMemory,
        folderHooks: prepared.folderHooks,
        fileWall: prepared.fileWall,
        environment: prepared.environment,
        requestApproval: async (request) =>
          (await this.approvals.request(
            sessionId,
            request.toolName,
            request.summary,
            null,
            controller.signal,
            request.categories,
          )) === "allow"
            ? "allow"
            : "deny",
        outwardActionLevels: this.options.outwardActionLevels ?? (() => defaultOutwardActionLevels),
        askQuestions: async (toolName, questions): Promise<QuestionsOutcome> => {
          const summary = questions[0]?.question ?? toolName;
          const outcome = await this.approvals.request(sessionId, toolName, summary, questions, controller.signal);
          if (typeof outcome === "object") return outcome.answers;
          return outcome === "deny" ? "declined" : "expired";
        },
        signal: controller.signal,
      });
      for await (const raw of stream) {
        if (turn.ended) continue;
        // A piece is live only: the block's final text is what the record keeps.
        if (raw.kind === "text_delta") {
          if (raw.startsBlock === true) {
            draft.reset();
            blockStarts = true;
          }
          const text = draft.push(raw.text);
          if (text === "") continue;
          // The first sent piece carries the mark, even when the engine's first piece was held back.
          // A page that comes back reads the block so far, as the front ends build it from the pieces.
          this.running.addDraft(sessionId, text, blockStarts);
          emit({ kind: "text_delta", text, ...(blockStarts ? { startsBlock: true } : {}) });
          blockStarts = false;
          continue;
        }
        if (raw.kind === "text") this.running.endDraft(sessionId);
        // A final text does not reset the stream: the next block can start before it comes.
        // Redact before anything is kept, not only before it is sent: the history is shown again later (lesson 95).
        const redacted = redactPayload(raw, this.options.redactor);
        const payload = withinDetailBudget(redacted, detailLength);
        detailLength += detailLengthOf(payload);
        if (payload.kind === "history_lost") {
          historyLost = true;
          if (isContinueAfterFailure) continue;
        }
        if (payload.kind === "text") {
          lastText = payload.messageId;
          answerParts.push(payload.text);
        }
        if (payload.kind === "tool_started") {
          activity.toolCount += 1;
          if (payload.category === "command") activity.commandCount += 1;
        }
        if (payload.kind === "task_changed") {
          taskIds.add(payload.taskId);
          activity.taskCount = taskIds.size;
          const { taskId, description, state } = payload;
          this.running.setTask({ taskId, sessionId, description, state });
        }
        notes = addNote(notes, payload);
        steps = addStep(steps, payload);
        this.running.setSteps(sessionId, steps);
        if (payload.kind === "turn_finished") {
          // Before the end event, so a front end that reloads the chat can fork at this answer at once.
          endSnapshot = await this.snapshots.takeSnapshot(session, preparer);
          const recorded = {
            userText: this.options.redactor.redact(prompt),
            answerText: answerParts.join("\n\n"),
          };
          // Record first: a front end that reloads the list on this event must find the turn in it.
          this.records.recordTurn(
            session,
            {
              ...recorded,
              ...sender,
              ...activity,
              ...this.records.keptSteps(sessionId, steps),
              notes: [...notes],
              contextTokens: payload.contextTokens,
              contextWindow: payload.contextWindow,
              model: payload.model,
              modelAlias: session.modelAlias,
              startSnapshot,
              endSnapshot,
            },
            payload,
            lastText,
          );
          // Only after the record: a save that throws makes the turn fail, and the front ends see turn_failed.
          finished = payload;
          this.names.nameInBackground(sessionId);
        }
        emit(payload);
      }
      if (!turn.ended) emit({ kind: "turn_failed", reason: "The engine stopped without ending the turn." });
    } catch (error) {
      emit({ kind: "turn_failed", reason: error instanceof Error ? error.message : String(error) });
    } finally {
      clock?.stop();
      // A question with no limit would otherwise outlive an engine that ended while it waited.
      this.approvals.expire(sessionId);
      this.running.clearClock(sessionId);
      // While the turn still holds the folder, so no other turn changes the files first. A finished turn took it already.
      if (engineRan && finished === null) endSnapshot = await this.snapshots.takeSnapshot(session, preparer);
      releaseFolder();
      runtime.controller = null;
      runtime.turnRunning = false;
      runtime.addProjectWork = null;
      this.running.forget(sessionId);
    }
    // Before the work after the turn, which can throw. Each unfinished turn sent one turn_failed.
    result.failure = finished === null ? (this.events.lastFailureOf(sessionId) ?? "The turn failed.") : null;
    // A batch with a message clears the flag at its start, so only a stop of this turn counts.
    result.stopped = runtime.stopped;
    if (finished === null)
      this.records.recordFailure(
        session.id,
        prompt,
        sender,
        answerParts,
        { ...activity, ...this.records.keptSteps(sessionId, steps), notes: [...notes] },
        historyLost,
        { startSnapshot, endSnapshot },
      );

    return preparer.afterTurn(this.tree.get(sessionId), {
      finished: finished !== null,
      addNote: (text) => this.records.addNoteToLastTurn(sessionId, text),
    });
  }
}

function detailLengthOf(payload: EngineEventPayload): number {
  if (payload.kind === "tool_started") return payload.input?.length ?? 0;
  if (payload.kind === "tool_finished") return payload.output?.length ?? 0;
  return 0;
}

/** Past the turn's budget, a tool event loses its details, and its step keeps only its summary. */
function withinDetailBudget(payload: EngineEventPayload, used: number): EngineEventPayload {
  if (used + detailLengthOf(payload) <= maxTurnDetailLength) return payload;
  if (payload.kind === "tool_started") {
    const { input: _input, ...rest } = payload;
    return rest;
  }
  if (payload.kind === "tool_finished") {
    const { output: _output, ...rest } = payload;
    return rest;
  }
  return payload;
}
