import { describe, expect, test } from "bun:test";
import { defaultReadAloud } from "../../../../../../src/shared/read-aloud.ts";
import {
  autoReads,
  loadReadAloudSettings,
  forgetSent,
  noteSent,
  readAloudAnswerLanguage,
  readAloudSettings,
  setReadAloudSettings,
  subscribeReadAloudSettings,
  takeSentFor,
} from "../../../../../../src/frontends/web/client/voice/read-aloud-settings.ts";

describe("autoReads", () => {
  const typed = { chatId: "chat-1", byVoice: false };
  const spoken = { chatId: "chat-1", byVoice: true };

  test("never reads by itself on never, nor in a hidden page", () => {
    expect(autoReads("never", spoken, true)).toBe(false);
    expect(autoReads("always", spoken, false)).toBe(false);
  });

  test("always reads the answer to a message of this page", () => {
    expect(autoReads("always", typed, true)).toBe(true);
  });

  test("never reads an answer to a message from another page", () => {
    expect(autoReads("always", null, true)).toBe(false);
  });

  test("reads after a voice note only when the message came from one", () => {
    expect(autoReads("voiceNote", spoken, true)).toBe(true);
    expect(autoReads("voiceNote", typed, true)).toBe(false);
  });
});

describe("takeSentFor", () => {
  test("gives the message of this page to the new answer of its chat, once", () => {
    noteSent("chat-1", true);
    expect(takeSentFor("chat-2", false)).toBeNull();
    expect(takeSentFor("chat-1", false)).toEqual({ chatId: "chat-1", byVoice: true });
    // A later answer of the chat, such as a turn from Telegram, is not an answer to this page.
    expect(takeSentFor("chat-1", false)).toBeNull();
  });

  test("forgets a message that failed to send, so no later answer takes it", () => {
    noteSent("chat-4", true);
    forgetSent();
    expect(takeSentFor("chat-4", false)).toBeNull();
  });

  test("gives the first message of a new chat, which had no id, to the first answer of a chat", () => {
    noteSent(null, false);
    expect(takeSentFor("chat-3", false)).toBeNull();
    expect(takeSentFor("chat-3", true)).toEqual({ chatId: null, byVoice: false });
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
    expect(readAloudSettings()).toMatchObject({ speed: 1.5, scope: "turn", autoRead: "voiceNote" });
    setReadAloudSettings({ ...defaultReadAloud, autoRead: "always" });
    expect(readAloudSettings().autoRead).toBe("always");
    expect(calls).toBe(2);
    unsubscribe();
  });

  test("a load that ends after a change in Settings keeps the change", async () => {
    setReadAloudSettings(defaultReadAloud);
    let answer = (_: { config: { readAloud: unknown } }): void => undefined;
    const loading = loadReadAloudSettings(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    setReadAloudSettings({ ...defaultReadAloud, speed: 2 });
    answer({ config: { readAloud: { speed: 0.75 } } });
    await loading;
    expect(readAloudSettings().speed).toBe(2);
  });

  test("a failed load keeps the settings", async () => {
    setReadAloudSettings(defaultReadAloud);
    await loadReadAloudSettings(() => Promise.reject(new Error("offline")));
    expect(readAloudSettings()).toEqual(defaultReadAloud);
  });
});
