import { describe, expect, test } from "bun:test";
import {
  chatNamesDrawing,
  chatNamesFormOf,
  chatNamesFromForm,
  chatNamesToSend,
} from "../../../../../../src/frontends/web/client/settings/chat-names-form.ts";
import { defaultChatNameSettings } from "../../../../../../src/shared/chat-names.ts";

describe("the chat names form (#1288)", () => {
  test("a vault that chose nothing shows the state that applies", () => {
    expect(chatNamesFormOf(defaultChatNameSettings, false).enabled).toBe(false);
    expect(chatNamesFormOf({ ...defaultChatNameSettings, enabled: true }, false).enabled).toBe(true);
  });

  test("the numbers read back as saved, a number out of range is cut, and an empty field keeps the saved value", () => {
    const form = chatNamesFormOf(defaultChatNameSettings, true);
    expect(form.everyTurns).toBe("10");
    const saved = chatNamesFromForm({ ...form, everyTurns: "4", lastTurns: "-2", samplePercent: "250", sampleMax: "" });
    expect(saved).toMatchObject({ enabled: true, everyTurns: 4, lastTurns: 0, samplePercent: 100, sampleMax: 15 });
  });
});

describe("the drawing of a sample chat", () => {
  test("marks the turns that the model reads and the turns where Eva asks", () => {
    const drawing = chatNamesDrawing(defaultChatNameSettings);
    expect(drawing.turnCount).toBe(30);
    expect(drawing.asks).toEqual([1, 10, 20, 30]);
    expect(drawing.read[0]).toBe(true);
    expect(drawing.read.slice(-3)).toEqual([true, true, true]);
    expect(drawing.read.filter(Boolean)).toHaveLength(12);
    expect(drawing.summary).toBe("Eva asks after turns 1, 10, 20 and 30. At turn 30, the model reads 12 of 30 turns.");
  });

  test("with no repeat, Eva asks only after the first turn", () => {
    const drawing = chatNamesDrawing({ ...defaultChatNameSettings, everyTurns: 0 });
    expect(drawing.asks).toEqual([1]);
    expect(drawing.summary).toContain("Eva asks after turn 1.");
  });
});

describe("the chat names to save (#1288)", () => {
  const form = chatNamesFormOf(defaultChatNameSettings, false);
  const saved = chatNamesFromForm(form);

  test("a form that changed nothing sends nothing", () => {
    expect(chatNamesToSend(form, saved, { rulesChanged: false, vaultChose: false })).toBeNull();
  });

  test("new rules in a vault that chose nothing send the switch as shown, so the rules file does not turn the names on", () => {
    expect(chatNamesToSend(form, saved, { rulesChanged: true, vaultChose: false })).toMatchObject({ enabled: false });
    expect(chatNamesToSend(form, saved, { rulesChanged: true, vaultChose: true })).toBeNull();
  });

  test("a changed field sends the settings", () => {
    expect(
      chatNamesToSend({ ...form, everyTurns: "4" }, saved, { rulesChanged: false, vaultChose: true }),
    ).toMatchObject({ everyTurns: 4 });
  });
});
