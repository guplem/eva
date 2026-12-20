/** The fake Telegram refuses what the real Bot API refuses, so a test sees each refusal. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { HttpTelegramApi, TelegramError } from "../../../../src/frontends/telegram/telegram-api.ts";
import { FakeTelegram, parseTelegramHtml } from "../../../support/fake-telegram.ts";

let telegram: FakeTelegram;
let api: HttpTelegramApi;

beforeEach(() => {
  telegram = new FakeTelegram();
  api = new HttpTelegramApi({ token: telegram.token, baseUrl: telegram.baseUrl });
});

afterEach(() => {
  telegram.stop();
});

/** Telegram's description of the refusal, or "ok" when it takes the call. */
async function answer(method: string, params: Record<string, unknown>): Promise<string> {
  try {
    await api.call(method, params);
    return "ok";
  } catch (error) {
    return error instanceof TelegramError ? `${String(error.code)} ${error.description}` : String(error);
  }
}

test("the HTML check takes Telegram's tags only, nested in order", () => {
  expect(parseTelegramHtml('<b>a</b> <a href="https://e.com">x</a> &lt;&#33;')).toEqual({ ok: true, text: "a x <!" });
  expect(parseTelegramHtml('<pre><code class="language-ts">x</code></pre>').ok).toBe(true);
  expect(parseTelegramHtml("<b><i>a</b></i>").ok).toBe(false);
  expect(parseTelegramHtml("<div>a</div>").ok).toBe(false);
  expect(parseTelegramHtml("a & b").ok).toBe(false);
  expect(parseTelegramHtml("<b>a").ok).toBe(false);
  expect(parseTelegramHtml("<pre><b>a</b></pre>").ok).toBe(false);
});

test("a message is refused when its text is too long after parsing, or holds a lone surrogate", async () => {
  expect(await answer("sendMessage", { chat_id: 1, text: `<b>${"a".repeat(4096)}</b>`, parse_mode: "HTML" })).toBe(
    "ok",
  );
  expect(await answer("sendMessage", { chat_id: 1, text: "a".repeat(4097) })).toBe(
    "400 Bad Request: message is too long",
  );
  expect(await answer("sendMessage", { chat_id: 1, text: "a \uD83D" })).toBe(
    "400 Bad Request: strings must be encoded in UTF-8",
  );
  expect(await answer("sendMessage", { chat_id: 1, text: "<x>", parse_mode: "HTML" })).toStartWith(
    "400 Bad Request: can't parse entities",
  );
});

test("a button holds 1 to 64 bytes of data", async () => {
  const keyboard = (data: string): unknown => ({ inline_keyboard: [[{ text: "A", callback_data: data }]] });
  expect(await answer("sendMessage", { chat_id: 1, text: "a", reply_markup: keyboard("x".repeat(64)) })).toBe("ok");
  expect(await answer("sendMessage", { chat_id: 1, text: "a", reply_markup: keyboard("x".repeat(65)) })).toBe(
    "400 Bad Request: BUTTON_DATA_INVALID",
  );
});

test("an edit needs a known message and a change", async () => {
  const sent = await api.call<{ message_id: number }>("sendMessage", { chat_id: 1, text: "a" });
  expect(await answer("editMessageText", { chat_id: 1, message_id: sent.message_id, text: "a" })).toStartWith(
    "400 Bad Request: message is not modified",
  );
  expect(await answer("editMessageText", { chat_id: 1, message_id: sent.message_id, text: "b" })).toBe("ok");
  expect(await answer("editMessageText", { chat_id: 1, message_id: 99_999, text: "b" })).toBe(
    "400 Bad Request: message to edit not found",
  );
  expect(await answer("deleteMessage", { chat_id: 1, message_id: sent.message_id })).toBe("ok");
  expect(await answer("deleteMessage", { chat_id: 1, message_id: sent.message_id })).toBe(
    "400 Bad Request: message to delete not found",
  );
});

test("a topic must exist: opened by the bot or seen in an update, and not deleted", async () => {
  expect(await answer("sendMessage", { chat_id: 1, text: "a", message_thread_id: 9 })).toBe(
    "400 Bad Request: message thread not found",
  );
  telegram.sendText(1, "hi", 9);
  expect(await answer("sendMessage", { chat_id: 1, text: "a", message_thread_id: 9 })).toBe("ok");
  telegram.deleteTopicByPerson(9);
  expect(await answer("sendChatAction", { chat_id: 1, action: "typing", message_thread_id: 9 })).toBe(
    "400 Bad Request: message thread not found",
  );
  const topic = await api.call<{ message_thread_id: number }>("createForumTopic", { chat_id: 1, name: "A" });
  expect(await answer("sendMessage", { chat_id: 1, text: "a", message_thread_id: topic.message_thread_id })).toBe("ok");
  expect(await answer("createForumTopic", { chat_id: 1, name: "n".repeat(129) })).toBe(
    "400 Bad Request: TOPIC_NAME_INVALID",
  );
  telegram.chatWithoutTopics(2);
  expect(await answer("createForumTopic", { chat_id: 2, name: "A" })).toBe("400 Bad Request: the chat is not a forum");
});

test("the limits of commands and of a button's answer", async () => {
  expect(await answer("setMyCommands", { commands: [{ command: "Help", description: "x" }] })).toBe(
    "400 Bad Request: BOT_COMMAND_INVALID",
  );
  expect(await answer("setMyCommands", { commands: [{ command: "help", description: "" }] })).toBe(
    "400 Bad Request: BOT_COMMAND_DESCRIPTION_INVALID",
  );
  expect(await answer("answerCallbackQuery", { callback_query_id: "1", text: "x".repeat(201) })).toBe(
    "400 Bad Request: MESSAGE_TOO_LONG",
  );
});

test("a webhook, a 5xx and a moved group answer as Telegram does", async () => {
  telegram.setWebhookActive();
  expect(await answer("getUpdates", {})).toStartWith("409 Conflict");
  expect(await answer("deleteWebhook", {})).toBe("ok");
  expect(await answer("getUpdates", {})).toBe("ok");
  telegram.failNext5xx("sendMessage");
  expect(await answer("sendMessage", { chat_id: 1, text: "a" })).toBe("502 Bad Gateway");
  telegram.migrateChat(-5, -1005);
  expect(await answer("sendMessage", { chat_id: -5, text: "a" })).toBe(
    "400 Bad Request: group chat was upgraded to a supergroup chat",
  );
  const updates = await api.call<{ message?: { migrate_to_chat_id?: number } }[]>("getUpdates", {});
  expect(updates.at(-1)?.message?.migrate_to_chat_id).toBe(-1005);
});

test("a press can name a message that Telegram no longer gives", async () => {
  const sent = await api.call<{ message_id: number }>("sendMessage", {
    chat_id: 1,
    text: "a",
    reply_markup: { inline_keyboard: [[{ text: "A", callback_data: "go" }]] },
  });
  telegram.pressButton(1, "go");
  telegram.pressButton(1, "go", undefined, 1, { inaccessible: true });
  const updates = await api.call<{ callback_query?: { message: Record<string, unknown> } }[]>("getUpdates", {});
  expect(updates[0]?.callback_query?.message["message_id"]).toBe(sent.message_id);
  expect(updates[1]?.callback_query?.message).toEqual({
    chat: { id: 1, type: "private" },
    message_id: sent.message_id,
    date: 0,
  });
});

test("a call with the token of another fake is refused and not recorded, so a late call of an old test never lands here", async () => {
  const other = new FakeTelegram();
  other.stop();
  expect(other.token).not.toBe(telegram.token);
  const stale = new HttpTelegramApi({ token: other.token, baseUrl: telegram.baseUrl });
  const refused = await stale.call("sendMessage", { chat_id: 1, text: "late" }).then(
    () => "ok",
    (error: unknown) => (error instanceof TelegramError ? String(error.code) : String(error)),
  );
  expect(refused).toBe("401");
  expect(telegram.calls).toEqual([]);
});
