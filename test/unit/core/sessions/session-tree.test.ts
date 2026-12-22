import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { assertOpen, historyOf, pointAt } from "../../../../src/core/sessions/session-tree.ts";
import { chatRecord, sessionParts, type SessionParts } from "../../../support/session-parts.ts";

let parts: SessionParts;
beforeEach(() => {
  parts = sessionParts();
  parts.store.save(chatRecord("root", { turns: [{ startSnapshot: "s0" }, { endSnapshot: "e1" }, {}] }));
  parts.store.save(chatRecord("fork", { parentId: "root", forkAtMessageId: "root-m1", turns: [{}] }));
  parts.store.save(chatRecord("deep", { parentId: "fork", forkAtMessageId: "fork-m0", turns: [{}] }));
});
afterEach(() => parts.dispose());

const messages = (sessionId: string): (string | null)[] =>
  parts.tree.branchTurns(sessionId).map((turn) => turn.lastMessageId);

describe("the tree", () => {
  test("a chat that is not there has its own error", () => {
    expect(() => parts.tree.get("gone")).toThrow("No session gone.");
    expect(parts.tree.list()).toHaveLength(3);
  });

  test("a fork of a fork belongs to the root chat", () => {
    expect(parts.tree.chatOf("deep").id).toBe("root");
    expect(parts.tree.treeOf("root")).toEqual(["root", "fork", "deep"]);
  });

  test("a loop of parents and a missing parent end the walk", () => {
    parts.store.save(chatRecord("a", { parentId: "b", forkAtMessageId: "b-m0" }));
    parts.store.save(chatRecord("b", { parentId: "a", forkAtMessageId: "a-m0" }));
    parts.store.save(chatRecord("lost", { parentId: "gone" }));
    expect(["a", "b"]).toContain(parts.tree.chatOf("a").id);
    expect(parts.tree.branchTurns("a")).toEqual([]);
    expect(parts.tree.chatOf("lost").id).toBe("lost");
  });

  test("a branch holds the turns of its parents up to each fork point", () => {
    expect(messages("deep")).toEqual(["root-m0", "root-m1", "fork-m0", "deep-m0"]);
    parts.store.save(chatRecord("fresh", { parentId: "root", turns: [{}] }));
    expect(messages("fresh")).toEqual(["fresh-m0"]);
  });
});

describe("the points of a history", () => {
  test("a retry goes on from the answer before the turn, or from the fork point", () => {
    expect(parts.tree.retryPoint("root", 2)).toEqual({ engineSessionId: "engine-root", atMessageId: "root-m1" });
    expect(parts.tree.retryPoint("fork", 0)).toEqual({ engineSessionId: "engine-root", atMessageId: "root-m1" });
    expect(parts.tree.retryPoint("root", 0)).toBeNull();
    expect(() => parts.tree.retryPoint("root", 9)).toThrow("Session root has no turn 9.");
  });

  test("a chat from another clone goes back to the point that it came from", () => {
    const forkedFrom = { sessionId: "old", clone: "clone-0", engineSessionId: "engine-old", atMessageId: "old-m0" };
    parts.store.save(chatRecord("moved", { forkedFrom, turns: [{}] }));
    expect(parts.tree.retryPoint("moved", 0)).toEqual({ engineSessionId: "engine-old", atMessageId: "old-m0" });
  });

  test("a moved turn is in the engine session where it ran", () => {
    const ranIn = { sessionId: "gone", turnIndex: 0, engineSessionId: "engine-gone" };
    const heir = chatRecord("heir", { turns: [{ ranIn }] });
    parts.store.save(heir);
    expect(parts.tree.historyPointAt("heir", "heir-m0").engineSessionId).toBe("engine-gone");
    expect(pointAt(heir, "unknown").engineSessionId).toBe("engine-heir");
  });

  test("the snapshots of a turn, or an error when Eva kept none", () => {
    expect(parts.tree.startSnapshotOf(parts.tree.get("root"), 0)).toBe("s0");
    expect(parts.tree.endSnapshotAt("root", "root-m1")).toBe("e1");
    expect(() => parts.tree.startSnapshotOf(parts.tree.get("root"), 1)).toThrow("no snapshot of the files before");
    expect(() => parts.tree.endSnapshotAt("root", "root-m0")).toThrow("no snapshot of the files at");
  });
});

describe("historyOf", () => {
  const failed = { failure: "no", lastMessageId: null };
  test("a new chat starts, a chat with an answer or a failed turn continues", () => {
    expect(historyOf(chatRecord("a")).kind).toBe("new");
    expect(historyOf(chatRecord("a", { turns: [{}] })).kind).toBe("continue");
    expect(historyOf(chatRecord("a", { turns: [failed] })).kind).toBe("continue");
    expect(historyOf(chatRecord("a", { turns: [{}], historyLost: true })).kind).toBe("new");
  });

  test("a fork forks until one of its turns finished", () => {
    const fork = { parentId: "root", forkAtMessageId: "root-m0", forkFromEngineSessionId: "engine-root" };
    const expected = { kind: "fork" as const, fromEngineSessionId: "engine-root", atMessageId: "root-m0" };
    expect(historyOf(chatRecord("f", fork))).toEqual(expected);
    expect(historyOf(chatRecord("f", { ...fork, turns: [failed] }))).toEqual(expected);
  });

  test("a branch with only moved turns forks from the last one", () => {
    const ranIn = { sessionId: "gone", turnIndex: 0, engineSessionId: "engine-gone" };
    expect(historyOf(chatRecord("h", { turns: [{ ranIn }] }))).toEqual({
      kind: "fork",
      fromEngineSessionId: "engine-gone",
      atMessageId: "h-m0",
    });
  });
});

test("a closed chat refuses", () => {
  expect(() => assertOpen(chatRecord("a", { closed: true }))).toThrow("This chat is closed");
  expect(() => assertOpen(chatRecord("a"))).not.toThrow();
});
