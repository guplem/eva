/** Hides the secrets in each text of a chat event, before Eva keeps the event or sends it (lesson 95). */
import type { ApprovalQuestion, CoreEventPayload, EngineEventPayload } from "../../shared/events.ts";
import type { Redactor } from "../../shared/redaction.ts";
import { boundedDetail, redactedJsonText } from "../../shared/tool-details.ts";

export function redactPayload(payload: EngineEventPayload, redactor: Redactor): EngineEventPayload;
export function redactPayload(
  payload: EngineEventPayload | CoreEventPayload,
  redactor: Redactor,
): EngineEventPayload | CoreEventPayload;
export function redactPayload(
  payload: EngineEventPayload | CoreEventPayload,
  redactor: Redactor,
): EngineEventPayload | CoreEventPayload {
  switch (payload.kind) {
    // The stream redactor of the turn already redacted the whole block of a text_delta. This pass is cheap.
    case "text":
    case "text_delta":
    case "notice":
    case "message_received":
      return { ...payload, text: redactor.redact(payload.text) };
    case "turn_failed":
      return { ...payload, reason: redactor.redact(payload.reason) };
    case "tool_started": {
      const { input } = payload;
      return {
        ...payload,
        summary: redactor.redact(payload.summary),
        ...(input === undefined
          ? {}
          : { input: boundedDetail(redactedJsonText(input, (text) => redactor.redact(text))) }),
      };
    }
    case "approval_needed": {
      const { questions } = payload;
      return {
        ...payload,
        summary: redactor.redact(payload.summary),
        ...(questions === undefined ? {} : { questions: redactedQuestions(questions, redactor) }),
      };
    }
    case "approval_resolved": {
      const { answers } = payload;
      if (answers === undefined) return payload;
      // The person's own text can hold a secret. The option indexes cannot.
      return {
        ...payload,
        answers: answers.map((answer) =>
          answer.other === undefined ? answer : { ...answer, other: redactor.redact(answer.other) },
        ),
      };
    }
    case "task_changed":
      return { ...payload, description: redactor.redact(payload.description) };
    case "session_renamed":
      return { ...payload, title: redactor.redact(payload.title) };
    case "fork_named":
      return { ...payload, name: redactor.redact(payload.name) };
    case "page_pinned":
      return payload.path === null ? payload : { ...payload, path: redactor.redact(payload.path) };
    case "tool_finished": {
      const { output } = payload;
      return output === undefined
        ? payload
        : { ...payload, output: boundedDetail(redactedJsonText(output, (text) => redactor.redact(text))) };
    }
    case "history_lost":
    case "usage_limit":
    case "turn_finished":
    case "session_deleted":
    case "session_seen":
    case "session_archived":
    case "session_closed":
    case "session_model_changed":
      return payload;
    // The message queue builds the message from redacted texts, and the snapshot keeps the same object.
    case "turn_started":
      return payload;
    case "project_work_started":
      return { ...payload, request: redactor.redact(payload.request) };
  }
}

export function redactedQuestions(questions: readonly ApprovalQuestion[], redactor: Redactor): ApprovalQuestion[] {
  return questions.map((question) => ({
    ...question,
    question: redactor.redact(question.question),
    header: redactor.redact(question.header),
    options: question.options.map((option) => ({
      label: redactor.redact(option.label),
      description: redactor.redact(option.description),
    })),
  }));
}
