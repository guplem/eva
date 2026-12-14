/** Local times in Telegram texts, and the links that show no preview (#1383). */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramSender } from "../../../../src/frontends/telegram/telegram-sender.ts";
import { localTimeHtml, usageLimitHtml } from "../../../../src/frontends/telegram/telegram-times.ts";
import { describeUsageLimit, type UsageLimit } from "../../../../src/shared/usage-limit.ts";
import { FakeTelegram, parseTelegramHtml } from "../../../support/fake-telegram.ts";

const now = new Date("2026-03-10T10:00:00Z");

function limit(resetsAt: string | null): UsageLimit {
  return { kind: "usage_limit", window: "five_hour", status: "warning", usedPercent: 80, resetsAt };
}

describe("a local time", () => {
  test("holds the Unix time, the format and today's text for an older app", () => {
    expect(localTimeHtml(new Date("2026-03-10T14:00:00Z"), "t", "14:00 & on")).toBe(
      '<tg-time unix="1773151200" format="t">14:00 &amp; on</tg-time>',
    );
  });

  test("a reset today shows the time, and an older app reads today's line", () => {
    const html = usageLimitHtml(limit("2026-03-10T14:00:00Z"), now, "UTC");
    expect(html).toBe(
      'You used 80% of your 5-hour usage limit. It resets at <tg-time unix="1773151200" format="t">14:00</tg-time>.',
    );
    const parsed = parseTelegramHtml(html);
    expect(parsed.ok && parsed.text).toBe(describeUsageLimit(limit("2026-03-10T14:00:00Z"), now, "UTC"));
  });

  test("a reset on another day shows the weekday and the date", () => {
    const html = usageLimitHtml(limit("2026-03-12T14:00:00Z"), now, "UTC");
    expect(html).toContain('format="wDt">Thursday 12 March at 14:00</tg-time>');
    expect(html).toStartWith("You used 80% of your 5-hour usage limit. It resets on <tg-time");
  });

  test("a line with no reset time has no tag", () => {
    expect(usageLimitHtml(limit(null), now, "UTC")).toBe("You used 80% of your 5-hour usage limit.");
  });
});

describe("the sender", () => {
  let telegram: FakeTelegram;
  let sender: TelegramSender;

  beforeEach(() => {
    telegram = new FakeTelegram();
    sender = new TelegramSender({
      api: new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl }),
      sleep: () => Promise.resolve(),
    });
  });

  afterEach(() => {
    telegram.stop();
  });

  test("sends an HTML line quietly, with no link preview", async () => {
    const id = await sender.sendHtml(1, null, "<b>x</b>", "x", true);
    expect(id).not.toBeNull();
    const params = telegram.callsTo("sendMessage")[0]?.params;
    expect(params?.["parse_mode"]).toBe("HTML");
    expect(params?.["disable_notification"]).toBe(true);
    expect(params?.["link_preview_options"]).toEqual({ is_disabled: true });
  });

  test("sends the plain text when Telegram refuses the HTML", async () => {
    telegram.failNext("sendMessage", 400, "Bad Request: can't parse entities");
    expect(await sender.sendHtml(1, null, "<tg-time>x</tg-time>", "plain")).not.toBeNull();
    expect(telegram.sentTexts().at(-1)).toBe("plain");
  });

  test("loses nothing more when the send fails for another reason", async () => {
    telegram.failNext("sendMessage", 403, "Forbidden: bot was blocked by the user");
    expect(await sender.sendHtml(1, null, "<b>x</b>", "x")).toBeNull();
    expect(telegram.callsTo("sendMessage").length).toBe(1);
  });

  test("a plain text of the bot, such as an address, shows no link preview", async () => {
    await sender.send(1, null, "Open Eva: https://eva.example.ts.net");
    expect(telegram.callsTo("sendMessage")[0]?.params["link_preview_options"]).toEqual({ is_disabled: true });
  });
});
