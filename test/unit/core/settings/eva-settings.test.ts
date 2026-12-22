import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EvaSettings } from "../../../../src/core/settings/eva-settings.ts";
import { defaultConfig, homePaths } from "../../../../src/core/settings/home.ts";
import { LiveSettings } from "../../../../src/core/settings/live-settings.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-settings-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

function make(): { settings: EvaSettings; live: LiveSettings; followed: string[] } {
  const paths = homePaths(home);
  const live = new LiveSettings({
    paths,
    config: { ...defaultConfig, telegram: { ...defaultConfig.telegram, allowedChatId: 7, allowedUserId: 7 } },
    secrets: { githubToken: "example-old-token" },
    redactor: new Redactor(),
    readVaultRemote: () => Promise.resolve(null),
    engines: [],
  });
  const followed: string[] = [];
  const settings = new EvaSettings({
    live,
    vaultPath: null,
    engines: [],
    facts: { paths, processEnvironment: {} },
    githubTokenSaved: async (before) => {
      await Bun.sleep(1);
      followed.push(`github, before: ${String(before)}, now: ${String(live.secrets.githubToken)}`);
    },
    lifePlacesSaved: () => followed.push("life places"),
  });
  return { settings, live, followed };
}

describe("EvaSettings", () => {
  test("a save of the GitHub token waits for what follows it, and gives the token from before", async () => {
    const { settings, followed } = make();
    expect(await settings.saveSecret("githubToken", "example-new-token")).toEqual({
      saved: true,
      restartNeeded: true,
    });
    expect(followed).toEqual(["github, before: example-old-token, now: example-new-token"]);
  });

  test("another secret tells neither GitHub nor Telegram", async () => {
    const { settings, followed } = make();
    settings.onTelegramTokenChange(() => Promise.resolve(void followed.push("telegram")));
    expect(await settings.saveSecret("claudeProviderKey", "example-key")).toEqual({ saved: true, restartNeeded: true });
    expect(followed).toEqual([]);
    expect(settings.public().secretsSet.claudeProviderKey).toBe(true);
  });

  test("a removed Telegram token forgets the chat before the bot hears of it", async () => {
    const { settings, live, followed } = make();
    const stop = settings.onTelegramTokenChange(async () => {
      await Bun.sleep(1);
      followed.push(`telegram, chat: ${String(live.config.telegram.allowedChatId)}`);
    });
    expect(await settings.saveSecret("telegramBotToken", null)).toEqual({ saved: true, restartNeeded: false });
    expect(followed).toEqual(["telegram, chat: null"]);
    stop();
    await settings.saveSecret("telegramBotToken", "example-bot-token");
    expect(followed).toHaveLength(1);
  });

  test("only a change of the life places tells Eva to check them", () => {
    const { settings, followed } = make();
    settings.update({ clock: "12h" });
    expect(followed).toEqual([]);
    expect(settings.displayFormat().clock).toBe("12h");
    settings.update({ lifePlaces: { cases: "Admin/Cases" } });
    expect(followed).toEqual(["life places"]);
  });

  test("an engine that describes no permissions is not in the list", () => {
    expect(make().settings.permissions()).toEqual([]);
  });
});
