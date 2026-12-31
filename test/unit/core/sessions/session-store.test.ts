import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionStore, type SessionRecord } from "../../../../src/core/sessions/session-store.ts";

let folder: string;
let path: string;
let logged: string[];
const clock = new Date("2026-10-14T10:30:00.000Z");

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-session-store-"));
  path = join(folder, "sessions.json");
  logged = [];
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function session(id: string): SessionRecord {
  return {
    id,
    engineSessionId: `engine-${id}`,
    engine: "claude-code",
    mode: "assistant",
    modelAlias: "opus",
    effort: "medium",
    startFolder: "/vault",
    projectId: null,
    clone: null,
    parentId: null,
    forkAtMessageId: null,
    forkFromEngineSessionId: null,
    title: `Chat ${id}`,
    createdAt: "2026-10-14T10:00:00.000Z",
    lastTurnAt: null,
    source: "cli",
    telegramTopicId: null,
    historyLost: false,
    turns: [],
    seenTurns: 0,
    archived: false,
    remindAt: null,
    branchArchived: false,
    branchRemindAt: null,
    remindedAt: null,
    closed: false,
    continuedFrom: null,
    firstMessageDraft: null,
    pendingRestore: null,
    forkedFrom: null,
    reportsTo: null,
    forkName: null,
    pinnedPage: null,
    titleByHand: false,
    forkNameByHand: false,
    autoNames: [],
  };
}

function openStore(): SessionStore {
  return new SessionStore(path, {
    now: () => clock,
    logger: { log: (level, message) => logged.push(`${level} ${message}`) },
  });
}

function corruptCopies(): string[] {
  return readdirSync(folder).filter((name) => name.startsWith("sessions.json.corrupt-"));
}

describe("SessionStore", () => {
  test("keeps the sessions that it saved", () => {
    openStore().save(session("one"));
    expect(
      openStore()
        .list()
        .map((record) => record.id),
    ).toEqual(["one"]);
    expect(corruptCopies()).toEqual([]);
  });

  test("a new session that it cannot write does not stay in the list, and an old one keeps its change", () => {
    const store = openStore();
    store.save(session("one"));
    // A folder in the place of the file refuses each write on every system.
    rmSync(path);
    mkdirSync(path);
    expect(() => store.save(session("two"))).toThrow();
    expect(() => store.save({ ...session("one"), title: "New title" })).toThrow();
    expect(store.list().map((record) => record.title)).toEqual(["New title"]);
  });

  test("forgets a deleted session, also after a reload", () => {
    const store = openStore();
    store.save(session("one"));
    store.save(session("two"));
    store.delete("one");
    expect(store.get("one")).toBeUndefined();
    expect(
      openStore()
        .list()
        .map((record) => record.id),
    ).toEqual(["two"]);
  });

  test("an old turn with no activity counts loads them as 0, with no copy (lesson 69)", () => {
    const oldTurn = { userText: "hi", toolCount: 2, lastMessageId: null, at: "2026-10-14T10:00:00.000Z" };
    writeFileSync(path, JSON.stringify({ version: 1, sessions: [{ ...session("one"), turns: [oldTurn] }] }));
    expect(openStore().get("one")?.turns[0]).toMatchObject({
      toolCount: 2,
      commandCount: 0,
      taskCount: 0,
      steps: [],
      omittedSteps: 0,
      contextTokens: null,
      contextWindow: null,
      model: null,
    });
    expect(corruptCopies()).toEqual([]);
  });

  test("a session from before the seen count has every turn seen, with no copy (issue 381)", () => {
    const turn = { userText: "hi", lastMessageId: null, at: "2026-10-14T10:00:00.000Z" };
    const { seenTurns: _left, ...old } = { ...session("one"), turns: [turn, turn] };
    writeFileSync(path, JSON.stringify({ version: 1, sessions: [old] }));
    expect(openStore().get("one")?.seenTurns).toBe(2);
    expect(corruptCopies()).toEqual([]);
  });

  test("a session from before the effort, or with a bad one, uses Medium (#419, #550)", () => {
    const { effort: _left, ...old } = session("one");
    writeFileSync(path, JSON.stringify({ version: 1, sessions: [old, { ...session("two"), effort: "huge" }] }));
    expect(openStore().get("one")?.effort).toBe("medium");
    expect(openStore().get("two")?.effort).toBe("medium");
    expect(corruptCopies()).toEqual([]);
  });

  test("a session on the old Default model or effort reads as Smart and Medium (#550)", () => {
    const old = { ...session("one"), modelAlias: "default", effort: "default" };
    writeFileSync(path, JSON.stringify({ version: 1, sessions: [old] }));
    expect(openStore().get("one")).toMatchObject({ modelAlias: "opus", effort: "medium" });
    expect(corruptCopies()).toEqual([]);
  });

  test("a session from before the archive flag, or with a bad one, is not archived (issue 388)", () => {
    const { archived: _left, ...old } = session("one");
    writeFileSync(path, JSON.stringify({ version: 1, sessions: [old, { ...session("two"), archived: "yes" }] }));
    expect(openStore().get("one")?.archived).toBe(false);
    expect(openStore().get("two")?.archived).toBe(false);
    expect(corruptCopies()).toEqual([]);
  });

  test("a session from before the summary link, or with a bad one, continues no chat and has no draft (#522)", () => {
    const { continuedFrom: _from, firstMessageDraft: _draft, ...old } = session("one");
    writeFileSync(
      path,
      JSON.stringify({ version: 1, sessions: [old, { ...session("two"), continuedFrom: 7, firstMessageDraft: [] }] }),
    );
    for (const id of ["one", "two"]) {
      expect(openStore().get(id)?.continuedFrom).toBeNull();
      expect(openStore().get(id)?.firstMessageDraft).toBeNull();
    }
    expect(corruptCopies()).toEqual([]);
  });

  test("a session from before the report link, or with a bad one, is the person's own (#614)", () => {
    const { reportsTo: _left, ...old } = session("one");
    writeFileSync(path, JSON.stringify({ version: 1, sessions: [old, { ...session("two"), reportsTo: 7 }] }));
    expect(openStore().get("one")?.reportsTo).toBeNull();
    expect(openStore().get("two")?.reportsTo).toBeNull();
    expect(corruptCopies()).toEqual([]);
  });

  test("a session from before fork names, or with a bad one, has no fork name (issue 637)", () => {
    const { forkName: _left, ...old } = session("one");
    writeFileSync(path, JSON.stringify({ version: 1, sessions: [old, { ...session("two"), forkName: 7 }] }));
    expect(openStore().get("one")?.forkName).toBeNull();
    expect(openStore().get("two")?.forkName).toBeNull();
    expect(corruptCopies()).toEqual([]);
  });

  test("a session from before pinned pages, or with a bad pin, has no pinned page (#1130)", () => {
    const { pinnedPage: _left, ...old } = session("one");
    writeFileSync(path, JSON.stringify({ version: 1, sessions: [old, { ...session("two"), pinnedPage: 7 }] }));
    expect(openStore().get("one")?.pinnedPage).toBeNull();
    expect(openStore().get("two")?.pinnedPage).toBeNull();
    writeFileSync(
      path,
      JSON.stringify({ version: 1, sessions: [{ ...session("three"), pinnedPage: ".eva/pages/chart.html" }] }),
    );
    expect(openStore().get("three")?.pinnedPage).toBe(".eva/pages/chart.html");
    expect(corruptCopies()).toEqual([]);
  });

  test("a bad seen count keeps its session and counts every turn as seen", () => {
    const turn = { userText: "hi", lastMessageId: null, at: "2026-10-14T10:00:00.000Z" };
    writeFileSync(
      path,
      JSON.stringify({ version: 1, sessions: [{ ...session("one"), turns: [turn], seenTurns: -3 }] }),
    );
    expect(openStore().get("one")?.seenTurns).toBe(1);
    expect(corruptCopies()).toEqual([]);
  });

  test("a turn with a bad step list keeps its session and loses only its steps", () => {
    const turn = {
      userText: "hi",
      lastMessageId: null,
      at: "2026-10-14T10:00:00.000Z",
      steps: [{ kind: "renamed-kind", text: "x" }],
      omittedSteps: -1,
      contextTokens: "many",
      contextWindow: 0,
      model: 42,
      modelAlias: "gpt",
    };
    writeFileSync(path, JSON.stringify({ version: 1, sessions: [{ ...session("one"), turns: [turn] }] }));
    const kept = openStore().get("one")?.turns[0];
    expect(kept).toMatchObject({
      steps: [],
      omittedSteps: 0,
      contextTokens: null,
      contextWindow: null,
      model: null,
    });
    expect(kept?.modelAlias).toBeUndefined();
  });

  test("a task step keeps the chat that it runs in, and a step without one stays as it was", () => {
    const steps = [
      { kind: "task", text: "example-app: Fix it", isError: false, id: "p1", chatId: "p1" },
      { kind: "task", text: "look", isError: false, id: "k1" },
    ] as const;
    const turn = { userText: "hi", lastMessageId: null, at: "2026-10-14T10:00:00.000Z", steps };
    writeFileSync(path, JSON.stringify({ version: 1, sessions: [{ ...session("one"), turns: [turn] }] }));
    expect(openStore().get("one")?.turns[0]?.steps).toEqual([...steps]);
  });

  test("a bad chat id costs only that field, not the other steps of the turn", () => {
    const steps = [
      { kind: "task", text: "example-app: Fix it", isError: false, id: "p1", chatId: 7 },
      { kind: "tool", text: "Read a.md", isError: false, id: "t1" },
    ];
    const turn = { userText: "hi", lastMessageId: null, at: "2026-10-14T10:00:00.000Z", steps };
    writeFileSync(path, JSON.stringify({ version: 1, sessions: [{ ...session("one"), turns: [turn] }] }));
    expect(
      openStore()
        .get("one")
        ?.turns[0]?.steps.map((step) => [step.id, step.chatId]),
    ).toEqual([
      ["p1", undefined],
      ["t1", undefined],
    ]);
  });

  test("a turn from before the new fields reads as the person's turn, with no result", () => {
    const turn = { userText: "hi", lastMessageId: null, at: "2026-10-14T10:00:00.000Z" };
    writeFileSync(path, JSON.stringify({ version: 1, sessions: [{ ...session("one"), turns: [turn] }] }));
    expect(openStore().get("one")?.turns[0]).toMatchObject({ fromEva: false, projectReports: [], personText: null });
  });

  test("a result of a specialist keeps its empty clone after a reload (#703)", () => {
    const report = {
      projectId: "2025-03-02-1015-coach",
      projectTitle: "Coach",
      projectSessionId: "p1",
      request: "Plan the week.",
      clone: null,
      repositories: [],
      failed: false,
      result: "Done.",
      resultCut: false,
    };
    const turn = { userText: "hi", lastMessageId: null, at: "2026-10-14T10:00:00.000Z", projectReports: [report] };
    writeFileSync(path, JSON.stringify({ version: 1, sessions: [{ ...session("one"), turns: [turn] }] }));
    expect(openStore().get("one")?.turns[0]?.projectReports).toEqual([report]);
  });

  test("a moved turn keeps where it ran after a reload, and a bad place costs only that field (issue 647)", () => {
    const turn = { userText: "hi", lastMessageId: null, at: "2026-10-14T10:00:00.000Z" };
    const ranIn = { sessionId: "gone", turnIndex: 2, engineSessionId: "engine-gone" };
    const sessions = [
      { ...session("one"), turns: [{ ...turn, ranIn }, turn] },
      { ...session("two"), turns: [{ ...turn, ranIn: { sessionId: 3 } }] },
    ];
    writeFileSync(path, JSON.stringify({ version: 1, sessions }));
    expect(
      openStore()
        .get("one")
        ?.turns.map((stored) => stored.ranIn),
    ).toEqual([ranIn, undefined]);
    expect(openStore().get("two")?.turns[0]?.ranIn).toBeUndefined();
    expect(corruptCopies()).toEqual([]);
  });

  test("a turn from before the notes, or with bad notes, has none and keeps its session (issue 157)", () => {
    const turn = { userText: "hi", lastMessageId: null, at: "2026-10-14T10:00:00.000Z" };
    const sessions = [
      { ...session("one"), turns: [turn] },
      { ...session("two"), turns: [{ ...turn, notes: "lost" }] },
    ];
    writeFileSync(path, JSON.stringify({ version: 1, sessions }));
    expect(openStore().get("one")?.turns[0]?.notes).toEqual([]);
    expect(openStore().get("two")?.turns[0]?.notes).toEqual([]);
    expect(corruptCopies()).toEqual([]);
  });

  test("starts empty with no file, and makes no copy (lesson 54)", () => {
    expect(openStore().list()).toEqual([]);
    expect(corruptCopies()).toEqual([]);
    expect(logged).toEqual([]);
  });

  test("keeps the good sessions when one entry is bad, and copies the file first (lesson 69)", () => {
    const original = JSON.stringify({ version: 1, sessions: [session("one"), { id: "broken" }, session("two")] });
    writeFileSync(path, original);
    const store = openStore();
    expect(store.list().map((record) => record.id)).toEqual(["one", "two"]);
    expect(corruptCopies()).toEqual(["sessions.json.corrupt-2026-10-14T10-30-00-000Z"]);
    expect(readFileSync(join(folder, corruptCopies()[0] ?? ""), "utf-8")).toBe(original);
    expect(logged.join("\n")).toContain("warn");

    store.save(session("three"));
    expect(
      openStore()
        .list()
        .map((record) => record.id),
    ).toEqual(["one", "two", "three"]);
  });

  test("copies a file that is not JSON before the next save replaces it", () => {
    writeFileSync(path, "{ not json");
    const store = openStore();
    expect(store.list()).toEqual([]);
    store.save(session("one"));
    expect(readFileSync(join(folder, corruptCopies()[0] ?? ""), "utf-8")).toBe("{ not json");
  });

  test("starts with the good sessions even when the copy fails", () => {
    writeFileSync(path, JSON.stringify({ version: 1, sessions: [session("one"), 42] }));
    mkdirSync(join(folder, "sessions.json.corrupt-2026-10-14T10-30-00-000Z"));
    expect(
      openStore()
        .list()
        .map((record) => record.id),
    ).toEqual(["one"]);
    expect(logged.join("\n")).toContain("warn");
  });

  test("copies a file with an unknown shape", () => {
    writeFileSync(path, JSON.stringify({ version: 2, chats: [] }));
    expect(openStore().list()).toEqual([]);
    expect(corruptCopies()).toHaveLength(1);
  });

  describe("the name locks of a record from before #1288", () => {
    // A stored turn of an old record holds only these fields that the rule reads.
    const turn = {
      userText: "Plan  the trip\nto Rome",
      lastMessageId: null,
      at: "2026-10-14T10:00:00.000Z",
    } as unknown as SessionRecord["turns"][number];
    const old = (change: Partial<SessionRecord>): unknown => {
      const {
        titleByHand: _title,
        forkNameByHand: _fork,
        autoNames: _names,
        ...record
      } = { ...session("one"), ...change };
      return record;
    };
    const lockOf = (change: Partial<SessionRecord>): SessionRecord | undefined => {
      writeFileSync(path, JSON.stringify({ version: 1, sessions: [old(change)] }));
      return openStore().get("one");
    };

    test("a chat whose title is still the first line of its first message is not locked", () => {
      expect(lockOf({ title: "Plan the trip", turns: [turn] })?.titleByHand).toBe(false);
    });

    test("a long first line that the old cut kept with its spaces is not locked", () => {
      const line = `Plan  the trip ${"to Rome ".repeat(10)}`;
      const long = { ...turn, userText: line };
      const oldTitle = `${Array.from(line.trim()).slice(0, 59).join("")}…`;
      expect(lockOf({ title: oldTitle, turns: [long] })?.titleByHand).toBe(false);
    });

    test("a chat with no turn, or with the default title, is not locked", () => {
      expect(lockOf({ title: "New chat", turns: [turn] })?.titleByHand).toBe(false);
      expect(lockOf({ title: "Anything", turns: [] })?.titleByHand).toBe(false);
    });

    test("a chat with any other title is locked", () => {
      expect(lockOf({ title: "Rome trip", turns: [turn] })?.titleByHand).toBe(true);
    });

    test("a schedule run and a continued chat are locked", () => {
      expect(lockOf({ title: "Anything", source: "schedule" })?.titleByHand).toBe(true);
      expect(lockOf({ title: "Anything", continuedFrom: "zero" })?.titleByHand).toBe(true);
    });

    test("a fork's title is a copy, so it is not locked", () => {
      expect(lockOf({ title: "Rome trip", parentId: "zero", turns: [turn] })?.titleByHand).toBe(false);
    });

    test("a fork name locks the fork name, and a record has no earlier names", () => {
      const record = lockOf({ forkName: "Plan B" });
      expect(record?.forkNameByHand).toBe(true);
      expect(record?.autoNames).toEqual([]);
      expect(lockOf({ forkName: null })?.forkNameByHand).toBe(false);
    });

    test("a stored lock wins over the rule", () => {
      writeFileSync(
        path,
        JSON.stringify({ version: 1, sessions: [{ ...session("one"), title: "Rome trip", titleByHand: false }] }),
      );
      expect(openStore().get("one")?.titleByHand).toBe(false);
    });
  });
});
