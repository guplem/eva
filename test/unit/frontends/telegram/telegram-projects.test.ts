import { describe, expect, test } from "bun:test";
import {
  createBot,
  eva,
  markupOf,
  owner,
  sandbox,
  settle,
  telegram,
  useTelegramTestbed,
  vaultPath,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

function writeProject(name: string, title: string): void {
  sandbox.write(vaultPath(), `Projects/${name}/AGENTS.md`, `---\nstatus: active\n---\n# ${title}\n`);
}

/** The callback data of the button with this text, in the last /projects answer. */
function buttonData(text: string): string {
  const markup = JSON.parse(markupOf("active")) as { inline_keyboard: { text: string; callback_data: string }[][] };
  return markup.inline_keyboard.flat().find((button) => button.text === text)?.callback_data ?? "";
}

describe("/projects", () => {
  test("each project gets a button that opens a chat in it, in a new topic", async () => {
    writeProject("2025-02-01-0900-tax-report", "Taxes");
    writeProject("2025-03-01-0900-a-project-with-a-name-that-is-far-too-long-for-a-button", "Long one");
    const bot = createBot();
    telegram.sendText(owner, "/projects");
    await settle(bot, () => telegram.sentTexts().length >= 1);
    const data = buttonData("Taxes");
    expect(data).toStartWith("j:");
    // Telegram takes at most 64 bytes of data, so the button never carries the project id.
    expect(new TextEncoder().encode(buttonData("Long one")).length).toBeLessThanOrEqual(64);

    telegram.pressButton(owner, data);
    await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("This chat continues in")));
    const chat = eva.sessions.list()[0];
    expect(chat?.projectId).toBe("2025-02-01-0900-tax-report");
    expect(telegram.callsTo("createForumTopic")).toHaveLength(1);
  });

  test("a button of a list that Eva no longer knows asks for a new list", async () => {
    const bot = createBot();
    telegram.pressButton(owner, "j:old:0");
    await settle(bot, () => telegram.sentTexts().includes("This list is old. Send /projects again."));
    expect(eva.sessions.list()).toEqual([]);
  });

  test("an unknown status names the ones that exist", async () => {
    writeProject("2025-02-01-0900-tax-report", "Taxes");
    const bot = createBot();
    telegram.sendText(owner, "/projects status:done");
    await settle(bot, () => telegram.sentTexts().length >= 1);
    expect(telegram.sentTexts()[0]).toBe(
      "There is no status “done”. Use status:active, status:paused, status:closed, status:in-use, status:current or status:any.",
    );
  });
});
