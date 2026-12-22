import { describe, expect, test } from "bun:test";
import { ModelCalls } from "../../../../src/core/model-calls/model-calls.ts";
import { Explanations } from "../../../../src/core/sessions/explanations.ts";
import type { PendingApproval } from "../../../../src/core/sessions/session-approvals.ts";
import type { SessionRecord } from "../../../../src/core/sessions/session-store.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";
import { FakeEngine, type FakeTurnScript } from "../../../support/fake-engine.ts";

const request: PendingApproval = { requestId: "r1", sessionId: "s1", toolName: "Bash", summary: "git push" };

function make(script?: FakeTurnScript): { explanations: Explanations; engine: FakeEngine; pending: PendingApproval[] } {
  const engine = new FakeEngine(script);
  const redact = (text: string): string => text.replaceAll("secret", "****");
  const chat: Partial<SessionRecord> = {
    engine: "claude-code",
    modelAlias: "opus",
    turns: [{ userText: "Use the secret" } as SessionRecord["turns"][number]],
  };
  const pending = [request];
  const explanations = new Explanations({
    sessions: { get: () => chat as SessionRecord, pendingApprovals: () => pending },
    modelCalls: new ModelCalls({ engines: [engine], environment: {}, redact, timeoutMs: 5_000 }),
    redact,
  });
  return { explanations, engine, pending };
}

function codeOf(work: () => unknown): string {
  try {
    void work();
  } catch (error) {
    if (isEvaError(error)) return error.code;
    throw error;
  }
  return "no error";
}

describe("Explanations", () => {
  test("a step loses its secrets before it reaches a model", async () => {
    const { explanations, engine } = make();
    expect(await explanations.step("s1", { kind: "command", input: "echo secret", output: "secret" })).toMatchObject({
      ok: true,
    });
    expect(engine.requests[0]?.prompt).toContain("echo ****");
    expect(engine.requests[0]?.prompt).not.toContain("secret");
  });

  test("two devices share one explanation of a waiting request", async () => {
    const { explanations, engine } = make();
    const first = explanations.approval("r1");
    expect(explanations.approval("r1")).toBe(first);
    await first;
    expect(explanations.approval("r1")).toBe(first);
    expect(engine.requests).toHaveLength(1);
  });

  test("a failed explanation is not kept, so Try again asks anew", async () => {
    const { explanations, engine } = make((turn, number) => FakeEngine.answer(turn, number === 1 ? "" : "1. Pushes."));
    expect((await explanations.approval("r1")).ok).toBe(false);
    expect(await explanations.approval("r1")).toEqual({ ok: true, text: "1. Pushes." });
    expect(engine.requests).toHaveLength(2);
  });

  test("an answered request, a question and a request with no step are refused", async () => {
    const { explanations, pending } = make();
    await explanations.approval("r1");
    pending.splice(0, 1, { ...request, requestId: "r2", questions: [] }, { ...request, requestId: "r3", summary: " " });
    for (const id of ["r1", "r2", "r3"]) expect(codeOf(() => explanations.approval(id))).toBe("approval_invalid");
  });
});
