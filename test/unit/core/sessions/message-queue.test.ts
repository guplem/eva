import { afterEach, describe, expect, test } from "bun:test";
import type { SessionManagerOptions } from "../../../../src/core/sessions/session-manager.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import { chatRecord, plainPreparer, sessionParts, type SessionParts } from "../../../support/session-parts.ts";

let parts: SessionParts | undefined;
function start(more: Partial<SessionManagerOptions> = {}): SessionParts {
  parts = sessionParts(more);
  parts.store.save(chatRecord("a"));
  return parts;
}
afterEach(() => parts?.dispose());

describe("the queue of a chat", () => {
  test("gathers the messages of a moment into one turn, and says when the chat is free", async () => {
    const engine = new FakeEngine();
    const { queue, runtimes, kinds, tree } = start({ engines: [engine] });
    const free: boolean[] = [];
    queue.onIdle((id, { stopped }) => free.push(runtimes.isBusy(id) || stopped));
    queue.onIdle(() => {
      throw new Error("a listener must not keep the senders waiting");
    });
    await Promise.all([queue.send("a", "one"), queue.send("a", "two")]);
    expect(engine.requests.map((request) => request.prompt)).toEqual(["one\n\ntwo"]);
    expect(kinds().slice(0, 4)).toEqual(["session_renamed", "message_received", "message_received", "turn_started"]);
    expect(free).toEqual([false]);
    expect(tree.get("a").title).toBe("one");
  });

  test("runs the follow-ups of the mode, and logs an error of the work after a turn", async () => {
    const followUps = ["go on", null];
    const following = {
      ...plainPreparer,
      afterTurn: () =>
        followUps.length === 0 ? Promise.reject(new Error("no save")) : Promise.resolve(followUps.shift() ?? null),
    };
    const { queue, tree, logged } = start({
      preparers: { assistant: following, project: following, specialist: following },
    });
    await queue.send("a", "hello", "telegram");
    expect(tree.get("a").turns.map((turn) => turn.fromEva)).toEqual([false, true]);
    expect(tree.get("a").seenTurns).toBe(1);
    expect(await queue.sendWithResult("a", "again", "api")).toBeNull();
    expect(logged).toEqual(["error The work after a turn failed."]);
  });

  test("gives the failure of the turn that carried the message", async () => {
    const { queue } = start({ engines: [new FakeEngine(() => [{ kind: "turn_failed", reason: "no login" }])] });
    expect(await queue.sendWithResult("a", "hello", "api")).toBe("no login");
  });

  test("a stored turn runs again with its own sender", async () => {
    const { queue, tree } = start();
    const [turn] = chatRecord("old", { turns: [{ fromEva: true, userText: "result" }] }).turns;
    if (turn === undefined) throw new Error("The test needs one turn.");
    await queue.sendAgain("a", turn);
    expect(tree.get("a").turns[0]).toMatchObject({ userText: "result", fromEva: true });
  });
});

describe("a client id", () => {
  test("runs its message once, and a deleted chat forgets it", async () => {
    const { queue, tree } = start();
    const first = queue.send("a", "hello", "api", { clientId: "c1" });
    expect(queue.send("a", "hello", "api", { clientId: "c1" })).toBe(first);
    expect([queue.knowsClientId("a", "c1"), queue.startedClientId("a", "c1")]).toEqual([true, false]);
    await first;
    expect(queue.startedClientId("a", "c1")).toBe(true);
    expect(queue.withdraw("a", "c1")).toBe(false);
    expect(tree.get("a").turns).toHaveLength(1);
    queue.forget("a");
    expect(queue.knowsClientId("a", "c1")).toBe(false);
  });

  test("takes one waiting message back, and an empty queue runs nothing", async () => {
    const { queue, runtimes, tree, kinds } = start();
    const first = queue.send("a", "same", "api", { clientId: "c1" });
    void queue.send("a", "same", "api", { clientId: "c2" });
    expect(queue.withdraw("a", "c2")).toBe(true);
    expect(runtimes.of("a").pending?.messages).toHaveLength(1);
    expect(queue.withdraw("a", "c1")).toBe(true);
    await first;
    await queue.send("a", "same", "api", { clientId: "c1" });
    expect(queue.withdraw("a", "never came")).toBe(true);
    expect(queue.startedClientId("a", "unknown")).toBe(false);
    expect(runtimes.isActive("a")).toBe(false);
    expect(tree.get("a").turns).toEqual([]);
    expect(kinds()).not.toContain("turn_started");
  });

  test("the queue keeps only the newest ids of a chat", () => {
    const { queue } = start();
    for (let index = 0; index <= 100; index += 1) queue.withdraw("a", `w${String(index)}`);
    expect([queue.knowsClientId("a", "w0"), queue.knowsClientId("a", "w100")]).toEqual([false, true]);
  });
});
