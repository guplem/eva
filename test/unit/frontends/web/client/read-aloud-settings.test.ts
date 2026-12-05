import { describe, expect, test } from "bun:test";
import { defaultReadAloud } from "../../../../../src/shared/read-aloud.ts";
import {
  autoReads,
  loadReadAloudSettings,
  noteSentByVoice,
  readAloudSettings,
  sentByVoice,
  setReadAloudSettings,
  subscribeReadAloudSettings,
} from "../../../../../src/frontends/web/client/read-aloud-settings.ts";

describe("autoReads", () => {
  test("never reads by itself on never, nor in a hidden page", () => {
    expect(autoReads("never", true, true)).toBe(false);
    expect(autoReads("always", true, false)).toBe(false);
  });

  test("always reads a new answer on always", () => {
    expect(autoReads("always", false, true)).toBe(true);
  });

  test("reads after a voice note only when the last message came from one", () => {
    expect(autoReads("voiceNote", true, true)).toBe(true);
    expect(autoReads("voiceNote", false, true)).toBe(false);
  });
});

describe("the settings of this page", () => {
  test("start as the defaults, take the loaded settings, and tell each listener", async () => {
    expect(readAloudSettings()).toEqual(defaultReadAloud);
    let calls = 0;
    const unsubscribe = subscribeReadAloudSettings(() => (calls += 1));
    await loadReadAloudSettings(() => Promise.resolve({ config: { readAloud: { speed: 1.5, scope: "turn" } } }));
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

  test("remember whether the last message came from a voice note", () => {
    noteSentByVoice(true);
    expect(sentByVoice()).toBe(true);
    noteSentByVoice(false);
    expect(sentByVoice()).toBe(false);
  });
});
