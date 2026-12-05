import { describe, expect, test } from "bun:test";
import { defaultReadAloud } from "../../../../../src/shared/read-aloud.ts";
import {
  autoReads,
  loadReadAloudSettings,
  lastSent,
  noteSent,
  readAloudAnswerLanguage,
  readAloudSettings,
  setReadAloudSettings,
  subscribeReadAloudSettings,
} from "../../../../../src/frontends/web/client/read-aloud-settings.ts";

describe("autoReads", () => {
  const typed = { chatId: "chat-1", byVoice: false };
  const spoken = { chatId: "chat-1", byVoice: true };

  test("never reads by itself on never, nor in a hidden page", () => {
    expect(autoReads("never", spoken, "chat-1", false, true)).toBe(false);
    expect(autoReads("always", spoken, "chat-1", false, false)).toBe(false);
  });

  test("always reads a new answer of the chat that this page sent to", () => {
    expect(autoReads("always", typed, "chat-1", false, true)).toBe(true);
  });

  test("never reads an answer to a message from another page or another chat", () => {
    expect(autoReads("always", null, "chat-1", false, true)).toBe(false);
    expect(autoReads("always", typed, "chat-2", false, true)).toBe(false);
    expect(autoReads("voiceNote", spoken, "chat-2", false, true)).toBe(false);
  });

  test("a message from the box of a new chat matches the first answer of a chat", () => {
    const fromNewChat = { chatId: null, byVoice: true };
    expect(autoReads("voiceNote", fromNewChat, "chat-3", true, true)).toBe(true);
    expect(autoReads("voiceNote", fromNewChat, "chat-3", false, true)).toBe(false);
  });

  test("reads after a voice note only when the last message came from one", () => {
    expect(autoReads("voiceNote", spoken, "chat-1", false, true)).toBe(true);
    expect(autoReads("voiceNote", typed, "chat-1", false, true)).toBe(false);
  });
});

describe("the settings of this page", () => {
  test("start as the defaults, take the loaded settings, and tell each listener", async () => {
    expect(readAloudSettings()).toEqual(defaultReadAloud);
    let calls = 0;
    const unsubscribe = subscribeReadAloudSettings(() => (calls += 1));
    await loadReadAloudSettings(() =>
      Promise.resolve({ config: { language: "Spanish", readAloud: { speed: 1.5, scope: "turn" } } }),
    );
    expect(readAloudAnswerLanguage()).toBe("Spanish");
    expect(readAloudSettings()).toMatchObject({ speed: 1.5, scope: "turn", autoRead: "never" });
    setReadAloudSettings({ ...defaultReadAloud, autoRead: "always" });
    expect(readAloudSettings().autoRead).toBe("always");
    expect(calls).toBe(2);
    unsubscribe();
  });

  test("a failed load keeps the settings", async () => {
    setReadAloudSettings(defaultReadAloud);
    await loadReadAloudSettings(() => Promise.reject(new Error("offline")));
    expect(readAloudSettings()).toEqual(defaultReadAloud);
  });

  test("remember the chat of the last message of this page, and whether it came from a voice note", () => {
    expect(lastSent()).toBeNull();
    noteSent("chat-1", true);
    expect(lastSent()).toEqual({ chatId: "chat-1", byVoice: true });
  });
});
