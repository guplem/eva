import { describe, expect, test } from "bun:test";
import {
  createBot,
  engine,
  eva,
  owner,
  sandbox,
  setClock,
  settle,
  startEva,
  telegram,
  untilStopped,
  useTelegramTestbed,
  vaultPath,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

const morning = { id: "morning", name: "Morning", at: "10:45", text: "Drink water.", prompt: "Plan my day." };

function writeSchedules(schedules: unknown[]): void {
  sandbox.write(vaultPath(), ".eva/schedules.json", JSON.stringify({ version: 1, schedules }));
}

function edits(): { text: string; markup: string }[] {
  return telegram.callsTo("editMessageText").map((call) => ({
    text: String(call.params["text"]),
    markup: JSON.stringify(call.params["reply_markup"] ?? null),
  }));
}

describe("/schedules", () => {
  test("Remove asks first, and only the confirm removes the schedule", async () => {
    writeSchedules([morning]);
    const bot = createBot();
    telegram.pressButton(owner, "s:morning");
    await settle(bot, () => edits().length === 1);
    expect(edits()[0]?.text).toBe("Remove Morning? This cannot be undone.");
    expect(edits()[0]?.markup).toContain('"s:morning:yes"');
    expect(edits()[0]?.markup).toContain('"s:morning:no"');
    expect(eva.schedules?.list().schedules).toHaveLength(1);

    telegram.pressButton(owner, "s:morning:yes");
    await settle(bot, () => edits().length === 2);
    expect(edits()[1]?.text).toBe("Removed the schedule Morning.");
    expect(eva.schedules?.list().schedules).toEqual([]);
  });

  test("Keep shows the list again and removes nothing", async () => {
    writeSchedules([morning]);
    const bot = createBot();
    telegram.pressButton(owner, "s:morning");
    await settle(bot, () => edits().length === 1);
    telegram.pressButton(owner, "s:morning:no");
    await settle(bot, () => edits().length === 2);
    expect(edits()[1]?.text).toContain("• Morning (morning)");
    expect(edits()[1]?.markup).toContain('"s:morning"');
    expect(eva.schedules?.list().schedules).toHaveLength(1);
  });

  test("a message that Telegram no longer edits gets the question as a new message", async () => {
    writeSchedules([morning]);
    const bot = createBot();
    telegram.failNext("editMessageText", 400, "Bad Request: message to edit not found");
    telegram.pressButton(owner, "s:morning", 42);
    await settle(bot, () => telegram.sentTexts().includes("Remove Morning? This cannot be undone."));
    expect(telegram.callsTo("sendMessage").at(-1)?.params["message_thread_id"]).toBe(42);
  });

  test("a button of a schedule that is gone says so", async () => {
    writeSchedules([]);
    const bot = createBot();
    telegram.pressButton(owner, "s:morning");
    await settle(bot, () => telegram.sentTexts().includes("No schedule morning exists."));
  });
});

describe("/stop in a schedule's topic", () => {
  test("stops the run that works now, not the chat of the last firing", async () => {
    writeSchedules([morning]);
    startEva(untilStopped);
    const bot = createBot();
    await eva.schedules?.tick();
    setClock(new Date("2026-10-14T10:45:00Z"));
    void eva.schedules?.tick();
    await settle(bot, () => engine.requests.length === 1);
    const topic = telegram.callsTo("createForumTopic").length === 1 ? 500 : -1;
    telegram.sendText(owner, "/stop", topic);
    await settle(bot, () => telegram.sentTexts().includes("Stopping."));
    expect(telegram.sentTexts()).not.toContain("Eva is not working in this chat.");
  });
});
