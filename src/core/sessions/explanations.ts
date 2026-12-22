import { EvaError } from "../../shared/errors.ts";
import type { Logger } from "../../shared/logger.ts";
import { approvalExplains, toolCategory } from "../../shared/outward-actions.ts";
import type { ModelCallResult, ModelCalls } from "../model-calls/model-calls.ts";
import type { SessionManager } from "./session-manager.ts";
import { StepExplainer } from "./step-explainer.ts";

export interface ExplanationsOptions {
  readonly sessions: Pick<SessionManager, "get" | "pendingApprovals">;
  readonly modelCalls: ModelCalls;
  readonly redact: (text: string) => string;
  readonly logger?: Logger;
}

/** The plain-words explanations of the steps and of the requests that wait for permission. */
export class Explanations {
  private readonly options: ExplanationsOptions;
  private readonly stepExplainer: StepExplainer;
  /** One explanation for each waiting request, so a second device or a reload asks no new model call. */
  private readonly approvalExplanations: Map<string, Promise<ModelCallResult>>;

  constructor(options: ExplanationsOptions) {
    this.options = options;
    this.approvalExplanations = new Map();
    this.stepExplainer = new StepExplainer({
      modelCalls: options.modelCalls,
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });
  }

  /**
   * A plain-words explanation of one step (issue 963). The page sends the step, because a live step is
   * not stored yet. The text goes through the redactor again before it reaches a model.
   */
  async step(
    sessionId: string,
    step: { readonly kind: "command" | "tool"; readonly input: string; readonly output?: string | undefined },
  ): Promise<ModelCallResult> {
    const chat = this.options.sessions.get(sessionId);
    const lastText = chat.turns.at(-1)?.userText;
    return this.stepExplainer.explain({
      engine: chat.engine,
      model: chat.modelAlias,
      kind: step.kind,
      input: this.options.redact(step.input),
      ...(step.output === undefined ? {} : { output: this.options.redact(step.output) }),
      ...(lastText === undefined ? {} : { chatText: this.options.redact(lastText) }),
    });
  }

  /**
   * A plain-words explanation of a request that waits for permission (#1324). The core reads the
   * request itself, so the page sends only its id. A failed answer is not kept, so Try again asks anew.
   */
  approval(requestId: string): Promise<ModelCallResult> {
    const waiting = this.options.sessions.pendingApprovals();
    for (const id of this.approvalExplanations.keys()) {
      if (!waiting.some((approval) => approval.requestId === id)) this.approvalExplanations.delete(id);
    }
    const kept = this.approvalExplanations.get(requestId);
    if (kept !== undefined) return kept;
    const approval = waiting.find((candidate) => candidate.requestId === requestId);
    if (approval === undefined) throw new EvaError("approval_invalid", "This request has an answer already.");
    if (approval.questions !== undefined || !approvalExplains(approval.toolName, approval.summary)) {
      throw new EvaError("approval_invalid", "This request runs no step to explain.");
    }
    const chat = this.options.sessions.get(approval.sessionId);
    const lastText = chat.turns.at(-1)?.userText;
    const result = this.stepExplainer.explain({
      engine: chat.engine,
      model: chat.modelAlias,
      kind: toolCategory(approval.toolName),
      input: approval.summary,
      waiting: true,
      ...(lastText === undefined ? {} : { chatText: this.options.redact(lastText) }),
    });
    this.approvalExplanations.set(requestId, result);
    void result.then((answer) => {
      if (!answer.ok && this.approvalExplanations.get(requestId) === result)
        this.approvalExplanations.delete(requestId);
    });
    return result;
  }
}
