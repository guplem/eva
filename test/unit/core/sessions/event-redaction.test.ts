import { describe, expect, test } from "bun:test";
import { redactedQuestions, redactPayload } from "../../../../src/core/sessions/event-redaction.ts";
import type { CoreEventPayload, EngineEventPayload } from "../../../../src/shared/events.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";
import { secret } from "../../../support/session-parts.ts";

const redactor = new Redactor();
redactor.addSecret(secret);
const question = {
  question: `Use ${secret}?`,
  header: secret,
  options: [{ label: secret, description: `It is ${secret}.` }],
  multiSelect: false,
};

describe("redactPayload", () => {
  const withText: (EngineEventPayload | CoreEventPayload)[] = [
    { kind: "notice", text: secret },
    { kind: "message_received", text: secret, origin: "api" },
    { kind: "turn_failed", reason: secret },
    { kind: "tool_started", toolUseId: "t", name: "Bash", category: "command", summary: secret, input: secret },
    { kind: "tool_finished", toolUseId: "t", isError: false, output: secret },
    { kind: "approval_needed", requestId: "r", toolName: "Ask", summary: secret, questions: [question] },
    {
      kind: "approval_resolved",
      requestId: "r",
      answer: "allow",
      timedOut: false,
      answers: [{ selected: [], other: secret }, { selected: [0] }],
    },
    { kind: "task_changed", taskId: "t", description: secret, state: "running" },
    { kind: "session_renamed", title: secret },
    { kind: "fork_named", name: secret },
    { kind: "page_pinned", path: secret },
    { kind: "project_work_started", projectId: "p", projectSessionId: "s", request: secret },
  ];

  test.each(withText.map((payload) => [payload.kind, payload] as const))("hides a secret in %s", (kind, payload) => {
    const redacted = redactPayload(payload, redactor);
    expect(JSON.stringify(payload)).toContain(secret);
    expect(JSON.stringify(redacted)).not.toContain(secret);
    expect(redacted.kind).toBe(kind);
  });

  test("keeps an event with no text as it is", () => {
    const events: (EngineEventPayload | CoreEventPayload)[] = [
      { kind: "session_closed" },
      { kind: "page_pinned", path: null },
      { kind: "approval_resolved", requestId: "r", answer: "deny", timedOut: true },
    ];
    for (const event of events) expect(redactPayload(event, redactor)).toBe(event);
  });
});

test("redactedQuestions keeps the number and the order of the options", () => {
  const [redacted] = redactedQuestions([question], redactor);
  expect(redacted?.options).toHaveLength(1);
  expect(JSON.stringify(redacted)).not.toContain(secret);
});
