import { describe, expect, test } from "bun:test";
import {
  createBot,
  engine,
  eva,
  owner,
  sandbox,
  settle,
  startEva,
  telegram,
  untilStopped,
  useTelegramTestbed,
  vaultPath,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

/** Writes a Thing of Eva. Its id is its file name, so a test names it with one word. */
function writeWork(id: string, header = "", body = "Plan my day."): void {
  sandbox.write(
    vaultPath(),
    `.eva/Things/${id}.thing.md`,
    `---\nid: ${id}\nname: ${id}\nmodel: haiku\n${header}---\n\n${body}\n`,
  );
}

function edits(): { text: string; markup: string }[] {
  return telegram.callsTo("editMessageText").map((call) => ({
    text: String(call.params["text"]),
    markup: JSON.stringify(call.params["reply_markup"] ?? null),
  }));
}

describe("/evawork", () => {
  test("Remove asks first, and only the confirm removes the work", async () => {
    writeWork("morning");
    const bot = createBot();
    telegram.pressButton(owner, "s:morning");
    await settle(bot, () => edits().length === 1);
    expect(edits()[0]?.text).toBe("Remove morning?");
    expect(edits()[0]?.markup).toContain('"s:morning:yes"');
    expect(edits()[0]?.markup).toContain('"s:morning:no"');
    expect(eva.things.list(".eva/Things", false, "eva").things).toHaveLength(1);

    telegram.pressButton(owner, "s:morning:yes");
    await settle(bot, () => edits().length === 2);
    expect(edits()[1]?.text).toBe("Removed morning. Eva erases it in 30 days.");
    expect(eva.things.list(".eva/Things", false, "eva").things).toEqual([]);
  });

  test("a file with no stored id, or an id that is too long, shows with no Remove button", async () => {
    sandbox.write(vaultPath(), ".eva/Things/noid.thing.md", "---\nname: Without id\nmodel: haiku\n---\n\nPlan.\n");
    const longId = "x".repeat(62);
    writeWork(longId);
    writeWork("morning");
    const bot = createBot();
    telegram.sendText(owner, "/evawork");
    await settle(bot, () => telegram.sentTexts().some((text) => text.includes("Without id")));
    const sent = telegram.callsTo("sendMessage").at(-1);
    expect(String(sent?.params["text"])).toContain("• Without id, ");
    const markup = JSON.stringify(sent?.params["reply_markup"]);
    expect(markup).toContain('"s:morning"');
    expect(markup).not.toContain("path:");
    expect(markup).not.toContain(longId);
  });

  test("Keep shows the list again and removes nothing", async () => {
    writeWork("morning");
    const bot = createBot();
    telegram.pressButton(owner, "s:morning");
    await settle(bot, () => edits().length === 1);
    telegram.pressButton(owner, "s:morning:no");
    await settle(bot, () => edits().length === 2);
    expect(edits()[1]?.text).toContain("• morning, ");
    expect(edits()[1]?.markup).toContain('"s:morning"');
    expect(eva.things.list(".eva/Things", false, "eva").things).toHaveLength(1);
  });

  test("a message that Telegram no longer edits gets the question as a new message", async () => {
    writeWork("morning");
    const bot = createBot();
    telegram.failNext("editMessageText", 400, "Bad Request: message to edit not found");
    telegram.pressButton(owner, "s:morning", 42);
    await settle(bot, () => telegram.sentTexts().includes("Remove morning?"));
    expect(telegram.callsTo("sendMessage").at(-1)?.params["message_thread_id"]).toBe(42);
  });

  test("a button of work that is gone says so", async () => {
    const bot = createBot();
    telegram.pressButton(owner, "s:morning");
    await settle(bot, () => telegram.sentTexts().includes("No work morning exists."));
  });
});

describe("/stop in the topic of a Thing of Eva", () => {
  test("stops the run that works now, not the chat of the last run", async () => {
    writeWork("morning");
    startEva(untilStopped);
    const bot = createBot();
    eva.startBackgroundWork();
    await settle(bot, () => engine.requests.length === 1);
    const topic = telegram.callsTo("createForumTopic").length === 1 ? 500 : -1;
    telegram.sendText(owner, "/stop", topic);
    await settle(bot, () => telegram.sentTexts().includes("Stopping."));
    expect(telegram.sentTexts()).not.toContain("Eva is not working in this chat.");
  });
});
