import { describe, expect, test } from "bun:test";
import {
  chatActivity,
  chatGroup,
  chatPreview,
  chatState,
  archivedRows,
  branchArchiveTarget,
  chatForks,
  listedBranch,
  chatTime,
  groupChats,
  isUnread,
  matchesSearch,
  openChatState,
  rootChats,
  rootIdOf,
  shareChoices,
  shownChat,
  chatTree,
  unreadChats,
  workingSessions,
  type WorkFacts,
} from "../../../../../../src/frontends/web/client/sessions/chat-list.ts";
import type { SessionRecord } from "../../../../../../src/core/sessions/session-store.ts";

type Turn = SessionRecord["turns"][number];

// Local times, so the tests pass in each time zone.
const now = new Date(2026, 9, 19, 18, 30);

function turn(fields: Partial<Turn>): Turn {
  return {
    userText: "What is on today?",
    fromEva: false,
    projectReports: [],
    personText: null,
    answerText: "",
    toolCount: 0,
    commandCount: 0,
    taskCount: 0,
    steps: [],
    omittedSteps: 0,
    notes: [],
    contextTokens: null,
    contextWindow: null,
    model: null,
    failure: null,
    lastMessageId: null,
    at: now.toISOString(),
    startSnapshot: null,
    endSnapshot: null,
    ...fields,
  };
}

/** A chat of the list: it keeps only its last turn, for the preview (#1046). */
function listed(turns: Turn[]): { lastTurn: Turn | null } {
  return { lastTurn: turns.at(-1) ?? null };
}

describe("chatGroup", () => {
  test("splits the chats into today, the 6 days before, and older", () => {
    expect(chatGroup(new Date(2026, 9, 19, 0, 5), now)).toBe("Today");
    expect(chatGroup(new Date(2026, 9, 18, 23, 59), now)).toBe("This week");
    expect(chatGroup(new Date(2026, 9, 13, 9, 0), now)).toBe("This week");
    expect(chatGroup(new Date(2026, 9, 12, 9, 0), now)).toBe("Older");
  });

  test("a time a little in the future counts as today", () => {
    expect(chatGroup(new Date(2026, 9, 20, 0, 1), now)).toBe("Today");
  });
});

describe("chatTime", () => {
  test("shows the hour today, the weekday this week, and the date before", () => {
    expect(chatTime(new Date(2026, 9, 19, 9, 4), now)).toBe("09:04");
    expect(chatTime(new Date(2026, 9, 19, 21, 4), now, "12h")).toBe("9:04 PM");
    expect(chatTime(new Date(2026, 9, 18, 9, 4), now)).toBe("Sun");
    expect(chatTime(new Date(2026, 9, 2, 9, 4), now)).toBe("2 Oct");
    expect(chatTime(new Date(2025, 11, 31, 9, 4), now)).toBe("31 Dec 2025");
  });
});

describe("chatPreview", () => {
  test("shows one line of the last answer, with no Markdown marks", () => {
    const chat = listed([turn({ answerText: "old" }), turn({ answerText: "## Plan\n\n**Four** things\nthis week" })]);
    expect(chatPreview(chat)).toBe("Plan Four things this week");
  });

  test("leaves out the file markers of the answer (#581)", () => {
    const chat = listed([turn({ answerText: "Here it is.\n[[attach: .eva/scratch/example-app.zip]]" })]);
    expect(chatPreview(chat)).toBe("Here it is.");
  });

  test("shows why the turn failed, or the person's message while no answer exists", () => {
    expect(chatPreview(listed([turn({ failure: "The engine stopped." })]))).toBe("The engine stopped.");
    expect(chatPreview(listed([turn({ answerText: "  " })]))).toBe("What is on today?");
  });

  test("names a project work result with no answer by its headline, not its raw message", () => {
    const report = {
      projectId: "example-app",
      projectTitle: "Example app",
      projectSessionId: "p1",
      request: "Fix it.",
      clone: "clone-0",
      repositories: [],
      failed: false,
      result: "Fixed it.",
      resultCut: false,
    };
    const result = turn({ userText: "[Project work finished: example-app]", fromEva: true, projectReports: [report] });
    expect(chatPreview(listed([result]))).toBe("Eva finished the work in Example app");
  });

  test("says that a new chat has no message, and cuts a long text", () => {
    expect(chatPreview(listed([]))).toBe("No messages yet");
    const preview = chatPreview(listed([turn({ answerText: "word ".repeat(100) })]));
    expect(preview).toHaveLength(140);
    expect(preview.endsWith("…")).toBe(true);
  });
});

describe("chatState", () => {
  const running = (id: string): boolean => id === "fork";
  const seen = (id: string): { id: string; turnCount: number; seenTurns: number } => ({
    id,
    turnCount: 1,
    seenTurns: 1,
  });
  const unseen = (id: string): { id: string; turnCount: number; seenTurns: number } => ({
    ...seen(id),
    seenTurns: 0,
  });

  test("a waiting approval in the chat or a fork needs the person, also while the turn runs", () => {
    expect(chatState([unseen("root"), seen("fork")], running, ["fork"])).toBe("needs-you");
  });

  test("a running turn in the chat or a fork shows that Eva works", () => {
    expect(chatState([seen("root"), seen("fork")], running, ["other"])).toBe("working");
  });

  test("a chat that works and has an unseen answer, in the chat or a fork, shows both (#1583)", () => {
    expect(chatState([unseen("root"), seen("fork")], running, ["other"])).toBe("working-unread");
    expect(chatState([seen("root"), unseen("fork")], running, ["other"])).toBe("working-unread");
  });

  test("an answer that the person did not see in the chat or a fork makes the chat unread (issue 381)", () => {
    expect(chatState([seen("root"), unseen("side")], running, ["other"])).toBe("unread");
  });

  test("a quiet chat has no state", () => {
    expect(chatState([seen("root")], running, ["other"])).toBeNull();
  });

  test("a Project chat that Eva made for another chat is never unread, but the person's fork of it is (#614)", () => {
    const evas = { ...unseen("root"), reportsTo: "asking" };
    expect(chatState([evas], running, [])).toBeNull();
    expect(chatState([evas, unseen("side")], running, [])).toBe("unread");
  });
});

describe("workingSessions", () => {
  const session = (id: string, reportsTo: string | null, turnCount: number): WorkFacts => ({
    id,
    reportsTo,
    turnCount,
  });
  const runs =
    (...ids: string[]) =>
    (id: string): boolean =>
      ids.includes(id);

  test("holds each chat whose turn runs", () => {
    const sessions = [session("a", null, 1), session("b", null, 0)];
    expect([...workingSessions(sessions, runs("b"))]).toEqual(["b"]);
  });

  test("a chat works too while the Project chat that it gave work to runs, after its own turn ended (#1583)", () => {
    const sessions = [session("asking", null, 1), session("work", "asking", 0)];
    expect(workingSessions(sessions, runs("work")).has("asking")).toBe(true);
    expect(workingSessions(sessions, runs()).has("asking")).toBe(false);
  });

  test("a later turn of that Project chat is the person's own, so the asking chat rests", () => {
    const sessions = [session("asking", null, 1), session("work", "asking", 1)];
    expect([...workingSessions(sessions, runs("work"))]).toEqual(["work"]);
  });
});

describe("openChatState", () => {
  test("the chat on screen is never unread, but it still works or needs the person (#1583)", () => {
    expect(openChatState("unread")).toBeNull();
    expect(openChatState("working-unread")).toBe("working");
    expect(openChatState("working")).toBe("working");
    expect(openChatState("needs-you")).toBe("needs-you");
    expect(openChatState(null)).toBeNull();
  });
});

describe("isUnread", () => {
  test("holds for an unread chat, also while Eva works in it (#1583)", () => {
    const states = [null, "needs-you", "working", "working-unread", "unread"] as const;
    expect(states.filter(isUnread)).toEqual(["working-unread", "unread"]);
  });
});

describe("unreadChats", () => {
  type Listed = Pick<SessionRecord, "id" | "parentId" | "archived" | "seenTurns" | "reportsTo"> & {
    turnCount: number;
  };
  const chat = (id: string, fields: Partial<Listed> = {}): Listed => ({
    id,
    parentId: null,
    archived: false,
    turnCount: 1,
    seenTurns: 1,
    reportsTo: null,
    ...fields,
  });

  test("lists each first chat once, when it or a fork has an answer that the person did not see (#614)", () => {
    const sessions = [
      chat("quiet"),
      chat("new", { seenTurns: 0 }),
      chat("forked"),
      chat("fork-1", { parentId: "forked", seenTurns: 0 }),
      chat("fork-2", { parentId: "fork-1", seenTurns: 0 }),
    ];
    expect(unreadChats(sessions, []).map((each) => each.id)).toEqual(["new", "forked"]);
  });

  test("leaves out an archived chat, Eva's own Project chat, and the chat on screen", () => {
    const sessions = [
      chat("archived", { archived: true, seenTurns: 0 }),
      chat("evas", { reportsTo: "asking", seenTurns: 0 }),
      chat("shown"),
      chat("shown-fork", { parentId: "shown", seenTurns: 0 }),
    ];
    expect(unreadChats(sessions, ["shown-fork"])).toEqual([]);
  });

  test("leaves out the unseen answer of a branch that the person archived alone (#1589)", () => {
    const sessions = [chat("forked"), { ...chat("fork", { parentId: "forked", seenTurns: 0 }), branchArchived: true }];
    expect(unreadChats(sessions, [])).toEqual([]);
    // The page shows the archived branch, so the row of the chat says that another branch has an answer.
    const other = chat("other-fork", { parentId: "forked", seenTurns: 0 });
    expect(unreadChats([...sessions, other], ["fork"]).map((each) => each.id)).toEqual(["forked"]);
  });
});

describe("matchesSearch", () => {
  test("ignores case and the spaces around the query", () => {
    expect(matchesSearch("Plan for the week", "  WEEK ")).toBe(true);
    expect(matchesSearch("Plan for the week", "walk")).toBe(false);
    expect(matchesSearch("Plan for the week", "")).toBe(true);
  });
});

describe("groupChats", () => {
  test("keeps the list order and leaves out an empty group", () => {
    const chats = [new Date(2026, 9, 19, 9, 0), new Date(2026, 9, 19, 8, 0), new Date(2026, 8, 1, 9, 0)];
    expect(groupChats(chats, (at) => at, now).map(({ group, chats: inGroup }) => [group, inGroup.length])).toEqual([
      ["Today", 2],
      ["Older", 1],
    ]);
  });
});

describe("chatPreview with a state", () => {
  test("a waiting approval says so, because the last answer is out of date", () => {
    expect(chatPreview(listed([turn({ answerText: "Done." })]), "needs-you")).toBe("Eva waits for your answer");
  });

  test("a first turn that runs says that Eva works, not that the chat is empty", () => {
    expect(chatPreview(listed([]), "working")).toBe("Eva is working on it");
    expect(chatPreview(listed([turn({ answerText: "Done." })]), "working")).toBe("Done.");
  });

  test("an unread chat shows its new answer", () => {
    expect(chatPreview(listed([turn({ answerText: "Done." })]), "unread")).toBe("Done.");
  });
});

describe("chatPreview edge cases", () => {
  test("keeps a mark inside the text, such as an issue number or an arrow", () => {
    expect(chatPreview(listed([turn({ answerText: "Closed #169 in C#: a -> b, 2*3" })]))).toBe(
      "Closed #169 in C#: a -> b, 2*3",
    );
    expect(chatPreview(listed([turn({ answerText: "> Quote\n- **Bold** and `code`" })]))).toBe("Quote Bold and code");
  });

  test("an answer of marks only, or an empty failure, falls back to the person's message", () => {
    expect(chatPreview(listed([turn({ answerText: "**\n```" })]))).toBe("What is on today?");
    expect(chatPreview(listed([turn({ failure: "" })]))).toBe("What is on today?");
  });

  test("cuts a long text between characters, never inside an emoji", () => {
    const preview = chatPreview(listed([turn({ answerText: "🙂".repeat(200) })]));
    expect(Array.from(preview)).toHaveLength(141);
    expect(preview.endsWith("🙂…")).toBe(true);
  });
});

describe("a bad date", () => {
  test("shows no time and goes to the older chats", () => {
    expect(chatTime(new Date("bad"), now)).toBe("");
    expect(chatGroup(new Date("bad"), now)).toBe("Older");
  });
});

describe("chatPreview on realistic Markdown", () => {
  const preview = (answerText: string): string => chatPreview(listed([turn({ answerText })]));

  test("keeps names and sums that look like emphasis", () => {
    expect(preview("Edit __init__.py and my_file.ts")).toBe("Edit __init__.py and my_file.ts");
    expect(preview("2 * 3 * 4 = 24")).toBe("2 * 3 * 4 = 24");
  });

  test("shows the text of a link and of strong emphasis, and leaves out a code block", () => {
    expect(preview("***Both*** in [the docs](https://example.com/x)")).toBe("Both in the docs");
    expect(preview("Run this:\n```ts\nconst a = 1;\n```\nThen reload.")).toBe("Run this: Then reload.");
  });
});

describe("chatForks", () => {
  const session = (id: string): Parameters<typeof chatForks>[0][number] => ({ id });

  test("a chat with no fork lists no branch", () => {
    expect(chatForks([session("a")])).toEqual([]);
  });

  test("a chat with forks lists each branch by name, the main line first", () => {
    const tree = [session("a"), session("b"), session("c")];
    expect(chatForks(tree).map(({ session: branch, name }) => [branch.id, name])).toEqual([
      ["a", "Main line"],
      ["b", "Fork 1"],
      ["c", "Fork 2"],
    ]);
  });
});

test("a chat that came back with a reminder goes first, by the time of its return (#1521)", () => {
  const chat = (
    id: string,
    lastTurnAt: string,
    remindedAt: string | null,
  ): Parameters<typeof rootChats>[0][number] => ({
    id,
    parentId: null,
    createdAt: "2026-10-01T09:00:00.000Z",
    lastTurnAt,
    remindedAt,
  });
  const back = chat("back", "2026-10-02T09:00:00.000Z", "2026-10-20T09:00:00.000Z");
  const newer = chat("newer", "2026-10-19T09:00:00.000Z", null);
  // A message after the return counts again.
  const answered = chat("answered", "2026-10-21T09:00:00.000Z", "2026-10-20T09:00:00.000Z");
  expect(rootChats([newer, back, answered]).map((each) => each.id)).toEqual(["answered", "back", "newer"]);
  expect(chatActivity(back)).toEqual(new Date("2026-10-20T09:00:00.000Z"));
});

describe("shareChoices (#1391)", () => {
  type Listed = Parameters<typeof shareChoices>[0][number];
  const chat = (id: string, fields: Partial<Listed> = {}): Listed => ({
    id,
    parentId: null,
    mode: "assistant",
    archived: false,
    title: `Chat ${id}`,
    createdAt: "2026-10-19T09:00:00.000Z",
    lastTurnAt: null,
    remindedAt: null,
    ...fields,
  });

  test("lists the Assistant chats that are not archived, the newest first", () => {
    const sessions = [
      chat("old", { lastTurnAt: "2026-10-18T09:00:00.000Z" }),
      chat("new", { lastTurnAt: "2026-10-19T12:00:00.000Z" }),
      chat("archived", { archived: true }),
      chat("project", { mode: "project" }),
    ];
    expect(shareChoices(sessions, "").map((choice) => choice.chat.id)).toEqual(["new", "old"]);
  });

  test("each chat opens the branch with the newest activity", () => {
    const sessions = [
      chat("main", { lastTurnAt: "2026-10-19T10:00:00.000Z" }),
      chat("fork", { parentId: "main", title: "Fork", lastTurnAt: "2026-10-19T11:00:00.000Z" }),
      chat("quiet", { lastTurnAt: "2026-10-18T10:00:00.000Z" }),
    ];
    expect(shareChoices(sessions, "").map((choice) => [choice.chat.id, choice.branchId])).toEqual([
      ["main", "fork"],
      ["quiet", "quiet"],
    ]);
  });

  test("the search keeps the chats whose title matches", () => {
    const sessions = [chat("a", { title: "Trip to the coast" }), chat("b", { title: "Tax papers" })];
    expect(shareChoices(sessions, "coast").map((choice) => choice.chat.id)).toEqual(["a"]);
  });
});

describe("chatTree and rootChats", () => {
  type Link = Pick<SessionRecord, "id" | "parentId" | "lastTurnAt" | "createdAt" | "remindedAt">;
  const link = (id: string, parentId: string | null, lastTurnAt: string | null = null): Link => ({
    id,
    parentId,
    lastTurnAt,
    remindedAt: null,
    createdAt: "2026-10-19T09:00:00.000Z",
  });

  test("a tree holds the chat and every fork below it, and the roots go newest first", () => {
    const sessions = [link("a", null), link("b", "a"), link("c", "b"), link("d", null, "2026-10-19T10:00:00.000Z")];
    expect(chatTree(sessions[0]!, sessions).map((session) => session.id)).toEqual(["a", "b", "c"]);
    expect(rootChats(sessions).map((session) => session.id)).toEqual(["d", "a"]);
    expect(rootIdOf(sessions[2]!, sessions)).toBe("a");
  });
});

describe("shownChat", () => {
  const [a, b, c] = [{ id: "a" }, { id: "b" }, { id: "c" }];

  test("the chat that the address names wins, also when it is not in the shown list", () => {
    expect(shownChat({ roots: [a, b, c], listed: [a, b], namedIds: ["c"], keptIds: ["b"] })).toBe(c);
  });

  test("with no named chat, the newest one shows, and then stays when another chat goes first (#1536)", () => {
    expect(shownChat({ roots: [a, b], listed: [a, b], namedIds: [], keptIds: [] })).toBe(a);
    expect(shownChat({ roots: [b, a], listed: [b, a], namedIds: [], keptIds: ["a"] })).toBe(a);
  });

  test("a deleted chat gives its place to the newest one, and a kept chat that left every list does too", () => {
    expect(shownChat({ roots: [a, b], listed: [a, b], namedIds: ["gone"], keptIds: [] })).toBe(a);
    // An archived chat stays among the roots, but it leaves the list.
    expect(shownChat({ roots: [a, b], listed: [b], namedIds: [], keptIds: ["a"] })).toBe(b);
  });

  test("the fork that took the place of a deleted first branch shows once the list knows it", () => {
    expect(shownChat({ roots: [a, b], listed: [a, b], namedIds: [], keptIds: ["c", "b"] })).toBe(b);
    expect(shownChat({ roots: [a, c], listed: [a, c], namedIds: [], keptIds: ["c", "b"] })).toBe(c);
  });

  test("no chat gives none", () => {
    expect(shownChat({ roots: [], listed: [], namedIds: ["a"], keptIds: ["a"] })).toBeUndefined();
  });
});

describe("branches that the person archived alone (#1589)", () => {
  type Listed = Pick<
    SessionRecord,
    | "id"
    | "parentId"
    | "createdAt"
    | "lastTurnAt"
    | "remindedAt"
    | "archived"
    | "remindAt"
    | "branchArchived"
    | "branchRemindAt"
    | "forkName"
  >;
  const branch = (id: string, fields: Partial<Listed> = {}): Listed => ({
    id,
    parentId: id === "main" ? null : "main",
    createdAt: "2026-10-01T10:00:00.000Z",
    lastTurnAt: null,
    remindedAt: null,
    archived: false,
    remindAt: null,
    branchArchived: false,
    branchRemindAt: null,
    forkName: null,
    ...fields,
  });
  const main = branch("main");
  const one = branch("one", { branchArchived: true, branchRemindAt: "2999-01-01T09:00:00.000Z" });
  const two = branch("two", { lastTurnAt: "2026-10-02T10:00:00.000Z" });

  test("leave the branches under the chat, and the others keep their names", () => {
    expect(chatForks([main, one, two]).map(({ name }) => name)).toEqual(["Main line", "Fork 2"]);
    expect(chatForks([main, one])).toEqual([]);
  });

  test("have rows of their own beside the archived chats, the newest first", () => {
    const other = branch("other", { parentId: null, archived: true, lastTurnAt: "2026-10-05T10:00:00.000Z" });
    const rows = archivedRows([main, other], [main, one, two, other]);
    expect(rows.map(({ chat, name, remindAt }) => [chat.id, name, remindAt])).toEqual([
      ["other", null, null],
      ["main", "Fork 1", one.branchRemindAt],
    ]);
  });

  test("an archived main line leaves the last message of its chat to the newest branch", () => {
    expect(listedBranch(main, [main, two]).id).toBe("main");
    const archivedMain = branch("main", { branchArchived: true });
    expect(listedBranch(archivedMain, [archivedMain, one, two]).id).toBe("two");
  });

  test("the archive items change one branch, or the chat when no other branch is in the list", () => {
    const targetOf = (id: string, sessions: Listed[]): unknown[] => {
      const { sessionId, onlyBranch, archived } = branchArchiveTarget(
        sessions.find((session) => session.id === id)!,
        sessions,
      );
      return [sessionId, onlyBranch, archived];
    };
    expect(targetOf("two", [main, one, two])).toEqual(["two", true, false]);
    expect(targetOf("main", [main, one, two])).toEqual(["main", true, false]);
    expect(targetOf("one", [main, one, two])).toEqual(["one", true, true]);
    // The only branch in the list stands for the chat.
    expect(targetOf("main", [main, one])).toEqual(["main", false, false]);
    expect(targetOf("two", [branch("main", { branchArchived: true }), two])).toEqual(["main", false, false]);
    // In an archived chat, only a branch archived alone has its own item.
    const archivedChat = branch("main", { archived: true });
    expect(targetOf("two", [archivedChat, one, two])).toEqual(["main", false, true]);
    expect(targetOf("one", [archivedChat, one, two])).toEqual(["one", true, true]);
  });
});
