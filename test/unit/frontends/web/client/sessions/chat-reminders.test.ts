import { describe, expect, test } from "bun:test";
import {
  dateTimeValue,
  reminderChoices,
  timeFromValue,
  waitingChats,
} from "../../../../../../src/frontends/web/client/sessions/chat-reminders.ts";

const words = (now: Date): string[] => reminderChoices(now, "24h").map((choice) => `${choice.label}: ${choice.hint}`);

describe("reminderChoices (#1521)", () => {
  test("a day in the middle of the week offers each choice, with its time", () => {
    // A Thursday.
    const now = new Date(2026, 9, 22, 15, 10);
    expect(words(now)).toEqual([
      "In 30 minutes: 15:40",
      "In 3 hours: 18:10",
      "In 6 hours: 21:10",
      "Tomorrow: 23 Oct, 09:00",
      "Next Saturday: 24 Oct, 09:00",
      "Next Monday: 26 Oct, 09:00",
    ]);
    expect(reminderChoices(now, "24h").map((choice) => choice.at)).toContainEqual(new Date(2026, 9, 26, 9, 0));
  });

  test("a day that is tomorrow shows once, and the same weekday means a week later", () => {
    // Friday, Saturday and Sunday.
    expect(words(new Date(2026, 9, 23, 8, 0)).slice(3)).toEqual([
      "Tomorrow: 24 Oct, 09:00",
      "Next Monday: 26 Oct, 09:00",
    ]);
    expect(words(new Date(2026, 9, 24, 8, 0)).slice(3)).toEqual([
      "Tomorrow: 25 Oct, 09:00",
      "Next Monday: 26 Oct, 09:00",
      "Next Saturday: 31 Oct, 09:00",
    ]);
    expect(words(new Date(2026, 9, 25, 8, 0)).slice(3)).toEqual([
      "Tomorrow: 26 Oct, 09:00",
      "Next Saturday: 31 Oct, 09:00",
    ]);
  });

  test("a time after midnight shows its day", () => {
    expect(words(new Date(2026, 9, 22, 23, 45))[0]).toBe("In 30 minutes: 23 Oct, 00:15");
  });
});

describe("the date field", () => {
  test("a time goes to the field and back", () => {
    const time = new Date(2026, 0, 5, 9, 7);
    expect(dateTimeValue(time)).toBe("2026-01-05T09:07");
    expect(timeFromValue("2026-01-05T09:07")).toEqual(time);
  });

  test("an empty or half date is no time", () => {
    expect(timeFromValue("")).toBeNull();
    expect(timeFromValue("2026-13-99T09:00")).toBeNull();
  });
});

test("the chats that wait come first, the soonest at the top, and the other archived chats after", () => {
  const chat = (id: string, remindAt: string | null): { id: string; remindAt: string | null } => ({ id, remindAt });
  const parts = waitingChats([
    chat("late", "2026-10-26T07:00:00.000Z"),
    chat("plain", null),
    chat("soon", "2026-10-23T07:00:00.000Z"),
  ]);
  expect(parts.waiting.map((each) => each.id)).toEqual(["soon", "late"]);
  expect(parts.others.map((each) => each.id)).toEqual(["plain"]);
});
