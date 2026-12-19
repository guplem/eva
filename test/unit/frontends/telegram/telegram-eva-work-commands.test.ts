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
  test("Remove asks first, and only the confirm removes the schedule", async () => {
    writeWork("morning");
    const bot = createBot();
    telegram.pressButton(owner, "s:morning");
    await settle(bot, () => edits().length === 1);
    expect(edits()[0]?.text).toBe("Remove morning? This cannot be undone.");
    expect(edits()[0]?.markup).toContain('"s:morning:yes"');
    expect(edits()[0]?.markup).toContain('"s:morning:no"');
    expect(eva.thingList(".eva/Things", false, "eva").things).toHaveLength(1);

    telegram.pressButton(owner, "s:morning:yes");
    await settle(bot, () => edits().length === 2);
    expect(edits()[1]?.text).toBe("Removed morning.");
    expect(eva.thingList(".eva/Things", false, "eva").things).toEqual([]);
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
    expect(eva.thingList(".eva/Things", false, "eva").things).toHaveLength(1);
  });

  test("a message that Telegram no longer edits gets the question as a new message", async () => {
    writeWork("morning");
    const bot = createBot();
    telegram.failNext("editMessageText", 400, "Bad Request: message to edit not found");
    telegram.pressButton(owner, "s:morning", 42);
    await settle(bot, () => telegram.sentTexts().includes("Remove morning? This cannot be undone."));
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
