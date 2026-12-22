import { describe, expect, test } from "bun:test";
import { defaultConfig } from "../../../../src/core/settings/home.ts";
import {
  createBot,
  eva,
  markupOf,
  owner,
  settle,
  startEva,
  telegram,
  useTelegramTestbed,
} from "../../../support/telegram-command-testbed.ts";

useTelegramTestbed();

const serveOff = { remoteAccess: { ...defaultConfig.remoteAccess, tailscaleServe: false } };

describe("/link with phone access off", () => {
  test("gives no terminal command, and offers a button that turns phone access on", async () => {
    startEva(undefined, {}, serveOff);
    const bot = createBot();
    telegram.sendText(owner, "/link");
    await settle(bot, () => telegram.sentTexts().length > 0);
    const text = telegram.sentTexts()[0] ?? "";
    expect(text).not.toContain("eva settings set");
    expect(text).not.toContain("eva open");
    expect(text).not.toContain("`");
    expect(text).toContain("Turn on phone access");
    expect(markupOf("Use Eva from any device")).toContain('"t:serve"');
    expect(markupOf("Use Eva from any device")).toContain('"t:serve","style":"success"');
  });

  test("the button saves the setting, and Eva restarts to start phone access", async () => {
    const restarts: string[] = [];
    startEva(undefined, { restartForUpdate: () => restarts.push("restart") }, serveOff);
    const bot = createBot();
    telegram.pressButton(owner, "t:serve");
    telegram.pressButton(owner, "t:serve");
    await settle(bot, () => restarts.length > 0 && telegram.sentTexts().length >= 2);
    await Bun.sleep(600);
    expect(eva.settings.public().config.remoteAccess.tailscaleServe).toBe(true);
    expect(telegram.sentTexts()[0]).toContain("Phone access is on.");
    expect(telegram.sentTexts()[1]).toBe("Eva restarts already.");
    // A second tap during the restart restarts nothing more.
    expect(restarts).toEqual(["restart"]);
  });

  test("a second tap while the first message is on its way restarts nothing more", async () => {
    const restarts: string[] = [];
    startEva(undefined, { restartForUpdate: () => restarts.push("restart") }, serveOff);
    const bot = createBot();
    telegram.sendDelayMs = 100;
    telegram.pressButton(owner, "t:serve");
    telegram.pressButton(owner, "t:serve");
    await settle(bot, () => restarts.length > 0 && telegram.sentTexts().length >= 2);
    await Bun.sleep(600);
    expect(telegram.sentTexts()[0]).toContain("Phone access is on.");
    expect(telegram.sentTexts()[1]).toBe("Eva restarts already.");
    expect(restarts).toEqual(["restart"]);
  });
});
