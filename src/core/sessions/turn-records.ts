import type { ModelAlias } from "../../shared/engine-port.ts";
import type { EngineEventPayload } from "../../shared/events.ts";
import type { ProjectReport } from "../../shared/project-report.ts";
import type { Redactor } from "../../shared/redaction.ts";
import { stepDetails, storedSteps, withoutDetails, type StepDetail, type TurnStep } from "../../shared/turn-steps.ts";
import type { TurnSender } from "./message-batch.ts";
import type { RunningTurns } from "./running-turns.ts";
import type { SessionEvents } from "./session-events.ts";
import type { SessionRecord, SessionStore } from "./session-store.ts";
import type { SessionTree } from "./session-tree.ts";
import type { StepDetailsStore } from "./step-details-store.ts";

/** What a turn did, for the activity chips and the step badges under its answer. */
export interface TurnActivity {
  readonly toolCount: number;
  readonly commandCount: number;
  readonly taskCount: number;
  readonly steps: TurnStep[];
  readonly omittedSteps: number;
  /** The notices of the turn, apart from its answer. */
  readonly notes: string[];
}

export interface TurnRecordsOptions {
  readonly store: SessionStore;
  readonly stepDetails?: StepDetailsStore;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly redactor: Redactor;
}

/** Writes each ended turn in the record of its chat, and the details of its steps in their own file. */
export class TurnRecords {
  private readonly options: TurnRecordsOptions;
  private readonly events: SessionEvents;
  private readonly tree: SessionTree;
  private readonly running: RunningTurns;

  constructor(options: TurnRecordsOptions, events: SessionEvents, tree: SessionTree, running: RunningTurns) {
    this.options = options;
    this.events = events;
    this.tree = tree;
    this.running = running;
  }

  /** Keeps a finished turn, and the engine session that it ran in. */
  recordTurn(
    session: SessionRecord,
    turn: {
      userText: string;
      fromEva: boolean;
      projectReports: ProjectReport[];
      personText: string | null;
      answerText: string;
      contextTokens: number | null;
      contextWindow: number | null;
      model: string | null;
      modelAlias: ModelAlias;
      startSnapshot: string | null;
      endSnapshot: string | null;
    } & TurnActivity,
    finished: Extract<EngineEventPayload, { kind: "turn_finished" }>,
    lastText: string | null,
  ): void {
    const at = this.options.now().toISOString();
    const current = this.tree.get(session.id);
    this.options.store.save({
      ...current,
      engineSessionId: finished.engineSessionId,
      forkFromEngineSessionId: null,
      historyLost: false,
      lastTurnAt: at,
      turns: [
        ...current.turns,
        {
          ...turn,
          failure: null,
          lastMessageId: finished.lastMessageId ?? lastText,
          at,
          ...this.running.ranInOf(current),
        },
      ],
    });
  }

  /** Keeps a failed turn, with its reason, so the person sees it after a reload. */
  recordFailure(
    sessionId: string,
    prompt: string,
    sender: TurnSender,
    answerParts: readonly string[],
    activity: TurnActivity,
    historyLost: boolean,
    snapshots: { readonly startSnapshot: string | null; readonly endSnapshot: string | null },
  ): void {
    const current = this.options.store.get(sessionId);
    if (current === undefined) return;
    const last = this.events.lastFailureOf(sessionId) ?? "The turn failed.";
    const at = this.options.now().toISOString();
    this.options.store.save({
      ...current,
      // A lost history that the retry could not replace: start a new engine session next time,
      // instead of finding it lost again on every message (lesson 46).
      ...(historyLost ? { historyLost: true, engineSessionId: this.options.newId() } : {}),
      lastTurnAt: at,
      turns: [
        ...current.turns,
        {
          userText: this.options.redactor.redact(prompt),
          ...sender,
          answerText: answerParts.join("\n\n"),
          ...activity,
          contextTokens: null,
          contextWindow: null,
          model: null,
          modelAlias: current.modelAlias,
          failure: last,
          lastMessageId: null,
          at,
          ...snapshots,
          ...this.running.ranInOf(current),
        },
      ],
    });
  }

  /** The steps for the session record. Their details go to their own file, so the session list stays small. */
  keptSteps(sessionId: string, steps: readonly TurnStep[]): { steps: TurnStep[]; omittedSteps: number } {
    const kept = storedSteps(steps);
    try {
      this.options.stepDetails?.addTurn(sessionId, stepDetails(kept.steps));
    } catch {
      // The details only serve the step dialog, so a failed write must not lose the turn. The dialog then says Eva kept none.
    }
    return { ...kept, steps: kept.steps.map(withoutDetails) };
  }

  /** The whole input and output of one step, or null when Eva kept none. */
  stepDetail(sessionId: string, stepId: string): StepDetail | null {
    this.tree.get(sessionId);
    return this.options.stepDetails?.get(sessionId, stepId) ?? null;
  }

  /** The record keeps the note, so a reload shows it; the notice reaches the front ends that are open now. */
  addNoteToLastTurn(sessionId: string, text: string): void {
    const current = this.options.store.get(sessionId);
    const last = current?.turns.at(-1);
    if (current === undefined || last === undefined) return;
    const note = this.options.redactor.redact(text);
    this.options.store.save({
      ...current,
      turns: [...current.turns.slice(0, -1), { ...last, notes: [...last.notes, note] }],
    });
    this.events.emit(sessionId, { kind: "notice", text: note });
  }
}
