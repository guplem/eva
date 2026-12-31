/** The archive of one branch of a chat, while its other branches stay in the list (#1589). */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chatRecord, partsNow, sessionParts, type SessionParts } from "../../../support/session-parts.ts";

let now: Date;
let parts: SessionParts;
const at = (minutes: number): string => new Date(partsNow.getTime() + minutes * 60_000).toISOString();

beforeEach(() => {
  now = partsNow;
  parts = sessionParts({ now: () => now });
  parts.store.save(chatRecord("main", { turns: [{}], lastTurnAt: at(-30) }));
  parts.store.save(
    chatRecord("one", { parentId: "main", forkAtMessageId: "main-m0", turns: [{}], lastTurnAt: at(-20) }),
  );
  parts.store.save(chatRecord("two", { parentId: "one", forkAtMessageId: "one-m0", turns: [{}], lastTurnAt: at(-10) }));
});
afterEach(() => parts.dispose());

/** The ids that the archive holds: "chat" for the whole chat, and each branch that is archived alone. */
function archived(): string[] {
  const branches = parts.store.list();
  return [
    ...(branches.some((branch) => branch.archived) ? ["chat"] : []),
    ...branches.filter((branch) => branch.branchArchived).map((branch) => branch.id),
  ];
}

describe("the archive of one branch", () => {
  test("keeps the other branches in the list, also a fork of the archived one", () => {
    const { changes, sent } = parts;
    expect(changes.setBranchArchived("one", true).branchArchived).toBe(true);
    changes.setBranchArchived("one", true);
    expect(archived()).toEqual(["one"]);
    expect(sent).toMatchObject([{ kind: "session_archived", sessionId: "one", archived: true }]);
    expect(changes.setBranchArchived("one", false).branchArchived).toBe(false);
    changes.setBranchArchived("one", false);
    expect(archived()).toEqual([]);
    expect(sent).toHaveLength(2);
  });

  test("takes the main line, and the chat then opens on its newest fork", () => {
    const { changes } = parts;
    expect(changes.openBranchOf("main").id).toBe("main");
    changes.setBranchArchived("main", true);
    expect(archived()).toEqual(["main"]);
    expect(changes.openBranchOf("main").id).toBe("two");
  });

  test("of the last branch archives the whole chat, and its return leaves the others in the archive", () => {
    const { changes, store } = parts;
    changes.setBranchArchived("main", true);
    changes.setBranchArchived("one", true);
    expect(changes.setBranchArchived("two", true, at(60)).branchArchived).toBe(false);
    expect(archived()).toEqual(["chat", "main", "one"]);
    expect(store.get("main")?.remindAt).toBe(at(60));
    changes.setArchived("main", false);
    expect(archived()).toEqual(["main", "one"]);
  });

  test("ends for one branch of an archived chat, and only that branch comes back", () => {
    const { changes, store } = parts;
    changes.setBranchArchived("one", true);
    changes.setArchived("main", true, at(60));
    changes.setBranchArchived("one", false);
    expect(archived()).toEqual(["main", "two"]);
    // The reminder of the chat stays, once.
    expect(store.list().map((branch) => branch.branchRemindAt)).toEqual([null, null, at(60)]);
    expect(store.get("main")?.remindAt).toBeNull();
  });

  test("ends with a message in the branch, and not with one in another branch", () => {
    const { changes, store } = parts;
    changes.setBranchArchived("one", true, at(60));
    changes.showForMessage("two", true);
    expect(archived()).toEqual(["one"]);
    // A result that Eva sends keeps the reminder, and a message from the person ends it.
    changes.showForMessage("one", false);
    expect(archived()).toEqual([]);
    expect(store.get("one")?.branchRemindAt).toBe(at(60));
    changes.showForMessage("one", true);
    expect(store.get("one")?.branchRemindAt).toBeNull();
  });
});

describe("a reminder of one branch", () => {
  test("brings back that branch, unread, and moves its chat up", () => {
    const { changes, store, sent } = parts;
    expect(() => changes.setBranchArchived("one", true, at(-1))).toThrow("Pick a time in the future.");
    changes.setBranchArchived("one", true, at(30));
    changes.setBranchArchived("one", true, at(60));
    changes.setBranchArchived("two", true);
    now = new Date(at(60));
    changes.wakeReminders();
    changes.wakeReminders();
    expect(archived()).toEqual(["two"]);
    expect(store.get("one")).toMatchObject({ branchRemindAt: null, seenTurns: 0 });
    expect(store.get("main")).toMatchObject({ remindedAt: at(60), seenTurns: 1 });
    expect(sent.filter((event) => event.kind === "session_archived" && event.onlyBranch === true)).toMatchObject([
      { sessionId: "main", remindedBranchId: "one" },
    ]);
  });

  test("of the main line brings back the main line, not the newest fork", () => {
    const { changes, sent } = parts;
    changes.setBranchArchived("main", true, at(60));
    now = new Date(at(60));
    changes.wakeReminders();
    expect(archived()).toEqual([]);
    expect(sent.at(-2)).toMatchObject({ sessionId: "main", remindedBranchId: "main" });
  });

  test("ends when the person archives the branch again as the last one, with no reminder", () => {
    const { changes, store } = parts;
    changes.setBranchArchived("one", true, at(60));
    changes.showForMessage("one", false);
    changes.setBranchArchived("main", true);
    changes.setBranchArchived("two", true);
    changes.setBranchArchived("one", true);
    expect(store.get("one")?.branchRemindAt).toBeNull();
    // The archive of the whole chat is a new choice too.
    changes.setBranchArchived("one", false);
    changes.setBranchArchived("two", false);
    changes.setBranchArchived("one", true, at(60));
    changes.showForMessage("one", false);
    changes.setArchived("main", true);
    expect(store.get("one")?.branchRemindAt).toBeNull();
    now = new Date(at(60));
    changes.wakeReminders();
    expect(archived()).toContain("chat");
  });

  test("of a branch and of its chat at one time come once each, also when the branch is stored first", () => {
    parts.dispose();
    parts = sessionParts({ now: () => now });
    const { changes, store, sent } = parts;
    store.save(chatRecord("one", { parentId: "main", turns: [{}] }));
    store.save(chatRecord("main", { turns: [{}] }));
    changes.setBranchArchived("one", true, at(60));
    changes.setArchived("main", true, at(60));
    now = new Date(at(60));
    changes.wakeReminders();
    changes.wakeReminders();
    expect(archived()).toEqual([]);
    const reminded = sent.flatMap((event) =>
      event.kind === "session_archived" && event.remindedBranchId !== undefined ? [event.remindedBranchId] : [],
    );
    expect(reminded).toEqual(["one", "main"]);
  });

  test("comes again after a full disk stopped it", () => {
    const { changes, store } = parts;
    changes.setBranchArchived("one", true, at(60));
    now = new Date(at(60));
    const save = store.save.bind(store);
    store.save = (session): void => {
      store.save = save;
      store.keep(session);
      throw new Error("The disk is full.");
    };
    changes.wakeReminders();
    expect(archived()).toEqual(["one"]);
    changes.wakeReminders();
    expect(archived()).toEqual([]);
  });
});
