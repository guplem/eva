import { describe, expect, test } from "bun:test";
import { scheduledPrompt, scheduledRunNote } from "../../../src/shared/scheduled-prompt.ts";

/** The note before a late one-off of the old schedules (#822): stored runs still start with it. */
const lateNote =
  "[This scheduled run comes late: it was due at 2026-12-06 09:00. Say so in one short sentence at the start of your answer.]";

describe("scheduledPrompt", () => {
  test("gives the schedule's own prompt without Eva's note", () => {
    expect(scheduledPrompt(`Check the mail.\n\n${scheduledRunNote}`)).toBe("Check the mail.");
  });

  test("drops the note of a late run too", () => {
    expect(scheduledPrompt(`${lateNote}\n\nCheck the mail.\n\n${scheduledRunNote}`)).toBe("Check the mail.");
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

describe("the note of Eva's work", () => {
  test("still folds a run stored with the note of the schedules (#1417)", () => {
    const scheduleNote =
      "[A scheduled run. When nothing is worth telling the person, end your answer with a line [[quiet]]: nobody gets a message. When the job of this schedule is over for good, add a line [[done]]: Eva turns the schedule off. When an action that needs the person's yes is refused, never end quiet: say what you did not do, and show the draft, such as the email, so the person can have it done with one reply.]";
    expect(scheduledPrompt(`Check the mail.\n\n${scheduleNote}`)).toBe("Check the mail.");
  });

  test("names no schedule", () => {
    expect(scheduledRunNote).not.toContain("schedule");
  });
});
