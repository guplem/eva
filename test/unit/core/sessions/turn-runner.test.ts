import { afterEach, describe, expect, test } from "bun:test";
import type { SessionManagerOptions } from "../../../../src/core/sessions/session-manager.ts";
import type { EngineEventPayload } from "../../../../src/shared/events.ts";
import { maxDetailLength } from "../../../../src/shared/tool-details.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import { chatRecord, plainPreparer, sessionParts, type SessionParts } from "../../../support/session-parts.ts";

const sender = { fromEva: false, projectReports: [], personText: null };
let parts: SessionParts | undefined;
function start(engine: FakeEngine, more: Partial<SessionManagerOptions> = {}): SessionParts {
  parts = sessionParts({ engines: [engine], ...more });
  parts.store.save(chatRecord("a"));
  return parts;
}
afterEach(() => parts?.dispose());

const run = async (given: SessionParts, prompt = "hello"): Promise<{ failure: string | null; stopped: boolean }> => {
  const result = { failure: null, stopped: false };
  await given.runner.runTurn("a", prompt, sender, result);
  return result;
};

describe("runTurn", () => {
  test("records the turn before its end event, and leaves nothing of it behind", async () => {
    const given = start(new FakeEngine());
    let turnsAtEnd = 0;
    let wasRunning = true;
    given.events.subscribe((event) => {
      if (event.kind !== "turn_finished") return;
      turnsAtEnd = given.tree.get("a").turns.length;
      wasRunning = given.runtimes.isTurnRunning("a");
    });
    expect(await run(given)).toEqual({ failure: null, stopped: false });
    expect([turnsAtEnd, wasRunning]).toEqual([1, false]);
    expect(given.kinds()).toEqual(["text", "turn_finished"]);
    expect(given.running.runningTurns().turns).toEqual([]);
    expect(given.running.clockOf("a")).toBeUndefined();
    expect(given.runtimes.find("a")).toMatchObject({ controller: null, addProjectWork: null });
  });

  test("an engine that ends with no end event fails the turn once", async () => {
    const given = start(new FakeEngine(() => []));
    expect((await run(given)).failure).toBe("The engine stopped without ending the turn.");
    expect(given.kinds()).toEqual(["turn_failed"]);
    expect(given.tree.get("a").turns[0]?.failure).toBe("The engine stopped without ending the turn.");
  });

  test("an engine that is not there, and a mode that cannot prepare, fail the turn", async () => {
    const given = start(new FakeEngine(), { engines: [] });
    expect((await run(given)).failure).toContain("is not available");
    given.dispose();
    const refusing = { ...plainPreparer, prepare: () => Promise.reject(new Error("no vault")) };
    const other = start(new FakeEngine(), {
      preparers: { assistant: refusing, project: refusing, specialist: refusing },
    });
    expect((await run(other)).failure).toBe("no vault");
  });

  test("keeps the tasks and the tools of the turn, and cuts the details past the budget", async () => {
    const big = "x".repeat(maxDetailLength);
    const given = start(
      new FakeEngine((request) => {
        const events: EngineEventPayload[] = [
          { kind: "text_delta", text: "Hel", startsBlock: true },
          { kind: "task_changed", taskId: "t", description: "tests", state: "running" },
          { kind: "tool_started", toolUseId: "1", name: "Bash", category: "command", summary: "ls", input: big },
        ];
        for (let index = 0; index < 3; index += 1)
          events.push(
            {
              kind: "tool_started",
              toolUseId: `n${String(index)}`,
              name: "Read",
              category: "tool",
              summary: "r",
              input: big,
            },
            { kind: "tool_finished", toolUseId: `n${String(index)}`, isError: false, output: big },
          );
        return [...events, ...FakeEngine.answer(request, "Hello")];
      }),
    );
    await run(given);
    expect(given.tree.get("a").turns[0]).toMatchObject({ toolCount: 4, commandCount: 1, taskCount: 1 });
    const last = given.sent.filter((event) => event.kind === "tool_started").at(-1);
    expect(last).not.toHaveProperty("input");
    expect(given.sent.filter((event) => event.kind === "tool_finished").at(-1)).not.toHaveProperty("output");
  });
});
