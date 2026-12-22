import type { ApprovalAnswer } from "../../shared/engine-port.ts";
import { EvaError } from "../../shared/errors.ts";
import type { ApprovalQuestion, QuestionAnswers } from "../../shared/events.ts";
import type { OutwardActionCategory } from "../../shared/outward-actions.ts";
import { answerFits } from "../../shared/questions.ts";
import type { Redactor } from "../../shared/redaction.ts";
import { redactedQuestions } from "./event-redaction.ts";
import type { RunningTurns } from "./running-turns.ts";
import type { SessionEvents } from "./session-events.ts";
import type { TurnClock } from "./turn-clock.ts";
import type { PrepareAnswer } from "./turn-preparer.ts";

/** An approval that waits for an answer. The summary is already redacted. */
export interface PendingApproval {
  readonly requestId: string;
  readonly sessionId: string;
  readonly toolName: string;
  readonly summary: string;
  /** The model's questions, also redacted. The person answers them, and allows or denies nothing. */
  readonly questions?: readonly ApprovalQuestion[];
  /** The outward action categories on Ask that caused the request. */
  readonly categories?: readonly OutwardActionCategory[];
}

/** The time that a permission and a question wait for the person. Null: no limit. */
export interface AnswerTimeouts {
  readonly permissionMs: number | null;
  readonly questionMs: number | null;
}

/** Thirty minutes: enough for the short message that a scheduled run writes after a refused action. */
const defaultScheduledAnswerMarginMs = 30 * 60_000;

/** How an approval ends: the person's answer, the answers to its questions, or no answer in time. */
type ApprovalOutcome = PrepareAnswer | { readonly answers: QuestionAnswers };

export interface SessionApprovalsOptions {
  readonly newId: () => string;
  readonly redactor: Redactor;
  readonly answerTimeouts: () => AnswerTimeouts;
  readonly scheduledAnswerMarginMs?: number;
}

/** The permissions and the questions that wait for the person. It owns the open ones, and stops the turn's clock meanwhile. */
export class SessionApprovals {
  private readonly options: SessionApprovalsOptions;
  private readonly events: SessionEvents;
  private readonly running: RunningTurns;
  private readonly approvals: Map<
    string,
    { readonly question: PendingApproval; readonly resolve: (outcome: ApprovalOutcome) => void }
  >;

  constructor(options: SessionApprovalsOptions, events: SessionEvents, running: RunningTurns) {
    this.options = options;
    this.events = events;
    this.running = running;
    this.approvals = new Map();
  }

  /**
   * The first answer wins. An approval with questions takes "deny" as a skip, and "allow" only with
   * one fitting answer for each question: a plain "allow" would give the model no answers (issue #544).
   */
  answer(requestId: string, answer: ApprovalAnswer, answers?: QuestionAnswers): void {
    const pending = this.approvals.get(requestId);
    if (pending === undefined) return;
    const questions = pending.question.questions;
    if (questions === undefined) {
      if (answers !== undefined) throw new EvaError("approval_invalid", "This approval has no questions to answer.");
      this.resolveApproval(requestId, answer);
      return;
    }
    if (answer === "deny") {
      this.resolveApproval(requestId, "deny");
      return;
    }
    if (answers === undefined || !answersFit(questions, answers)) {
      throw new EvaError("approval_invalid", "Answer each question with one of its options or your own text.");
    }
    this.resolveApproval(requestId, { answers });
  }

  /** Front ends see an expired question as denied; only the asker learns that it expired. */
  private resolveApproval(requestId: string, outcome: ApprovalOutcome, stopped = false): void {
    const pending = this.approvals.get(requestId);
    if (pending === undefined) return;
    this.approvals.delete(requestId);
    pending.resolve(outcome);
    const answered = typeof outcome === "object";
    this.events.emit(pending.question.sessionId, {
      kind: "approval_resolved",
      requestId,
      answer: answered ? "allow" : outcome === "expired" ? "deny" : outcome,
      // Nobody answered: the time ran out, or the turn stopped.
      timedOut: outcome === "expired",
      ...(stopped ? { stopped: true } : {}),
      ...(answered ? { answers: outcome.answers } : {}),
    });
  }

  /** The approvals that wait for an answer, so a front end that missed the event still shows them. */
  pending(): PendingApproval[] {
    return [...this.approvals.values()].map((pending) => pending.question);
  }

  /** `stopped`: the person stopped the turn, so a front end says so instead of "timed out". */
  expire(sessionId: string, stopped = false): void {
    for (const [requestId, pending] of this.approvals) {
      if (pending.question.sessionId === sessionId) this.resolveApproval(requestId, "expired", stopped);
    }
  }

  /** Asks the person, and waits for the answer, the time limit or the end of the turn. */
  request(
    sessionId: string,
    toolName: string,
    summary: string,
    questions: readonly ApprovalQuestion[] | null,
    signal: AbortSignal,
    categories: readonly OutwardActionCategory[] = [],
  ): Promise<ApprovalOutcome> {
    // The stop already expired the open questions, so a later one would wait for nobody.
    if (signal.aborted) return Promise.resolve("expired");
    const requestId = this.options.newId();
    const redactor = this.options.redactor;
    const limits = this.options.answerTimeouts();
    const clock = this.running.clockOf(sessionId);
    const limitMs = questions === null ? this.permissionLimitMs(sessionId, limits, clock) : limits.questionMs;
    clock?.pause();
    return new Promise<ApprovalOutcome>((resolve) => {
      const timer =
        limitMs === null
          ? undefined
          : setTimeout(() => {
              this.resolveApproval(requestId, "expired");
            }, limitMs);
      this.approvals.set(requestId, {
        question: {
          requestId,
          sessionId,
          toolName,
          summary: redactor.redact(summary),
          ...(questions === null ? {} : { questions: redactedQuestions(questions, redactor) }),
          ...(categories.length === 0 ? {} : { categories }),
        },
        resolve: (outcome) => {
          clearTimeout(timer);
          clock?.resume();
          resolve(outcome);
        },
      });
      this.events.emit(sessionId, {
        kind: "approval_needed",
        requestId,
        toolName,
        summary,
        ...(questions === null ? {} : { questions }),
        ...(categories.length === 0 ? {} : { categories }),
      });
    });
  }

  /**
   * A scheduled run waits for its yes until shortly before the cap: the person is away, and a late
   * tap must still act (#1405). The margin leaves the run time to say what it did not do. It never
   * waits less than the person's own time to answer, so a run late in its turn is no worse off.
   */
  private permissionLimitMs(sessionId: string, limits: AnswerTimeouts, clock: TurnClock | undefined): number | null {
    const capLeft = clock?.capLeftMs() ?? null;
    if (!this.running.isScheduled(sessionId) || capLeft === null) return limits.permissionMs;
    const scheduled = capLeft - (this.options.scheduledAnswerMarginMs ?? defaultScheduledAnswerMarginMs);
    if (scheduled <= 0) return limits.permissionMs;
    return limits.permissionMs === null ? scheduled : Math.max(limits.permissionMs, scheduled);
  }
}

/** One fitting answer for each question. */
function answersFit(questions: readonly ApprovalQuestion[], answers: QuestionAnswers): boolean {
  return (
    answers.length === questions.length &&
    answers.every((answer, index) => {
      const question = questions[index];
      return question !== undefined && answerFits(question, answer);
    })
  );
}
