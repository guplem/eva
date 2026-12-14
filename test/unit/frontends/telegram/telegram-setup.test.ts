import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramSender } from "../../../../src/frontends/telegram/telegram-sender.ts";
import {
  botDescription,
  botShortDescription,
  registerMenus,
  setUpBot,
  strangerCommands,
  type BotInfo,
} from "../../../../src/frontends/telegram/telegram-setup.ts";
import type { BotState } from "../../../../src/frontends/telegram/telegram-state.ts";
import type { Logger } from "../../../../src/shared/logger.ts";
import { FakeTelegram } from "../../../support/fake-telegram.ts";

// The bot sets itself up from code (#1383, part C).
let telegram: FakeTelegram;
let sender: TelegramSender;
let state: BotState;
let saves: number;
let logged: string[];

const logger: Logger = {
  log: (level, message, fields) => {
    logged.push(`${level}: ${message} ${JSON.stringify(fields ?? {})}`);
  },
};

beforeEach(() => {
  telegram = new FakeTelegram();
  logged = [];
  sender = new TelegramSender({
    api: new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl }),
    sleep: () => Promise.resolve(),
    logger,
  });
  state = { offset: 0, topics: {}, scheduleTopics: {}, botSetup: {} };
  saves = 0;
});

afterEach(() => {
  telegram.stop();
});

function setUp(me: BotInfo): Promise<void> {
  return setUpBot(me, {
    sender,
    state,
    saveState: () => {
      saves += 1;
    },
    logger,
  });
}

describe("topics in the private chat", () => {
  test("a new bot gets topics, a sidebar and topics that the owner opens, once", async () => {
    await setUp({ id: 7, has_topics_enabled: false });
    expect(telegram.callsTo("setMySettings")[0]?.params).toEqual({
      has_topics_enabled: true,
      allows_users_to_create_topics: true,
      has_topic_sidebar: true,
    });
    expect(telegram.bot.settings.has_topics_enabled).toBe(true);
    expect(state.botSetup?.["7"]).toContain("topics");
    expect(saves).toBeGreaterThan(0);
    // The owner turns topics off in BotFather: the next start leaves them off.
    await setUp({ id: 7, has_topics_enabled: false });
    expect(telegram.callsTo("setMySettings")).toHaveLength(1);
  });

  test("a bot with topics on already is only recorded, and a new bot id gets its own turn", async () => {
    await setUp({ id: 7, has_topics_enabled: true });
    expect(telegram.callsTo("setMySettings")).toHaveLength(0);
    expect(state.botSetup?.["7"]).toContain("topics");
    await setUp({ id: 8, has_topics_enabled: false });
    expect(telegram.callsTo("setMySettings")).toHaveLength(1);
  });

  test("an older Bot API with no topic field gets no call", async () => {
    await setUp({ id: 7 });
    expect(telegram.callsTo("setMySettings")).toHaveLength(0);
    expect(state.botSetup?.["7"] ?? []).not.toContain("topics");
  });

  test("a refusal is logged once, and the next start tries again", async () => {
    telegram.failNext("setMySettings", 400, "Bad Request: method not found");
    await setUp({ id: 7, has_topics_enabled: false });
    expect(logged.filter((line) => line.includes("setMySettings"))).toHaveLength(1);
    expect(state.botSetup?.["7"] ?? []).not.toContain("topics");
    await setUp({ id: 7, has_topics_enabled: false });
    expect(telegram.callsTo("setMySettings")).toHaveLength(2);
    expect(state.botSetup?.["7"]).toContain("topics");
  });
});

describe("the texts of the bot", () => {
  test("the description and the short description fit Telegram's limits and are set once", async () => {
    expect(botDescription.length).toBeLessThanOrEqual(512);
    expect(botShortDescription.length).toBeLessThanOrEqual(120);
    await setUp({ id: 7, has_topics_enabled: true });
    expect(telegram.bot.description).toBe(botDescription);
    expect(telegram.bot.shortDescription).toBe(botShortDescription);
    await setUp({ id: 7, has_topics_enabled: true });
    expect(telegram.callsTo("setMyDescription")).toHaveLength(1);
  });

  test("an owner's own texts stay, and only an empty one gets Eva's", async () => {
    telegram.bot.description = "My own words.";
    await setUp({ id: 7, has_topics_enabled: true });
    expect(telegram.bot.description).toBe("My own words.");
    expect(telegram.callsTo("setMyDescription")).toEqual([]);
    expect(telegram.bot.shortDescription).toBe(botShortDescription);
    expect(state.botSetup?.["7"]).toContain("descriptions");
  });

  test("a refused read sets nothing and goes again at the next start", async () => {
    telegram.failNext("getMyDescription", 400, "Bad Request: something odd");
    await setUp({ id: 7, has_topics_enabled: true });
    expect(telegram.callsTo("setMyDescription")).toEqual([]);
    expect(state.botSetup?.["7"] ?? []).not.toContain("descriptions");
    await setUp({ id: 7, has_topics_enabled: true });
    expect(telegram.bot.description).toBe(botDescription);
  });

  test("a refused text is logged and goes again at the next start", async () => {
    telegram.failNext("setMyShortDescription", 400, "Bad Request: BOT_ABOUT_INVALID");
    await setUp({ id: 7, has_topics_enabled: true });
    expect(logged.some((line) => line.includes("setMyShortDescription"))).toBe(true);
    await setUp({ id: 7, has_topics_enabled: true });
    expect(telegram.callsTo("setMyShortDescription")).toHaveLength(2);
    expect(state.botSetup?.["7"]).toContain("descriptions");
  });
});

describe("the command menus", () => {
  const all = [
    { command: "new", description: "Start a new chat" },
    { command: "help", description: "Show the commands" },
  ];

  test("the paired chat gets the whole list, and everyone else start and help", async () => {
    await registerMenus(sender, all, 4242);
    expect(telegram.bot.menus.get(JSON.stringify({ type: "chat", chat_id: 4242 }))).toEqual(all);
    expect(telegram.bot.menus.get(JSON.stringify({ type: "default" }))).toEqual(strangerCommands);
  });

  test("with no paired chat, only the short menu goes", async () => {
    await registerMenus(sender, all, null);
    expect(telegram.callsTo("setMyCommands")).toHaveLength(1);
    expect(telegram.bot.menus.get(JSON.stringify({ type: "default" }))).toEqual(strangerCommands);
  });

  test("a refused chat menu gives everyone the whole list, as before", async () => {
    telegram.failNext("setMyCommands", 400, "Bad Request: unsupported scope");
    await registerMenus(sender, all, 4242);
    expect(telegram.bot.menus.get(JSON.stringify({ type: "default" }))).toEqual(all);
    expect(telegram.callsTo("setMyCommands")).toHaveLength(2);
  });
});
