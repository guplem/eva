/** A chat that /projects opens is named after its project, and a second tap opens no second chat. */
import { expect, test } from "bun:test";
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

test("a double tap opens one chat, and its topic and chat carry the project's title", async () => {
  sandbox.write(vaultPath(), "Projects/2025-02-01-0900-tax-report/AGENTS.md", "---\nstatus: active\n---\n# Taxes\n");
  const bot = createBot();
  telegram.sendText(owner, "/projects");
  await settle(bot, () => telegram.sentTexts().length >= 1);
  const data = /"(j:[^"]+)"/.exec(markupOf("active"))?.[1] ?? "";
  telegram.pressButton(owner, data);
  telegram.pressButton(owner, data);
  await settle(bot, () => telegram.sentTexts().some((text) => text.startsWith("This chat continues in")));
  for (let round = 0; round < 5; round += 1) await bot.pollOnce();
  await eva.idle();
  expect(eva.sessions.list()).toHaveLength(1);
  expect(eva.sessions.list()[0]?.title).toBe("Taxes");
  expect(telegram.callsTo("createForumTopic").map((call) => call.params["name"])).toEqual(["Taxes"]);
});
