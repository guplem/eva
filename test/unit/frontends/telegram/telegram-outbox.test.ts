/** The order of the sends of a chat, also after a send that fails. */
import { expect, test } from "bun:test";
import { HttpTelegramApi } from "../../../../src/frontends/telegram/telegram-api.ts";
import { TelegramOutbox } from "../../../../src/frontends/telegram/telegram-outbox.ts";
import { TelegramSender } from "../../../../src/frontends/telegram/telegram-sender.ts";

test("a send that throws is logged, and the next send of the chat still goes", async () => {
  const logs: string[] = [];
  const outbox = new TelegramOutbox(
    new TelegramSender({
      // The outbox itself calls no API.
      api: new HttpTelegramApi({ token: "1:demo", baseUrl: "http://127.0.0.1:1" }),
      sleep: () => Promise.resolve(),
      logger: { log: (_level, message, details) => logs.push(`${message} ${JSON.stringify(details)}`) },
    }),
  );
  const order: string[] = [];
  const first = outbox.inOrder("chat-1", async () => {
    await Bun.sleep(5);
    order.push("first");
    throw new Error("send refused");
  });
  const second = outbox.inOrder("chat-1", () => {
    order.push("second");
    return Promise.resolve();
  });
  await Promise.all([first, second]);
  expect(order).toEqual(["first", "second"]);
  expect(logs).toHaveLength(1);
  expect(logs[0]).toContain("send refused");
});
