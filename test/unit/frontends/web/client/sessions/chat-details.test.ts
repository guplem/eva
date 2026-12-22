import { describe, expect, test } from "bun:test";
import {
  chatSubtitle,
  contextSections,
  partIcon,
  contextIsFull,
  contextShare,
  contextFigure,
  engineLabel,
  branchForkPoint,
  chatLinks,
  formatTokenCount,
  latestContext,
  modelNames,
  taskStatus,
  tasksOfTurn,
  tasksStillRun,
  endedProjectWork,
  titleCase,
  nameLockText,
} from "../../../../../../src/frontends/web/client/sessions/chat-details.ts";
import type { SessionRecord } from "../../../../../../src/core/sessions/session-store.ts";
import type { ContextPart } from "../../../../../../src/shared/chat-context.ts";

type Turn = SessionRecord["turns"][number];

function turn(at: string, contextTokens: number | null, extra: Partial<Turn> = {}): Turn {
  return {
    userText: "hi",
    fromEva: false,
    projectReports: [],
    personText: null,
    answerText: "ok",
    toolCount: 0,
    commandCount: 0,
    taskCount: 0,
    steps: [],
    omittedSteps: 0,
    notes: [],
    contextTokens,
    contextWindow: null,
    model: null,
    failure: null,
    lastMessageId: null,
    at,
    startSnapshot: null,
    endSnapshot: null,
    ...extra,
  };
}

function session(turns: Turn[], id = "s1"): Pick<SessionRecord, "id" | "turns"> {
  return { id, turns };
}

describe("formatTokenCount", () => {
  test("a small count stays exact, and a large one is rounded to thousands or millions", () => {
    expect(formatTokenCount(850)).toBe("850");
    expect(formatTokenCount(25_365)).toBe("25.4k");
    expect(formatTokenCount(3000)).toBe("3k");
    expect(formatTokenCount(200_000)).toBe("200k");
    expect(formatTokenCount(1_000_000)).toBe("1M");
    expect(formatTokenCount(1_250_000)).toBe("1.3M");
  });
});

describe("latestContext", () => {
  test("the newest answer of the chat or a fork gives the context and its window", () => {
    const root = session([turn("2026-10-18T10:00:00.000Z", 100, { contextWindow: 1000 })]);
    const fork = session([turn("2026-10-18T11:00:00.000Z", 200, { contextWindow: 2000 })], "s2");
    expect(latestContext([root, fork])).toEqual({ tokens: 200, window: 2000 });
  });

  test("a newest answer with no number gives null, not an older number", () => {
    const root = session([turn("2026-10-18T10:00:00.000Z", 100), turn("2026-10-18T11:00:00.000Z", null)]);
    expect(latestContext([root])).toBeNull();
  });

  test("a chat with no answer gives null", () => {
    expect(latestContext([session([])])).toBeNull();
  });
});

describe("modelNames (#545)", () => {
  test("names each model of the chat and its forks once, with the model that answered it", () => {
    const answered = turn("2026-10-18T10:00:00.000Z", null, { model: "claude-opus-5-5", modelAlias: "opus" });
    const root = { modelAlias: "opus" as const, turns: [answered] };
    // A fork with no answer yet runs on the same model, so it adds no second name.
    const fork = { modelAlias: "opus" as const, turns: [] };
    const switched = { modelAlias: "haiku" as const, turns: [answered] };
    expect(modelNames([root, fork])).toBe("Smart · Opus 5.5");
    expect(modelNames([root, switched])).toBe("Smart · Opus 5.5, Fast");
  });
});

describe("contextShare", () => {
  test("a known window gives a whole percent", () => {
    expect(contextShare({ tokens: 76_000, window: 200_000 })).toBe(38);
    expect(contextShare({ tokens: 15, window: 200_000 })).toBe(0);
  });

  test("an unknown window gives no share, so Eva guesses no limit", () => {
    expect(contextShare({ tokens: 76_000, window: null })).toBeNull();
  });

  test("a count above the window shows a full ring, not more", () => {
    expect(contextShare({ tokens: 300, window: 200 })).toBe(100);
  });
});

describe("contextFigure", () => {
  test("names the window when Eva knows it, and the count only when she does not", () => {
    expect(contextFigure({ tokens: 76_000, window: 200_000 })).toBe("76k of 200k");
    expect(contextFigure({ tokens: 25_365, window: null })).toBe("25.4k");
  });
});

describe("engineLabel and titleCase", () => {
  test("the panel names each engine as its maker does, and starts a model or a mode with a capital", () => {
    expect(engineLabel("claude-code")).toBe("Claude Code");
    expect(engineLabel("pi")).toBe("pi");
    expect(titleCase("sonnet")).toBe("Sonnet");
    expect(titleCase("assistant")).toBe("Assistant");
  });
});

describe("taskStatus", () => {
  test("each state has one word, one tone and one icon", () => {
    expect(taskStatus("running")).toEqual({ label: "Running", tone: "live", icon: "sync" });
    expect(taskStatus("done")).toEqual({ label: "OK", tone: "ok", icon: "check" });
    expect(taskStatus("failed")).toEqual({ label: "Failed", tone: "bad", icon: "alert" });
    expect(taskStatus("ended")).toEqual({ label: "Ended", tone: "idle", icon: "check" });
  });

  test("only a running task shows the sync icon, so a task that ended does not look busy", () => {
    const busy = ["running", "done", "failed", "ended", "paused"].filter((state) => taskStatus(state).icon === "sync");
    expect(busy).toEqual(["running"]);
  });

  test("a state that this page does not know shows as it is", () => {
    expect(taskStatus("paused")).toEqual({ label: "paused", tone: "idle", icon: "info" });
  });
});

describe("branchForkPoint", () => {
  const root = {
    ...session([turn("2026-10-18T10:00:00.000Z", null, { lastMessageId: "m1" })]),
    parentId: null,
    forkAtMessageId: null,
    createdAt: "2026-10-18T09:00:00.000Z",
    lastTurnAt: null,
  };
  const fork = {
    ...session([], "s2"),
    parentId: "s1",
    forkAtMessageId: "m1",
    createdAt: "2026-10-18T11:00:00.000Z",
    lastTurnAt: null,
  };

  test("a branch forks at the newest answer on its path, even one that it shares", () => {
    expect(branchForkPoint([root, fork], "s2")).toEqual({ sessionId: "s1", messageId: "m1" });
  });

  test("an answer that failed or has no message id is no fork point", () => {
    const failed = turn("2026-10-18T12:00:00.000Z", null, { lastMessageId: "m2", failure: "stopped" });
    const bare = turn("2026-10-18T13:00:00.000Z", null);
    const chat = { ...root, turns: [...root.turns, failed, bare] };
    expect(branchForkPoint([chat], "s1")).toEqual({ sessionId: "s1", messageId: "m1" });
    expect(branchForkPoint([{ ...root, turns: [bare] }], "s1")).toBeNull();
  });

  test("an unknown branch forks the first chat", () => {
    expect(branchForkPoint([root, fork], "gone")).toEqual({ sessionId: "s1", messageId: "m1" });
    expect(branchForkPoint([], null)).toBeNull();
  });
});

describe("tasksStillRun", () => {
  test("a stored answer whose tasks all ended shows them as ended, so its chip shows a check (#864)", () => {
    const ended: Turn["steps"] = [
      { kind: "task", text: "look around", isError: false, id: "k1" },
      { kind: "task", text: "npm test", isError: true, id: "k2" },
    ];
    expect(tasksStillRun(tasksOfTurn(ended, "s1"))).toBe(false);
    // An older answer keeps no steps, and its tasks ended with its turn.
    expect(tasksStillRun(tasksOfTurn([], "s1"))).toBe(false);
  });

  test("project work whose result has not come back still runs", () => {
    const steps: Turn["steps"] = [
      { kind: "task", text: "example-app: Fix it", isError: false, id: "p1", chatId: "p1" },
    ];
    expect(tasksStillRun(tasksOfTurn(steps, "s1"))).toBe(true);
    expect(tasksStillRun(tasksOfTurn(steps, "s1", new Map([["p1", false]])))).toBe(false);
  });
});

describe("tasksOfTurn", () => {
  test("a stored answer lists its own tasks: each one ended with its turn, and an error means it failed", () => {
    const steps: Turn["steps"] = [
      { kind: "message", text: "Looking.", isError: false, id: "m1" },
      { kind: "task", text: "look around", isError: false, id: "k1" },
      { kind: "task", text: "npm test", isError: true, id: "k2" },
    ];
    expect(tasksOfTurn(steps, "s1")).toEqual({
      k1: { description: "look around", state: "ended", sessionId: "s1" },
      k2: { description: "npm test", state: "failed", sessionId: "s1" },
    });
  });

  test("project work lists its Project chat: it started, and it may still run in that chat", () => {
    const steps: Turn["steps"] = [
      { kind: "task", text: "example-app: Fix it", isError: false, id: "p1", chatId: "p1" },
    ];
    expect(tasksOfTurn(steps, "s1")).toEqual({
      p1: { description: "example-app: Fix it", state: "started", sessionId: "s1", chatId: "p1" },
    });
    expect(taskStatus("started")).toEqual({ label: "Started", tone: "idle", icon: "chat" });
  });

  test("project work whose result came back to the chat shows as done, or failed", () => {
    const steps: Turn["steps"] = [
      { kind: "task", text: "example-app: Fix it", isError: false, id: "p1", chatId: "p1" },
      { kind: "task", text: "example-app: Fix more", isError: false, id: "p2", chatId: "p2" },
    ];
    const ended = new Map([
      ["p1", false],
      ["p2", true],
    ]);
    expect(tasksOfTurn(steps, "s1", ended)).toEqual({
      p1: { description: "example-app: Fix it", state: "done", sessionId: "s1", chatId: "p1" },
      p2: { description: "example-app: Fix more", state: "failed", sessionId: "s1", chatId: "p2" },
    });
  });
});

describe("chatSubtitle", () => {
  test("names the engine and the mode", () => {
    expect(chatSubtitle({ engine: "claude-code", mode: "assistant" }, false)).toBe("Claude Code · Assistant");
    expect(chatSubtitle({ engine: "pi", mode: "project" }, false)).toBe("pi · Project");
  });

  test("starts with Working while a turn runs", () => {
    expect(chatSubtitle({ engine: "claude-code", mode: "assistant" }, true)).toBe("Working · Claude Code · Assistant");
  });
});

describe("chatLinks (#522)", () => {
  const chat = (id: string, continuedFrom: string | null = null): Pick<SessionRecord, "id" | "continuedFrom"> => ({
    id,
    continuedFrom,
  });

  test("a chat links to the chat that it continues, and to each chat that continues one of its branches", () => {
    const old = chat("old");
    const fork = chat("fork");
    const next = chat("next", "fork");
    const later = chat("later", "old");
    const sessions = [old, fork, next, later, chat("other")];
    expect(chatLinks([old, fork], sessions)).toEqual({ from: null, next: [next, later] });
    expect(chatLinks([next], sessions)).toEqual({ from: fork, next: [] });
  });

  test("a chat whose old chat is gone links to nothing", () => {
    expect(chatLinks([chat("next", "deleted")], [])).toEqual({ from: null, next: [] });
  });
});

describe("endedProjectWork", () => {
  test("maps each Project chat that sent a result to whether its work failed", () => {
    const report: Turn["projectReports"][number] = {
      projectId: "2025-03-02-1015-example-app",
      projectTitle: "Example app",
      projectSessionId: "p1",
      request: "Fix the login bug.",
      clone: "clone-0",
      repositories: [],
      failed: false,
      result: "Fixed it.",
      resultCut: false,
    };
    const turns = [
      { projectReports: [] },
      { projectReports: [report] },
      { projectReports: [{ ...report, projectSessionId: "p2", failed: true }] },
    ];
    expect(endedProjectWork(turns)).toEqual(
      new Map([
        ["p1", false],
        ["p2", true],
      ]),
    );
  });
});

describe("contextSections (issue 700)", () => {
  const part = (group: ContextPart["group"], title: string): ContextPart => ({
    group,
    title,
    source: null,
    text: null,
    note: null,
  });

  test("names each group that has parts, in the order of the groups", () => {
    const sections = contextSections([part("skills", "write-note"), part("prompt", "Eva's prompt")]);
    expect(sections.map((section) => [section.label, section.parts.map((found) => found.title)])).toEqual([
      ["System prompt", ["Eva's prompt"]],
      ["Skills", ["write-note"]],
    ]);
    expect(contextSections([])).toEqual([]);
  });
});

describe("partIcon (issue 700)", () => {
  const part = (overrides: Partial<ContextPart>): ContextPart => ({
    group: "prompt",
    title: "t",
    source: null,
    text: null,
    note: null,
    ...overrides,
  });

  test("shows a lock only for a text that the engine keeps inside", () => {
    expect(partIcon(part({}))).toBe("lock");
    expect(partIcon(part({ source: "/vault/.eva/assistant.md" }))).toBe("file");
    expect(partIcon(part({ text: "Base rules." }))).toBe("file");
    expect(partIcon(part({ group: "skills", text: "A skill." }))).toBe("command");
  });
});

describe("contextIsFull", () => {
  test("a share at the limit or over it is full, and a lower one is not", () => {
    expect(contextIsFull({ tokens: 150_000, window: 200_000 })).toBe(true);
    expect(contextIsFull({ tokens: 198_000, window: 200_000 })).toBe(true);
    expect(contextIsFull({ tokens: 148_000, window: 200_000 })).toBe(false);
    // 74.5% rounds to 75, as the ring of the chat details shows it.
    expect(contextIsFull({ tokens: 149_000, window: 200_000 })).toBe(true);
  });

  test("no context and an unknown window are never full, because Eva would have to guess", () => {
    expect(contextIsFull(null)).toBe(false);
    expect(contextIsFull({ tokens: 900_000, window: null })).toBe(false);
  });
});

describe("the name lock in Chat info (#1288)", () => {
  const record = { parentId: null, titleByHand: false, forkNameByHand: false };
  test("a locked chat says that Eva keeps its name, and not why: a schedule or a continued chat locks it too", () => {
    expect(nameLockText({ ...record, titleByHand: true }, null)).toBe(
      "Eva keeps the name of this chat. Rename automatically lets her name it again.",
    );
  });

  test("a fork named by hand says so too", () => {
    expect(nameLockText(record, { ...record, parentId: "one", forkNameByHand: true })).toBe(
      "You named this fork by hand, so Eva keeps the name. Rename automatically lets her name it again.",
    );
  });

  test("a chat that Eva names shows no line", () => {
    expect(nameLockText(record, { ...record, parentId: "one" })).toBeNull();
  });

  test("a fork that Eva names shows no line, even when the chat keeps its name", () => {
    expect(nameLockText({ ...record, titleByHand: true }, { ...record, parentId: "one" })).toBeNull();
  });
});
