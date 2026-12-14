/**
 * Only a text that looks like a code is a guess, so an owner who writes "hi" is never locked out.
 * A global cap stops a crowd of chats that guess together.
 */
import { describe, expect, test } from "bun:test";
import { TelegramPairing } from "../../../../src/frontends/telegram/telegram-pairing.ts";

const code = "EVA-1A2B3C4D";
const minute = 60_000;
const hint =
  "This bot is private. To pair it, send the pairing code from Settings, Connections, Telegram, on Eva's page.";
const locked = "That code is wrong again. This chat can try again in 15 minutes.";

function pairingAt(start: number): { pairing: TelegramPairing; advance: (ms: number) => void } {
  let now = start;
  return {
    pairing: new TelegramPairing({ now: () => new Date(now) }),
    advance: (ms) => {
      now += ms;
    },
  };
}

describe("a guess", () => {
  test("a text that does not look like a code gets the hint once a day, and never locks the chat", () => {
    const { pairing, advance } = pairingAt(0);
    expect(pairing.answer(1, "hi", code)).toEqual({ kind: "reply", text: hint });
    for (let message = 0; message < 8; message += 1) expect(pairing.answer(1, "hi", code)).toEqual({ kind: "silent" });
    expect(pairing.answer(2, "hi", code)).toEqual({ kind: "reply", text: hint });
    advance(24 * 60 * minute);
    expect(pairing.answer(1, "hi", code)).toEqual({ kind: "reply", text: hint });
    expect(pairing.answer(1, code, code)).toEqual({ kind: "paired" });
  });

  test("a code in any letter case, or a word after /start, counts as a guess", () => {
    const { pairing } = pairingAt(0);
    const guesses = ["eva-00000000", "EVA-1", "/start abc", "/start@eva_bot xyz"];
    for (const guess of guesses) expect(pairing.answer(1, guess, code)).toEqual({ kind: "reply", text: hint });
    expect(pairing.answer(1, "Eva-2", code)).toEqual({ kind: "reply", text: locked });
    expect(pairing.answer(1, code, code)).toEqual({ kind: "silent" });
  });

  test("wrong codes count within 15 minutes: older ones are forgotten", () => {
    const { pairing, advance } = pairingAt(0);
    for (let guess = 0; guess < 4; guess += 1) pairing.answer(1, "EVA-0", code);
    advance(16 * minute);
    for (let guess = 0; guess < 4; guess += 1) expect(pairing.answer(1, "EVA-0", code).kind).toBe("reply");
    expect(pairing.answer(1, "EVA-0", code)).toEqual({ kind: "reply", text: locked });
  });
});

describe("the global cap", () => {
  test("after 30 wrong codes from all chats in 15 minutes, the bot is silent to every chat until the window ends", () => {
    const { pairing, advance } = pairingAt(0);
    for (let chat = 1; chat <= 30; chat += 1) expect(pairing.answer(chat, "EVA-0", code).kind).toBe("reply");
    expect(pairing.answer(31, "EVA-0", code)).toEqual({ kind: "silent" });
    expect(pairing.answer(32, "hi", code)).toEqual({ kind: "silent" });
    // A guess cannot win by luck in so few tries, so the right code still pairs: a crowd must not block the owner.
    expect(pairing.answer(33, code, code)).toEqual({ kind: "paired" });
    advance(15 * minute + 1);
    expect(pairing.answer(32, "hi", code)).toEqual({ kind: "reply", text: hint });
  });
});
