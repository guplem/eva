import { beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { FakeEngine, type FakeTurnScript } from "../../../support/fake-engine.ts";
import { fakeGh } from "../../../support/fake-gh.ts";
import {
  owner,
  readNote,
  sandbox,
  telegram,
  engine,
  eva,
  explanationCalls,
  createEva,
  createBot,
  settle,
  fixedRemoteAccess,
  useTelegramBot,
} from "./telegram-bot-support.ts";

let clock: Date;
// A chat name is one more model call after a turn, which a test that counts calls would see (#1288).
let chatNamesOn: boolean;
/** The answer to the explanation of an approval. Null fails the call. */
let explanation: FakeTurnScript | null;

beforeEach(() => {
  chatNamesOn = false;
  explanation = null;
  clock = new Date("2026-10-14T10:30:00Z");
});
useTelegramBot({ clock: () => clock, chatNamesOn: () => chatNamesOn, explanation: () => explanation });

describe("/chats: every chat of the instance (#9)", () => {
  function chatButtons(): { text: string; callback_data: string }[] {
    const call = telegram
      .callsTo("sendMessage")
      .findLast((sent) => String(sent.params["text"]).startsWith("Pick a chat"));
    const keyboard = call?.params["reply_markup"] as { inline_keyboard: { text: string; callback_data: string }[][] };
    return keyboard.inline_keyboard.flat();
  }

  async function webChat(text: string): Promise<string> {
    const session = eva.chats.createAssistant({ source: "web" });
    await eva.sessions.send(session.id, text);
    return session.id;
  }

  test("lists the chats newest first, without forks and schedule chats", async () => {
    const older = await webChat("Plan the garden");
    clock = new Date("2026-10-14T11:00:00Z");
    const newer = await webChat("Write the letter");
    eva.sessions.fork(newer, eva.sessions.get(newer).turns[0]!.lastMessageId!);
    eva.chats.createAssistant({ source: "schedule", title: "Morning summary" });
    const bot = createBot();
    telegram.sendText(owner, "/chats");
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Pick a chat")));
    expect(chatButtons()).toEqual([
      { text: "Write the letter", callback_data: `o:${newer}` },
      { text: "Plan the garden", callback_data: `o:${older}` },
    ]);
  });

  test("names the kind of each chat: a chat in a clone, a specialist chat and a general chat (#703, #768)", () => {
    const vault = join(sandbox.root, "vault");
    sandbox.write(vault, "Projects/2026-01-01-0000-coach/AGENTS.md", "---\nstatus: active\ntype: specialist\n---\n");
    sandbox.write(vault, "Projects/2026-01-02-0000-house/AGENTS.md", "---\nstatus: active\n---\n");
    const project = (title: string, projectId: string, clone?: string): string =>
      eva.sessions.createSession({
        mode: "project",
        engine: "claude-code",
        model: "opus",
        startFolder: join(vault, "Projects", projectId),
        source: "web",
        projectId,
        title,
        ...(clone === undefined ? {} : { clone }),
      }).id;
    const coach = project("Plan the week", "2026-01-01-0000-coach");
    const app = project("Fix the login", "2026-01-01-0000-coach", "clone-0");
    const house = project("Plan the walls", "2026-01-02-0000-house");
    const bot = createBot();
    telegram.sendText(owner, "/chats");
    return settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Pick a chat"))).then(() => {
      expect(chatButtons()).toContainEqual({ text: "Specialist: Plan the week", callback_data: `o:${coach}` });
      expect(chatButtons()).toContainEqual({ text: "Project: Fix the login", callback_data: `o:${app}` });
      expect(chatButtons()).toContainEqual({ text: "Project: Plan the walls", callback_data: `o:${house}` });
    });
  });

  test("leaves out the archived chats, as the chat list of the web app does (issue 388)", async () => {
    const kept = await webChat("Plan the garden");
    eva.sessions.setArchived(await webChat("Write the letter"), true);
    const bot = createBot();
    telegram.sendText(owner, "/chats");
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Pick a chat")));
    expect(chatButtons()).toEqual([{ text: "Plan the garden", callback_data: `o:${kept}` }]);
  });

  test("opens a fork when the person archived only the main line (#1589)", async () => {
    const chat = await webChat("Plan the garden");
    const fork = eva.sessions.fork(chat, eva.sessions.get(chat).turns[0]?.lastMessageId ?? "");
    eva.sessions.setBranchArchived(chat, true);
    const bot = createBot();
    telegram.sendText(owner, "/chats");
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Pick a chat")));
    expect(chatButtons()).toEqual([{ text: "Plan the garden", callback_data: `o:${fork.id}` }]);
  });

  test("a chat that came back with a reminder goes first, as in the web app (#1521)", async () => {
    const start = clock;
    const back = await webChat("Write the letter");
    clock = new Date(start.getTime() + 60_000);
    const newer = await webChat("Plan the garden");
    eva.sessions.setArchived(back, true, new Date(start.getTime() + 120_000).toISOString());
    clock = new Date(start.getTime() + 180_000);
    eva.sessions.wakeReminders();
    const bot = createBot();
    telegram.sendText(owner, "/chats");
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Pick a chat")));
    expect(chatButtons().map((button) => button.callback_data)).toEqual([`o:${back}`, `o:${newer}`]);
  });

  test("a press opens a topic with the last turns, and the topic continues the web chat", async () => {
    const sessionId = await webChat("one");
    for (const text of ["two", "three", "four"]) await eva.sessions.send(sessionId, text);
    const bot = createBot();
    telegram.pressButton(owner, `o:${sessionId}`);
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("answer 4")));
    expect(telegram.callsTo("createForumTopic")[0]?.params["name"]).toBe("one");
    const inTopic = telegram
      .callsTo("sendMessage")
      .filter((call) => call.params["message_thread_id"] === 500)
      .map((call) => String(call.params["text"]));
    expect(inTopic).toEqual([
      "Earlier turns: 4. The web chat has all of them.",
      "Message: two",
      "answer 2",
      "Message: three",
      "answer 3",
      "Message: four",
      "answer 4",
    ]);

    telegram.sendText(owner, "five", 500);
    await settle(bot, () => telegram.sentTexts().includes("answer 5"));
    expect(eva.sessions.get(sessionId).turns).toHaveLength(5);
    expect(eva.sessions.list()).toHaveLength(1);
    // Eva named the topic after the chat, so the first message keeps that name (lesson 125).
    expect(telegram.callsTo("editForumTopic")).toEqual([]);
  });

  test("a press shows the page line of an earlier answer with a page (#1129)", async () => {
    createEva((request) => FakeEngine.answer(request, "A chart.\n[[show: .eva/scratch/chart.html]]"));
    const sessionId = await webChat("draw it");
    const bot = createBot();
    telegram.pressButton(owner, `o:${sessionId}`);
    await settle(bot, () => telegram.sentTexts().includes("This answer has a page. Open it in Eva's web app."));
    expect(telegram.sentTexts()).toContain("A chart.");
  });

  test("a deleted first branch whose heir has its own topic loses its topic, and the heir keeps its own (issue 647)", async () => {
    const sessionId = await webChat("one");
    const fork = eva.sessions.fork(sessionId, eva.sessions.get(sessionId).turns[0]!.lastMessageId!);
    const bot = createBot();
    telegram.pressButton(owner, `o:${sessionId}`);
    await settle(bot, () => telegram.sentTexts().includes("answer 1"));
    telegram.pressButton(owner, `o:${fork.id}`);
    await settle(bot, () => telegram.callsTo("createForumTopic").length === 2);

    eva.sessions.deleteBranch(sessionId);
    await settle(bot, () => telegram.callsTo("deleteForumTopic").length === 1);
    expect(telegram.callsTo("deleteForumTopic")[0]?.params["message_thread_id"]).toBe(500);
    telegram.sendText(owner, "and on", 501);
    await settle(bot, () => eva.sessions.get(fork.id).turns.length === 2);
  });

  test("a message from another front end shows in the topic, and a Telegram message shows once", async () => {
    const sessionId = await webChat("one");
    const bot = createBot();
    telegram.pressButton(owner, `o:${sessionId}`);
    await settle(bot, () => telegram.sentTexts().includes("answer 1"));
    const before = telegram.sentTexts().length;

    telegram.sendText(owner, "from the phone", 500);
    await settle(bot, () => telegram.sentTexts().includes("answer 2"));
    void eva.sessions.send(sessionId, "from the web", "api");
    await settle(bot, () => telegram.sentTexts().includes("answer 3"));
    expect(telegram.sentTexts().slice(before)).toEqual(["answer 2", "Message: from the web", "answer 3"]);
  });

  test("a project work result shows as a short summary, not as the raw message", async () => {
    const sessionId = await webChat("one");
    const bot = createBot();
    telegram.pressButton(owner, `o:${sessionId}`);
    await settle(bot, () => telegram.sentTexts().includes("answer 1"));
    const before = telegram.sentTexts().length;
    void eva.sessions.send(sessionId, "[Project work finished: example-app]\n\nFixed it.\n\nMore.", "eva", {
      projectReport: {
        projectId: "2025-03-02-1015-example-app",
        projectTitle: "Example app",
        projectSessionId: "p1",
        request: "Fix the login bug.",
        clone: "clone-0",
        repositories: [{ name: "example-app", branch: "main", pullRequest: 12 }],
        failed: false,
        result: "Fixed it.\n\nMore.",
        resultCut: false,
      },
    });
    await settle(bot, () => telegram.sentTexts().includes("answer 2"));
    expect(telegram.sentTexts().slice(before)).toEqual([
      "Eva finished the work in Example app\nclone-0 · example-app on main, PR #12\n\nFixed it.",
      "answer 2",
    ]);
  });

  test("the last turns of a topic show a project work result as a summary, and the person's words apart", async () => {
    const sessionId = await webChat("one");
    const projectReport = {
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
    await Promise.all([
      eva.sessions.send(sessionId, "[Project work finished: example-app]\n\nFixed it.", "eva", { projectReport }),
      eva.sessions.send(sessionId, "and the tests?", "api"),
    ]);
    const bot = createBot();
    telegram.pressButton(owner, `o:${sessionId}`);
    await settle(bot, () => telegram.sentTexts().includes("answer 2"));
    const inTopic = telegram
      .callsTo("sendMessage")
      .filter((call) => call.params["message_thread_id"] === 500)
      .map((call) => String(call.params["text"]));
    expect(inTopic).toEqual([
      "Message: one",
      "answer 1",
      "Eva finished the work in Example app\nclone-0\n\nFixed it.",
      "Message: and the tests?",
      "answer 2",
    ]);
  });

  test("a press on a chat that has its topic opens no second topic", async () => {
    const sessionId = await webChat("one");
    const bot = createBot();
    telegram.pressButton(owner, `o:${sessionId}`);
    await settle(bot, () => telegram.callsTo("createForumTopic").length === 1);
    telegram.pressButton(owner, `o:${sessionId}`);
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("already has its topic")));
    expect(telegram.callsTo("createForumTopic")).toHaveLength(1);
  });

  test("in a supergroup, the answer to a press links to the topic", async () => {
    const group = -1009876;
    const sessionId = await webChat("one");
    const bot = createBot(group);
    telegram.pressButton(group, `o:${sessionId}`, undefined, owner);
    // The whole sentence, not a part of it: a test that looks for a URL inside a text reads as a weak URL check.
    await settle(bot, () =>
      telegram.sentTexts().includes("This chat continues in the topic “one” (https://t.me/c/9876/500)."),
    );
  });

  test("without topics, a press makes the main chat continue that chat", async () => {
    const sessionId = await webChat("one");
    const bot = createBot();
    telegram.failNext("createForumTopic", 400, "Bad Request: the chat is not a forum");
    telegram.pressButton(owner, `o:${sessionId}`);
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("The main chat now continues")));
    telegram.sendText(owner, "two");
    await settle(bot, () => telegram.sentTexts().includes("answer 2"));
    expect(eva.sessions.get(sessionId).turns).toHaveLength(2);
  });

  test("without topics, a press waits while the main chat works (lesson 49)", async () => {
    createEva(async function* (request) {
      await new Promise<void>((resolve) => request.signal.addEventListener("abort", () => resolve()));
      yield { kind: "turn_failed", reason: "The turn was stopped." };
    });
    const other = eva.chats.createAssistant({ source: "web" });
    const bot = createBot();
    telegram.sendText(owner, "long work");
    await settle(bot, () => engine.requests.length === 1);
    telegram.failNext("createForumTopic", 400, "Bad Request: the chat is not a forum");
    telegram.pressButton(owner, `o:${other.id}`);
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("still working")));
    for (const session of eva.sessions.list()) eva.sessions.stop(session.id);
  });

  test("a press on a deleted chat says so", async () => {
    const bot = createBot();
    telegram.pressButton(owner, "o:gone");
    await settle(bot, () => telegram.sentTexts().includes("That chat no longer exists."));
  });

  test("a topic that Telegram fails to open leaves the main chat as it was", async () => {
    const sessionId = await webChat("one");
    const bot = createBot();
    telegram.sendText(owner, "the main chat's own message");
    await settle(bot, () => telegram.sentTexts().includes("answer 2"));
    await eva.idle();
    telegram.failNext("createForumTopic", 429, "Too Many Requests: retry after 1", 1, 4);
    telegram.pressButton(owner, `o:${sessionId}`);
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Telegram did not open the topic")));
    // The reason ends with a period, so two sentences never run together (#1073).
    const failure = telegram.sentTexts().find((text) => text.startsWith("Telegram did not open the topic"));
    expect(failure).toMatch(/[.!?] Press the chat again\.$/);
    telegram.sendText(owner, "still the main chat");
    await settle(bot, () => telegram.sentTexts().includes("answer 3"));
    expect(eva.sessions.get(sessionId).turns).toHaveLength(1);
  });

  test("a long message from another front end arrives whole, in parts", async () => {
    const sessionId = await webChat("one");
    const bot = createBot();
    telegram.pressButton(owner, `o:${sessionId}`);
    await settle(bot, () => telegram.sentTexts().includes("answer 1"));
    const long = `${"word ".repeat(1_500)}END`;
    // On a slow connection, the answer must still wait for the last part of the message.
    telegram.sendDelayMs = 30;
    void eva.sessions.send(sessionId, long, "api");
    await settle(bot, () => telegram.sentTexts().includes("answer 2"));
    const texts = telegram.sentTexts();
    const parts = texts.filter((text) => text.includes("word"));
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.at(-1)).toEndWith("END");
    expect(texts.indexOf("answer 2")).toBeGreaterThan(texts.lastIndexOf(parts.at(-1) ?? ""));
  });

  test("a message from another front end during a turn shows after that turn's answer (lesson 114)", async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    createEva(async function* (request) {
      if (request.prompt.endsWith("slow")) await held;
      yield* FakeEngine.answer(request, `answer to ${request.prompt.split("\n").at(-1) ?? ""}`);
    });
    const sessionId = await webChat("one");
    const bot = createBot();
    telegram.pressButton(owner, `o:${sessionId}`);
    await settle(bot, () => telegram.sentTexts().includes("answer to one"));
    const before = telegram.sentTexts().length;
    telegram.sendText(owner, "slow", 500);
    await settle(bot, () => engine.requests.length === 2);
    void eva.sessions.send(sessionId, "from the web", "api");
    await Bun.sleep(50);
    release();
    await settle(bot, () => telegram.sentTexts().includes("answer to from the web"));
    expect(telegram.sentTexts().slice(before)).toEqual([
      "answer to slow",
      "Message: from the web",
      "answer to from the web",
    ]);
  });

  test("a press on a chat that works says so, and its answer reaches the new topic", async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    createEva(async function* (request) {
      await held;
      yield* FakeEngine.answer(request, "done at last");
    });
    const session = eva.chats.createAssistant({ source: "web" });
    void eva.sessions.send(session.id, "long work", "api");
    const bot = createBot();
    await settle(bot, () => engine.requests.length === 1);
    telegram.pressButton(owner, `o:${session.id}`);
    await settle(bot, () =>
      telegram.sentTexts().some((text) => text.startsWith("Eva is working on a message from the web app")),
    );
    release();
    await settle(bot, () => telegram.sentTexts().includes("done at last"));
    const answer = telegram.callsTo("sendMessage").find((call) => call.params["text"] === "done at last");
    expect(answer?.params["message_thread_id"]).toBe(500);
  });
});

describe("/chats while a turn runs (#9)", () => {
  test("without topics, the answer of a running chat reaches the main chat", async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    createEva(async function* (request) {
      await held;
      yield* FakeEngine.answer(request, "done at last");
    });
    const session = eva.chats.createAssistant({ source: "web" });
    void eva.sessions.send(session.id, "long work", "api");
    const bot = createBot();
    await settle(bot, () => engine.requests.length === 1);
    telegram.failNext("createForumTopic", 400, "Bad Request: the chat is not a forum");
    telegram.pressButton(owner, `o:${session.id}`);
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("The main chat now continues")));
    release();
    await settle(bot, () => telegram.sentTexts().includes("done at last"));
    expect(telegram.sentTexts()).toContain(
      "Eva is working on a message from the web app or the terminal. Her answer comes here.",
    );
  });

  test("a chat that opens after the first answer block gets the whole answer once, at the turn end", async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let firstBlock: () => void = () => undefined;
    const firstBlockSent = new Promise<void>((resolve) => (firstBlock = resolve));
    createEva(async function* (request) {
      const [, end] = FakeEngine.answer(request, "done");
      yield { kind: "text" as const, text: "Part one.", messageId: "m1" };
      firstBlock();
      await held;
      yield readNote;
      yield { kind: "text" as const, text: "Part two.", messageId: "m2" };
      if (end !== undefined) yield end;
    });
    const session = eva.chats.createAssistant({ source: "web" });
    void eva.sessions.send(session.id, "long work", "api");
    const bot = createBot();
    await firstBlockSent;
    telegram.failNext("createForumTopic", 400, "Bad Request: the chat is not a forum");
    telegram.pressButton(owner, `o:${session.id}`);
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("The main chat now continues")));
    release();
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Part two.")));
    await eva.idle();
    const answers = telegram.sentTexts().filter((text) => text.includes("Part"));
    expect(answers).toHaveLength(1);
    expect(answers[0]).toContain("Part one.");
  });
});

describe("/delete in the main chat (#9)", () => {
  test("deletes the main chat's chat everywhere, after a confirm", async () => {
    const bot = createBot();
    telegram.sendText(owner, "hello");
    await settle(bot, () => telegram.sentTexts().includes("answer 1"));
    await eva.idle();
    telegram.sendText(owner, "/delete");
    await settle(bot, () =>
      telegram
        .callsTo("sendMessage")
        .some((call) => JSON.stringify(call.params["reply_markup"] ?? "").includes(`d:${eva.sessions.list()[0]!.id}`)),
    );
    telegram.pressButton(owner, `d:${eva.sessions.list()[0]!.id}`);
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Deleted.")));
    expect(eva.sessions.list()).toEqual([]);
    expect(telegram.callsTo("deleteForumTopic")).toEqual([]);
  });
});

describe("project work from a Telegram chat (#9)", () => {
  const projectId = "2025-03-02-1015-example-app";

  function writeProject(): void {
    sandbox.write(
      join(sandbox.root, "vault"),
      `Projects/${projectId}/AGENTS.md`,
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n# Example app\n`,
    );
  }

  test("opens a topic for the Project chat, and links to it and to the web chat", async () => {
    writeProject();
    const group = -1001234;
    createEva(
      // Only a chat with Eva offers suggested replies (#1128): the Project chat stays a plain harness.
      (request) => FakeEngine.answer(request, request.mode === "project" ? "Fixed it.\n[[reply: Ship it]]" : "Noted."),
      fakeGh(systemProcessRunner),
      { remoteAccess: fixedRemoteAccess({ url: "https://eva.example.ts.net", problem: null }) },
    );
    eva.sessions.subscribe((event) => {
      if (event.kind === "approval_needed") eva.sessions.answerApproval(event.requestId, "deny");
    });
    const bot = createBot(group);
    telegram.sendText(group, "hello", undefined, owner);
    await settle(bot, () => telegram.sentTexts().includes("Noted."));
    const asking = eva.sessions.list()[0]!;

    const work = await eva.projectWork.start({
      projectId,
      request: "Fix the login bug.",
      reportToSessionId: asking.id,
    });
    // The start notice and the answer go out on their own, so under load the answer can come first.
    await settle(
      bot,
      () =>
        telegram.sentTexts().includes("Fixed it.") &&
        telegram.sentTexts().some((text) => text.startsWith("Project work started")),
    );
    expect(telegram.callsTo("createForumTopic")[0]?.params["name"]).toBe("Example app: Fix the login bug.");
    // Eva named the topic, so the first line of the first message keeps that name (lesson 125).
    expect(telegram.callsTo("editForumTopic")).toEqual([]);
    const started = telegram.sentTexts().find((text) => text.startsWith("Project work started"));
    expect(started).toBe(
      [
        "Project work started in Example app. Follow it in the topic “Example app: Fix the login bug.” (https://t.me/c/1234/500).",
        `Web: https://eva.example.ts.net/#/chat/${work.id}`,
      ].join("\n"),
    );
    const inTopic = telegram
      .callsTo("sendMessage")
      .filter((call) => call.params["message_thread_id"] === 500)
      .map((call) => String(call.params["text"]));
    // The Project chat asks for trust in its own topic, where the person follows the work.
    expect(inTopic).toHaveLength(3);
    expect(inTopic[0]).toBe("Message: Fix the login bug.");
    expect(inTopic[1]).toStartWith("Eva wants to run Trust this repository");
    expect(inTopic[2]).toBe("Fixed it.");
    await settle(bot, () => telegram.sentTexts().filter((text) => text === "Noted.").length === 2);
    await eva.idle();
    expect(telegram.sentTexts()).not.toContain("Suggested replies:");
    // A question of Eva herself runs no step, so it asks the model for no explanation (#1338).
    expect(explanationCalls).toBe(0);
  });

  test("without topics or Tailscale, the asking chat learns where to find the work", async () => {
    writeProject();
    createEva((request) => FakeEngine.answer(request, "ok"));
    eva.sessions.subscribe((event) => {
      if (event.kind === "approval_needed") eva.sessions.answerApproval(event.requestId, "deny");
    });
    const bot = createBot();
    telegram.sendText(owner, "hello");
    await settle(bot, () => telegram.sentTexts().includes("ok"));
    telegram.failNext("createForumTopic", 400, "Bad Request: the chat is not a forum");
    await eva.projectWork.start({ projectId, request: "Fix it.", reportToSessionId: eva.sessions.list()[0]!.id });
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("Project work started")));
    expect(telegram.sentTexts()).toContain(
      "Project work started in Example app. Follow it in the web app, in Project mode.",
    );
    await eva.idle();
  });
});
