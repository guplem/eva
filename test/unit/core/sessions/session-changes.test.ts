import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { assertPinnable } from "../../../../src/core/sessions/session-changes.ts";
import { chatRecord, partsNow, sessionParts, type SessionParts } from "../../../support/session-parts.ts";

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

describe("a chat that comes back at a time (#1521)", () => {
  const soon = new Date(partsNow.getTime() + 30 * 60_000).toISOString();
  let now: Date;
  beforeEach(() => {
    parts.dispose();
    now = partsNow;
    parts = sessionParts({ now: () => now });
    parts.store.save(chatRecord("a", { turns: [{}, {}] }));
    parts.store.save(chatRecord("new"));
  });

  test("waits in the archive until its time, then comes back unread with one reminder", () => {
    const { changes, store, sent } = parts;
    expect(changes.setArchived("a", true, soon)).toMatchObject({ archived: true, remindAt: soon });
    changes.setArchived("a", true, soon);
    changes.wakeReminders();
    expect(store.get("a")?.archived).toBe(true);
    now = new Date(soon);
    changes.wakeReminders();
    changes.wakeReminders();
    expect(store.get("a")).toMatchObject({ archived: false, remindAt: null, remindedAt: soon, seenTurns: 1 });
    expect(sent).toMatchObject([
      { kind: "session_archived", archived: true },
      { kind: "session_archived", archived: false, remindedBranchId: "a" },
      { kind: "session_seen", seenTurns: 1 },
    ]);
  });

  test("marks the branch that the chat opens on, so the unread mark goes when the person opens it", () => {
    const { changes, store, sent } = parts;
    store.save(chatRecord("a", { turns: [{}, {}], lastTurnAt: "2026-10-14T10:00:00.000Z" }));
    store.save(chatRecord("fork", { parentId: "a", turns: [{}], lastTurnAt: "2026-10-14T11:00:00.000Z" }));
    changes.setArchived("a", true, soon);
    now = new Date(soon);
    changes.wakeReminders();
    expect([store.get("a")?.seenTurns, store.get("fork")?.seenTurns]).toEqual([2, 0]);
    expect(sent[1]).toMatchObject({ sessionId: "a", remindedBranchId: "fork" });
  });

  test("a new time replaces the old one, and Archive or Unarchive ends the reminder", () => {
    const { changes } = parts;
    const later = new Date(partsNow.getTime() + 60 * 60_000).toISOString();
    changes.setArchived("a", true, soon);
    expect(changes.setArchived("a", true, later).remindAt).toBe(later);
    expect(changes.setArchived("a", true)).toMatchObject({ archived: true, remindAt: null });
    changes.setArchived("a", true, soon);
    expect(changes.setArchived("a", false)).toMatchObject({ archived: false, remindAt: null, remindedAt: null });
  });

  test("keeps the time in one form, and refuses a time that passed or is no time", () => {
    const { changes } = parts;
    expect(changes.setArchived("a", true, "2026-10-14T15:00:00+02:00").remindAt).toBe("2026-10-14T13:00:00.000Z");
    for (const time of [partsNow.toISOString(), "someday"])
      expect(() => changes.setArchived("new", true, time)).toThrow("Pick a time in the future.");
    expect(parts.store.get("new")?.archived).toBe(false);
  });

  test("a message from Eva shows the chat and keeps the reminder", () => {
    const { changes, store } = parts;
    changes.setArchived("a", true, soon);
    changes.showForMessage("a", false);
    expect(store.get("a")).toMatchObject({ archived: false, remindAt: soon });
    changes.showForMessage("a", false);
    now = new Date(soon);
    changes.wakeReminders();
    expect(store.get("a")).toMatchObject({ remindAt: null, remindedAt: soon });
  });

  test("a message from the person ends the reminder", async () => {
    const { changes, queue, store } = parts;
    changes.setArchived("a", true, soon);
    await queue.send("a", "The result", "eva");
    expect(store.get("a")).toMatchObject({ archived: false, remindAt: soon });
    changes.setArchived("a", true, soon);
    await queue.send("a", "Hello", "api");
    expect(store.get("a")).toMatchObject({ archived: false, remindAt: null });
  });

  test("a retry that the person asked for ends the reminder, as their message does", async () => {
    const { changes, queue, store } = parts;
    changes.setArchived("a", true, soon);
    await queue.send("a", "Try again", "eva", { fromPerson: true });
    expect(store.get("a")).toMatchObject({ archived: false, remindAt: null });
  });

  test("a chat that comes back marks its newest branch that is not archived alone (#1589)", () => {
    const { changes, store, sent } = parts;
    store.save(chatRecord("fork", { parentId: "a", turns: [{}], lastTurnAt: "2026-10-14T11:00:00.000Z" }));
    changes.setBranchArchived("fork", true);
    changes.setArchived("a", true, soon);
    now = new Date(soon);
    changes.wakeReminders();
    expect(sent[2]).toMatchObject({ sessionId: "a", remindedBranchId: "a" });
    expect(store.get("fork")).toMatchObject({ branchArchived: true, seenTurns: 1 });
  });

  /** Fails the next save after the change in memory, as a full disk does. */
  function failNextSave(): void {
    const { store } = parts;
    const save = store.save.bind(store);
    store.save = (session): void => {
      store.save = save;
      store.keep(session);
      throw new Error("The disk is full.");
    };
  }

  test("a chat that fails to save tries again, and does not hold back the others", () => {
    const { changes, store } = parts;
    changes.setArchived("a", true, soon);
    changes.setArchived("new", true, soon);
    now = new Date(soon);
    failNextSave();
    changes.wakeReminders();
    expect(store.list().map((chat) => chat.archived)).toEqual([true, false]);
    expect(parts.logged.join()).toContain("could not bring back a chat");
    changes.wakeReminders();
    expect(store.get("a")).toMatchObject({ archived: false, remindedAt: soon });
  });

  test("a reminder that fails to save is set again by a second try", () => {
    const { changes, store, sent } = parts;
    failNextSave();
    expect(() => changes.setArchived("a", true, soon)).toThrow("The disk is full.");
    expect(store.get("a")).toMatchObject({ archived: false, remindAt: null });
    changes.setArchived("a", true, soon);
    expect(sent).toHaveLength(1);
  });
});
