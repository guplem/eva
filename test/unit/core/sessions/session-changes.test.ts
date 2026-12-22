import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { assertPinnable } from "../../../../src/core/sessions/session-changes.ts";
import { chatRecord, sessionParts, type SessionParts } from "../../../support/session-parts.ts";

let parts: SessionParts;
beforeEach(() => {
  parts = sessionParts();
  parts.store.save(chatRecord("a", { turns: [{}, {}] }));
  parts.store.save(chatRecord("new"));
});
afterEach(() => parts.dispose());

describe("the model, the effort and the engine", () => {
  test("a running turn blocks the model, and not the effort", () => {
    const { changes, runtimes, kinds } = parts;
    expect(changes.setModel("a", "haiku").modelAlias).toBe("haiku");
    changes.setModel("a", "haiku");
    runtimes.of("a").busy = true;
    expect(() => changes.setModel("a", "opus")).toThrow("while a turn runs");
    expect(changes.setEffort("a", "high").effort).toBe("high");
    changes.setEffort("a", "high");
    expect(kinds()).toEqual(["session_model_changed", "session_model_changed"]);
  });

  test("the engine is chosen before the first message, and a fork keeps it", () => {
    const { changes, store } = parts;
    store.save(chatRecord("fork", { parentId: "a" }));
    expect(changes.setEngine("new", "claude-code").engine).toBe("claude-code");
    expect(() => changes.setEngine("a", "claude-code")).toThrow("before its first message");
    expect(() => changes.setEngine("fork", "claude-code")).toThrow("A fork keeps the engine");
    expect(() => changes.setEngine("new", "pi")).toThrow("not available");
  });
});

describe("a pinned page", () => {
  test("moves and goes in every chat that pins it", () => {
    const { changes, store, sent } = parts;
    changes.pinPage("a", "one.md");
    changes.pinPage("a", "one.md");
    changes.repinEverywhere("one.md", "two.md");
    expect(store.get("a")?.pinnedPage).toBe("two.md");
    changes.unpinEverywhere("two.md");
    expect(store.get("a")?.pinnedPage).toBeNull();
    expect(sent.map((event) => (event.kind === "page_pinned" ? event.path : "other"))).toEqual([
      "one.md",
      "two.md",
      null,
    ]);
  });

  test("is only for a chat with Eva", () => {
    expect(() => assertPinnable(chatRecord("p", { mode: "project" }))).toThrow("Only a chat with Eva pins a page.");
    expect(() => assertPinnable(chatRecord("p"))).not.toThrow();
  });
});

test("the seen count stays in the stored turns, and only an unread mark lowers it", () => {
  const { changes, kinds } = parts;
  expect(changes.markUnread("a").seenTurns).toBe(1);
  changes.markUnread("a");
  expect(changes.markSeen("a", 9).seenTurns).toBe(2);
  expect(changes.markSeen("a", 1).seenTurns).toBe(2);
  expect(kinds()).toEqual(["session_seen", "session_seen"]);
});

test("the archive sends one event for one change", () => {
  const { changes, kinds } = parts;
  changes.setArchived("a", true);
  changes.setArchived("a", true);
  expect(changes.setArchived("a", false).archived).toBe(false);
  expect(kinds()).toEqual(["session_archived", "session_archived"]);
});

test("only a new chat continues another one, with the summary as its draft", () => {
  const { changes } = parts;
  const summary = " What we did. ";
  expect(changes.continueFrom("new", "a", summary)).toMatchObject({
    continuedFrom: "a",
    firstMessageDraft: "What we did.",
    title: "New chat (continued)",
    titleByHand: true,
  });
  expect(changes.continueFrom("new", "a", null).firstMessageDraft).toBeNull();
  expect(() => changes.continueFrom("a", "new", null)).toThrow("Only a new chat");
});

test("a close takes every fork, but not while one works", () => {
  const { changes, store, runtimes, kinds } = parts;
  store.save(chatRecord("fork", { parentId: "a" }));
  runtimes.of("fork").busy = true;
  expect(() => changes.close("a")).toThrow("still working");
  runtimes.of("fork").busy = false;
  expect(changes.close("a")).toEqual(["a", "fork"]);
  expect(changes.close("a")).toEqual(["a", "fork"]);
  expect(kinds()).toEqual(["session_closed", "session_closed"]);
  expect(() => changes.setModel("a", "haiku")).toThrow("This chat is closed");
});
