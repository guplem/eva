import { beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { FakeEngine, type FakeTurnScript } from "../../../support/fake-engine.ts";
import {
  owner,
  sandbox,
  telegram,
  engine,
  eva,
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

describe("files (lessons 72, 74, 124)", () => {
  const vault = (): string => join(sandbox.root, "vault");

  function uploads(): string[] {
    return telegram.callsTo("sendDocument").map((call) => (call.params["document"] as { name: string }).name);
  }

  test("an attach marker sends the file after the text, and the marker line never shows", async () => {
    sandbox.write(vault(), "Methods/Plan.md", "# Plan\n");
    createEva((request) => FakeEngine.answer(request, "Here it is.\n[[attach: Methods/Plan.md]]"));
    const bot = createBot();
    telegram.sendText(owner, "send the plan");
    await settle(bot, () => uploads().length === 1);
    expect(uploads()).toEqual(["Plan.md"]);
    expect(telegram.sentTexts().join("\n")).not.toContain("[[attach");
  });

  test("a show marker sends no file, and links to the chat in the web app (#1129)", async () => {
    sandbox.write(vault(), ".eva/scratch/chart.html", "<p>chart</p>");
    createEva(
      (request) => FakeEngine.answer(request, "A chart.\n[[show: .eva/scratch/chart.html]]"),
      systemProcessRunner,
      {
        remoteAccess: fixedRemoteAccess({ url: "https://eva.example.ts.net", problem: null }),
      },
    );
    const bot = createBot();
    telegram.sendText(owner, "draw it");
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("This answer has a page.")));
    const id = eva.sessions.list()[0]?.id ?? "";
    expect(telegram.sentTexts()).toContain(
      `This answer has a page. Open it in the web app: https://eva.example.ts.net/#/chat/${id}`,
    );
    expect(telegram.sentTexts().join("\n")).not.toContain("[[show");
    expect(uploads()).toEqual([]);
  });

  test("pages in two blocks of one answer give one line, after the whole answer (#1129)", async () => {
    createEva(() => [
      { kind: "text", text: "First.\n[[show: .eva/scratch/a.html]]", messageId: "m1" },
      { kind: "text", text: "Second.\n[[show: .eva/scratch/b.html]]", messageId: "m2" },
      { kind: "turn_failed", reason: "end" },
    ]);
    const bot = createBot();
    telegram.sendText(owner, "draw both");
    await settle(bot, () => telegram.sentTexts().includes("The turn failed: end"));
    const line = "This answer has a page. Open it in Eva's web app.";
    expect(telegram.sentTexts().filter((text) => text === line)).toHaveLength(1);
    expect(telegram.sentTexts().indexOf(line)).toBeGreaterThan(telegram.sentTexts().indexOf("Second."));
    const pageCall = telegram.callsTo("sendMessage").find((call) => call.params["text"] === line);
    expect(pageCall?.params["disable_notification"]).toBe(true);
  });

  test("a show marker with no remote address says to open the web app (#1129)", async () => {
    createEva((request) => FakeEngine.answer(request, "[[show: .eva/scratch/chart.html]]"), systemProcessRunner, {
      remoteAccess: fixedRemoteAccess({ url: null, problem: "Turn on HTTPS." }),
    });
    const bot = createBot();
    telegram.sendText(owner, "draw it");
    await settle(bot, () => telegram.sentTexts().includes("This answer has a page. Open it in Eva's web app."));
    expect(uploads()).toEqual([]);
  });

  test("an offer marker shows a button, and the press sends the file", async () => {
    sandbox.write(vault(), "Methods/Plan.md", "# Plan\n");
    createEva((request) => FakeEngine.answer(request, "Want it?\n[[offer: Methods/Plan.md]]"));
    const bot = createBot();
    telegram.sendText(owner, "the plan");
    await settle(bot, () => telegram.sentTexts().includes("Files you can open:"));
    expect(uploads()).toEqual([]);
    const markup = JSON.stringify(telegram.callsTo("sendMessage").at(-1)?.params["reply_markup"]);
    const id = /"f:([0-9a-f]+)"/.exec(markup)?.[1] ?? "";
    telegram.pressButton(owner, `f:${id}`);
    telegram.pressButton(owner, "f:unknown");
    await settle(
      bot,
      () => uploads().length === 1 && telegram.sentTexts().includes("That file is no longer available."),
    );
  });

  test("a file named in two blocks of one answer goes once", async () => {
    sandbox.write(vault(), "Methods/Plan.md", "# Plan\n");
    // The turn ends with a failure: its message goes out after the turn's offers, so the checks see every send.
    createEva(() => [
      { kind: "text", text: "Here.\n[[attach: Methods/Plan.md]]", messageId: "m1" },
      { kind: "text", text: "Again.\n[[offer: Methods/Plan.md]]\n[[attach: Methods/Plan.md]]", messageId: "m2" },
      { kind: "turn_failed", reason: "end" },
    ]);
    const bot = createBot();
    telegram.sendText(owner, "send the plan");
    await settle(bot, () => telegram.sentTexts().includes("The turn failed: end"));
    expect(uploads()).toEqual(["Plan.md"]);
    expect(telegram.sentTexts()).not.toContain("Files you can open:");
  });

  test("an attach in a later block beats an offer in an earlier one", async () => {
    sandbox.write(vault(), "Methods/Plan.md", "# Plan\n");
    sandbox.write(vault(), "Methods/Other.md", "# Other\n");
    createEva((request) => {
      const [, end] = FakeEngine.answer(request, "done");
      return [
        { kind: "text", text: "Maybe.\n[[offer: Methods/Plan.md]]\n[[offer: Methods/Other.md]]", messageId: "m1" },
        { kind: "text", text: "Here.\n[[attach: Methods/Plan.md]]", messageId: "m2" },
        ...(end === undefined ? [] : [end]),
      ];
    });
    const bot = createBot();
    telegram.sendText(owner, "send the plan");
    await settle(bot, () => telegram.sentTexts().includes("Files you can open:"));
    expect(uploads()).toEqual(["Plan.md"]);
    const markup = JSON.stringify(telegram.callsTo("sendMessage").at(-1)?.params["reply_markup"]);
    expect(markup).toContain("Other.md");
    expect(markup).not.toContain("Plan.md");
  });

  test("a file outside the vault gets a sentence instead of an upload", async () => {
    createEva((request) => FakeEngine.answer(request, "[[attach: ../secrets.txt]]\n[[offer: Missing.md]]"));
    const bot = createBot();
    telegram.sendText(owner, "send it");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Missing.md does not exist")));
    expect(telegram.sentTexts().some((text) => text.includes("secrets.txt does not exist"))).toBe(true);
    expect(uploads()).toEqual([]);
  });

  test("a failed upload gets a sentence", async () => {
    sandbox.write(vault(), "Methods/Plan.md", "# Plan\n");
    createEva((request) => FakeEngine.answer(request, "[[attach: Methods/Plan.md]]"));
    const bot = createBot();
    telegram.failNext("sendDocument", 413, "Request Entity Too Large");
    telegram.sendText(owner, "send it");
    await settle(bot, () =>
      telegram.sentTexts().some((text) => text.includes("Telegram did not take Methods/Plan.md")),
    );
  });

  test("a received file is saved in .eva/scratch and named in the message to Eva", async () => {
    const bot = createBot();
    telegram.sendFile(owner, "document", new Uint8Array([1, 2, 3]), { fileName: "receipt.pdf" });
    await settle(bot, () => engine.requests.length === 1);
    const prompt = engine.requests[0]?.prompt ?? "";
    const saved = /saved as (\.eva\/scratch\/received\/receipt-[0-9a-f]{12}\.pdf)/.exec(prompt)?.[1] ?? "";
    expect(existsSync(join(vault(), saved))).toBe(true);
  });

  test("a file over Telegram's download limit is refused with a sentence", async () => {
    const bot = createBot();
    telegram.sendFile(owner, "document", new Uint8Array([1]), { fileName: "huge.zip", reportedSize: 21 * 1024 * 1024 });
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("up to 20 MB")));
    expect(engine.requests).toEqual([]);
  });

  test("a phone photo is saved from its largest size, with its caption as the message", async () => {
    const bot = createBot();
    telegram.sendPhoto(owner, new Uint8Array([7, 7, 7]), "What is this?");
    await settle(bot, () => engine.requests.length === 1);
    const prompt = engine.requests[0]?.prompt ?? "";
    expect(prompt).toContain("What is this?\n\n[The person sent a file");
    const saved =
      /saved as (\.eva\/scratch\/received\/photo-large-photo-\d+-[0-9a-f]{12}\.jpg)/.exec(prompt)?.[1] ?? "";
    expect(existsSync(join(vault(), saved))).toBe(true);
  });

  test("a file in the topic of a chat in a clone lands in the clone, and a gone mention gets an answer (#706)", async () => {
    const cloneFolder = join(vault(), "Projects", "2026-01-01-0000-example-app", "repos", "clone-0");
    mkdirSync(cloneFolder, { recursive: true });
    const chat = eva.sessions.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: cloneFolder,
      source: "web",
      projectId: "2026-01-01-0000-example-app",
      clone: "clone-0",
    });
    const bot = createBot();
    telegram.pressButton(owner, `o:${chat.id}`);
    await settle(bot, () => telegram.callsTo("createForumTopic").length === 1);

    telegram.sendFile(owner, "document", new Uint8Array([4, 5]), { fileName: "plan.pdf", topicId: 500 });
    await settle(bot, () => engine.requests.length === 1);
    const saved = /saved as (\.mentions\/plan-[0-9a-f]{12}\.pdf)/.exec(engine.requests[0]?.prompt ?? "")?.[1];
    expect(saved).toBeDefined();
    expect(existsSync(join(cloneFolder, saved ?? "missing"))).toBe(true);

    telegram.sendText(owner, "Read @file:Notes/Gone.md", 500);
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Gone.md does not exist")));
    expect(engine.requests).toHaveLength(1);

    // Eva may have given the clone of a closed chat to another chat, so the file must not land there.
    await settle(bot, () => !eva.sessions.isBusy(chat.id));
    eva.sessions.close(chat.id);
    telegram.sendFile(owner, "document", new Uint8Array([6]), { fileName: "late.pdf", topicId: 500 });
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Eva closed this chat")));
    expect(readdirSync(join(cloneFolder, ".mentions"))).toHaveLength(1);
  });

  test("a file in the topic of a specialist chat lands in its project's received folder (#768)", async () => {
    sandbox.write(vault(), "Projects/2026-01-01-0000-coach/AGENTS.md", "---\nstatus: active\ntype: specialist\n---\n");
    const chat = eva.sessions.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: join(vault(), "Projects", "2026-01-01-0000-coach"),
      source: "web",
      projectId: "2026-01-01-0000-coach",
    });
    const bot = createBot();
    telegram.pressButton(owner, `o:${chat.id}`);
    await settle(bot, () => telegram.callsTo("createForumTopic").length === 1);
    telegram.sendFile(owner, "document", new Uint8Array([4, 5]), { fileName: "plan.pdf", topicId: 500 });
    await settle(bot, () => engine.requests.length === 1);
    expect(engine.requests[0]?.prompt).toMatch(
      /saved as \S+[\\/]\.eva[\\/]scratch[\\/]received[\\/]2026-01-01-0000-coach[\\/]plan-[0-9a-f]{12}\.pdf\. It is temporary/,
    );
    expect(telegram.sentTexts()).not.toContain("This chat takes no files.");
  });

  test("a file for a chat whose project is gone is refused before the download (#768)", async () => {
    sandbox.write(vault(), "Projects/2026-01-01-0000-coach/AGENTS.md", "---\nstatus: active\ntype: specialist\n---\n");
    const chat = eva.sessions.createSession({
      mode: "project",
      engine: "claude-code",
      model: "opus",
      startFolder: join(vault(), "Projects", "2026-01-01-0000-coach"),
      source: "web",
      projectId: "2026-01-01-0000-coach",
    });
    const bot = createBot();
    telegram.pressButton(owner, `o:${chat.id}`);
    await settle(bot, () => telegram.callsTo("createForumTopic").length === 1);
    rmSync(join(vault(), "Projects", "2026-01-01-0000-coach"), { recursive: true, force: true });
    telegram.sendFile(owner, "document", new Uint8Array([4, 5]), { fileName: "plan.pdf", topicId: 500 });
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("The project of this chat is gone")));
    expect(telegram.callsTo("getFile")).toEqual([]);
    expect(engine.requests).toEqual([]);
  });

  test("an audio file is saved like a document", async () => {
    const bot = createBot();
    telegram.sendFile(owner, "audio", new Uint8Array([4, 5]), { fileName: "memo.mp3" });
    await settle(bot, () => engine.requests.length === 1);
    expect(engine.requests[0]?.prompt).toMatch(/saved as \.eva\/scratch\/received\/memo-[0-9a-f]{12}\.mp3/);
  });

  test("a sticker or a video note gets one sentence, and a service message gets none", async () => {
    const bot = createBot();
    telegram.sendMessageWith(owner, { sticker: { file_id: "s" }, caption: "ignored" });
    telegram.sendMessageWith(owner, { forum_topic_created: { name: "Topic" } });
    telegram.sendMessageWith(owner, { video_note: { file_id: "v" } });
    await settle(bot, () => telegram.sentTexts().length >= 2);
    expect(telegram.sentTexts()).toEqual([
      "Eva cannot read stickers yet. Your message was not sent.",
      "Eva cannot read video notes yet.",
    ]);
    expect(engine.requests).toEqual([]);
  });

  test("a shared location is kept for the scripts, and a live location moves with no new reply", async () => {
    const bot = createBot();
    telegram.sendMessageWith(owner, { location: { latitude: 37.77, longitude: -122.42, live_period: 3600 } });
    await settle(bot, () => telegram.sentTexts().length === 1);
    expect(telegram.sentTexts()[0]).toContain("while you share it");
    expect(eva.location.currentPlace()).toMatchObject({ latitude: 37.77, longitude: -122.42, source: "telegram" });
    // Eva keeps one point every 15 minutes, so the next move counts only after that.
    clock = new Date(clock.getTime() + 16 * 60_000);
    telegram.editMessageWith(owner, { location: { latitude: 37.78, longitude: -122.41, horizontal_accuracy: 12 } });
    await settle(bot, () => eva.location.currentPlace()?.latitude === 37.78);
    expect(telegram.sentTexts()).toHaveLength(1);
    expect(engine.requests).toEqual([]);
  });

  test("a new shared point counts at once, and a venue never counts", async () => {
    const bot = createBot();
    telegram.sendMessageWith(owner, { location: { latitude: 37.77, longitude: -122.42 } });
    await settle(bot, () => telegram.sentTexts().length === 1);
    telegram.sendMessageWith(owner, { venue: { title: "Cafe" }, location: { latitude: 1, longitude: 1 } });
    telegram.sendMessageWith(owner, { location: { latitude: 40.4, longitude: -3.7 } });
    await settle(bot, () => telegram.sentTexts().length === 3);
    expect(telegram.sentTexts()[1]).toBe("Eva cannot read places yet.");
    expect(eva.location.currentPlace()).toMatchObject({ latitude: 40.4, source: "telegram" });
  });

  test("a location from a stranger never counts as the person's", async () => {
    const bot = createBot();
    telegram.sendMessageWith(9999, { location: { latitude: 1, longitude: 1 } });
    telegram.editMessageWith(9999, { location: { latitude: 1, longitude: 1 } });
    // A text after the two locations: its reply shows that the bot read all three.
    telegram.sendText(9999, "hi");
    await settle(bot, () => telegram.sentTexts().length === 1);
    expect(telegram.sentTexts()[0]).toContain("This bot is private");
    expect(eva.location.currentPlace()).toBeNull();
  });

  test("a failed download gets a sentence", async () => {
    const bot = createBot();
    telegram.failNext("getFile", 400, "Bad Request: file is too big");
    telegram.sendFile(owner, "document", new Uint8Array([1]), { fileName: "a.txt" });
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("could not be downloaded")));
  });
});
