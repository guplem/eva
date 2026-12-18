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

  test("still folds a run stored with the note before #1405", () => {
    const oldNote =
      "[A scheduled run. When nothing is worth telling the person, end your answer with a line [[quiet]]: nobody gets a message. When the job of this schedule is over for good, add a line [[done]]: Eva turns the schedule off.]";
    expect(scheduledPrompt(`Check the mail.\n\n${oldNote}`)).toBe("Check the mail.");
  });
});

describe("scheduledRunNote", () => {
  test("tells a run that waits in vain for a yes to keep the draft for the person (#1405)", () => {
    expect(scheduledRunNote).toContain("When an action that needs the person's yes is refused");
    expect(scheduledRunNote).toContain("show the draft");
  });
});
