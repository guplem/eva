import { describe, expect, test } from "bun:test";
import { lateRunNote, scheduledPrompt, scheduledRunNote } from "../../../src/shared/scheduled-prompt.ts";

describe("scheduledPrompt", () => {
  test("gives the schedule's own prompt without Eva's note", () => {
    expect(scheduledPrompt(`Check the mail.\n\n${scheduledRunNote}`)).toBe("Check the mail.");
  });

  test("drops the note of a late run too", () => {
    const late = lateRunNote("2026-12-06 09:00");
    expect(scheduledPrompt(`${late}\n\nCheck the mail.\n\n${scheduledRunNote}`)).toBe("Check the mail.");
  });

  test("keeps a prompt of many paragraphs whole", () => {
    expect(scheduledPrompt(`First.\n\nSecond.\n\n${scheduledRunNote}`)).toBe("First.\n\nSecond.");
  });

  test("is null for a message of the person", () => {
    expect(scheduledPrompt("Check the mail.")).toBeNull();
    expect(scheduledPrompt(`${scheduledRunNote} and more`)).toBeNull();
  });
});
