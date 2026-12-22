import { afterEach, describe, expect, test } from "bun:test";
import type { AnswerTimeouts } from "../../../../src/core/sessions/session-approvals.ts";
import { TurnClock } from "../../../../src/core/sessions/turn-clock.ts";
import type { SessionManagerOptions } from "../../../../src/core/sessions/session-manager.ts";
import { secret, sessionParts, type SessionParts } from "../../../support/session-parts.ts";

let parts: SessionParts | undefined;
function start(limits: Partial<AnswerTimeouts> = {}, more: Partial<SessionManagerOptions> = {}): SessionParts {
  parts = sessionParts({ answerTimeouts: () => ({ permissionMs: null, questionMs: null, ...limits }), ...more });
  return parts;
}
afterEach(() => parts?.dispose());

const live = new AbortController().signal;
const question = { question: "Which?", header: "Pick", options: [{ label: "A", description: "" }], multiSelect: false };

describe("a permission", () => {
  test("waits until the first answer, and shows no secret meanwhile", async () => {
    const { approvals, kinds } = start();
    const outcome = approvals.request("a", "Bash", `run ${secret}`, null, live, ["pushCode"]);
    const [pending] = approvals.pending();
    expect(pending).toMatchObject({ requestId: "id-1", sessionId: "a", toolName: "Bash", categories: ["pushCode"] });
    expect(pending?.summary).not.toContain(secret);
    approvals.answer("id-1", "allow");
    approvals.answer("id-1", "deny");
    expect(await outcome).toBe("allow");
    expect(approvals.pending()).toEqual([]);
    expect(kinds()).toEqual(["approval_needed", "approval_resolved"]);
  });

  test("ends as denied for the front ends when nobody answers in time", async () => {
    const { approvals, sent } = start({ permissionMs: 1 });
    expect(await approvals.request("a", "Bash", "run", null, live)).toBe("expired");
    expect(sent.at(-1)).toMatchObject({ kind: "approval_resolved", answer: "deny", timedOut: true });
  });

  test("ends with its turn, and a stopped turn opens no other", async () => {
    const { approvals, sent } = start();
    const other = approvals.request("b", "Bash", "run", null, live);
    const outcome = approvals.request("a", "Bash", "run", null, live);
    approvals.expire("a", true);
    expect(await outcome).toBe("expired");
    expect(sent.at(-1)).toMatchObject({ sessionId: "a", stopped: true });
    expect(await approvals.request("a", "Bash", "run", null, AbortSignal.abort())).toBe("expired");
    expect(approvals.pending().map((pending) => pending.sessionId)).toEqual(["b"]);
    approvals.expire("b");
    await other;
  });

  test("of a scheduled run waits until shortly before the cap (#1405)", async () => {
    const { approvals, running } = start({ permissionMs: 1 }, { scheduledAnswerMarginMs: 10 });
    const clock = TurnClock.start({ limitMs: 10_000, capMs: 90, onLimit: () => undefined });
    running.setClock("a", clock);
    running.setScheduled("a", true);
    const started = performance.now();
    expect(await approvals.request("a", "Bash", "run", null, live)).toBe("expired");
    expect(performance.now() - started).toBeGreaterThan(40);
    clock.stop();
  });

  test("refuses the answers of questions", () => {
    const { approvals } = start();
    void approvals.request("a", "Bash", "run", null, live);
    expect(() => approvals.answer("id-1", "allow", [{ selected: [0] }])).toThrow("has no questions");
  });
});

describe("the questions of a model", () => {
  test("need one fitting answer each", async () => {
    const { approvals } = start({ permissionMs: 1 });
    const outcome = approvals.request("a", "Ask", "Which?", [question], live);
    expect(() => approvals.answer("id-1", "allow")).toThrow("Answer each question");
    expect(() => approvals.answer("id-1", "allow", [{ selected: [7] }])).toThrow("Answer each question");
    approvals.answer("id-1", "allow", [{ selected: [0] }]);
    expect(await outcome).toEqual({ answers: [{ selected: [0] }] });
  });

  test("a deny skips them", async () => {
    const { approvals } = start();
    const outcome = approvals.request("a", "Ask", "Which?", [question], live);
    approvals.answer("id-1", "deny");
    expect(await outcome).toBe("deny");
  });
});
