import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chatPrompt,
  chatRecord,
  plainPreparer,
  sessionParts,
  type SessionParts,
} from "../../../support/session-parts.ts";

let parts: SessionParts;
let forgotten: string[];
beforeEach(() => {
  forgotten = [];
  const preparer = { ...plainPreparer, forget: (_: unknown, ids: readonly string[]) => void forgotten.push(...ids) };
  parts = sessionParts({ preparers: { assistant: preparer, project: preparer, specialist: preparer } });
  const turns = [0, 1, 2, 3].map((index) => ({ startSnapshot: `s${String(index)}` }));
  parts.store.save(chatRecord("a", { title: "Door", turns }));
});
afterEach(() => parts.dispose());

const messages = (id: string): (string | null)[] => parts.tree.get(id).turns.map((turn) => turn.lastMessageId);

describe("the delete of a chat", () => {
  test("takes every fork, and tells the front ends when all are gone", () => {
    const { deletion, store, events, tree } = parts;
    store.save(chatRecord("f", { parentId: "a", forkAtMessageId: "a-m0" }));
    const left: number[] = [];
    events.subscribe(() => left.push(tree.list().length));
    expect(deletion.delete("a")).toEqual(["a", "f"]);
    expect(left).toEqual([0, 0]);
    expect(forgotten).toEqual(["s0", "s1", "s2", "s3"]);
  });

  test("waits for a working chat, and keeps the snapshots of a folder that goes", () => {
    const { deletion, runtimes, events } = parts;
    events.emit("a", { kind: "turn_failed", reason: "no" });
    runtimes.of("a").busy = true;
    expect(() => deletion.delete("a")).toThrow("still working");
    runtimes.of("a").busy = false;
    deletion.delete("a", { forgetSnapshots: false });
    expect(forgotten).toEqual([]);
    expect(runtimes.find("a")).toBeUndefined();
    expect(events.lastFailureOf("a")).toBeUndefined();
  });
});

describe("the stored prompts (#1464)", () => {
  test("go with their chat, but the fork of a deleted branch keeps its own", () => {
    const { creation, deletion, prompts } = parts;
    prompts.save("a", chatPrompt("The first rules."));
    const fork = creation.fork("a", "a-m0");
    expect(deletion.deleteBranch("a").heirId).toBe(fork.id);
    expect(prompts.get("a")).toBeNull();
    expect(prompts.get(fork.id)?.text).toBe("The first rules.");
    deletion.delete(fork.id);
    expect(prompts.get(fork.id)).toBeNull();
  });
});

describe("the delete of a branch", () => {
  test("gives the shared turns to the oldest fork, and the later ones to the next", () => {
    const { deletion, store, sent, tree } = parts;
    store.save(chatRecord("old", { parentId: "a", forkAtMessageId: "a-m0", turns: [{}] }));
    store.save(chatRecord("later", { parentId: "a", forkAtMessageId: "a-m2" }));
    store.save(chatRecord("same", { parentId: "a", forkAtMessageId: "a-m2" }));
    store.save(chatRecord("early", { parentId: "a", forkAtMessageId: "a-m0" }));
    store.save(chatRecord("work", { mode: "project", reportsTo: "a", continuedFrom: "a" }));
    expect(deletion.deleteBranch("a")).toEqual({ deleted: ["a"], heirId: "old" });
    expect(messages("old")).toEqual(["a-m0", "old-m0"]);
    expect(messages("later")).toEqual(["a-m1", "a-m2"]);
    expect(tree.get("old")).toMatchObject({
      title: "Door",
      parentId: null,
      turns: [{ ranIn: { sessionId: "a" } }, {}],
    });
    expect([tree.get("same").parentId, tree.get("early").parentId]).toEqual(["later", "old"]);
    expect(tree.get("work")).toMatchObject({ reportsTo: "old", continuedFrom: "old" });
    expect(forgotten).toEqual(["s3"]);
    expect(sent.at(-1)).toMatchObject({ kind: "session_deleted", sessionId: "a", heirId: "old" });
    // The branch where the turns ran is gone, so the last delete names it for the vault's snapshots.
    deletion.delete("old");
    expect(sent.findLast((event) => event.sessionId === "old")).toMatchObject({ snapshotsOf: ["a"] });
  });

  test("moves the place of a turn that runs in the heir", () => {
    const { deletion, store, running } = parts;
    store.save(chatRecord("f", { parentId: "a", forkAtMessageId: "a-m1" }));
    running.setMessage("f", {
      userText: "hello",
      fromEva: false,
      personText: null,
      projectReports: [],
      turnIndex: 0,
      clientIds: [],
    });
    deletion.deleteBranch("a");
    expect(running.runningTurns().turns[0]?.message?.turnIndex).toBe(2);
  });

  test("with no fork deletes the chat, and a working branch stays", () => {
    const { deletion, store, runtimes } = parts;
    store.save(chatRecord("f", { parentId: "a", forkAtMessageId: null }));
    runtimes.of("a").busy = true;
    expect(() => deletion.deleteBranch("a")).toThrow("still working");
    runtimes.of("a").busy = false;
    expect(deletion.deleteBranch("a").heirId).toBe("f");
    expect(messages("f")).toEqual([]);
    expect(deletion.deleteBranch("f")).toEqual({ deleted: ["f"], heirId: null });
  });
});
