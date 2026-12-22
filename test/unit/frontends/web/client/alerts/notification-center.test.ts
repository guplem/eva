import { describe, expect, test } from "bun:test";
import type { HistoryEntry } from "../../../../../../src/core/alerts/notification-history.ts";
import {
  dayLabel,
  historyGroups,
  problemGroups,
  snoozeEnd,
  snoozeLabel,
  startTab,
  updateEntries,
  timeLabel,
  withPendingReads,
} from "../../../../../../src/frontends/web/client/alerts/notification-center.ts";

// Local times, so the test passes in any time zone.
const now = new Date(2026, 9, 25, 15, 30);
const at = (day: number, hour: number): string => new Date(2026, 9, day, hour, 5).toISOString();

function entry(seq: number, level: HistoryEntry["level"], day: number, read = false): HistoryEntry {
  return { seq, key: `k${String(seq)}`, level, message: `m${String(seq)}`, at: at(day, 9), read };
}

describe("dayLabel and timeLabel", () => {
  test("names today and yesterday, and dates older days", () => {
    expect(dayLabel(at(25, 9), now)).toBe("Today");
    expect(dayLabel(at(24, 23), now)).toBe("Yesterday");
    expect(dayLabel(at(20, 9), now)).toBe("Tue 20 Oct");
  });

  test("gives the hour and minute, and a weekday for an older day", () => {
    expect(timeLabel(at(25, 9), now)).toBe("09:05");
    expect(timeLabel(at(24, 18), now)).toBe("Yesterday, 18:05");
    expect(timeLabel(at(20, 7), now)).toBe("Tue 20 Oct, 07:05");
    expect(timeLabel(at(24, 18), now, "12h")).toBe("Yesterday, 6:05 PM");
  });
});

describe("historyGroups", () => {
  const entries = [entry(1, "warn", 20, true), entry(2, "resolved", 24), entry(3, "news", 25), entry(4, "error", 25)];

  test("lists the newest first, grouped by day", () => {
    expect(historyGroups(entries, now).map((group) => [group.day, group.entries.map((kept) => kept.seq)])).toEqual([
      ["Today", [4, 3]],
      ["Yesterday", [2]],
      ["Tue 20 Oct", [1]],
    ]);
  });
});

describe("updateEntries (#1315)", () => {
  const of = (key: string, seq: number, level: HistoryEntry["level"]): HistoryEntry => ({
    ...entry(seq, level, 25),
    key,
  });

  test("keeps news, solved lines and one-off warnings", () => {
    const entries = [of("update", 1, "news"), of("unclean_exit", 2, "warn"), of("vault_sync", 3, "resolved")];
    expect(updateEntries(entries, new Set()).map((kept) => kept.seq)).toEqual([1, 2, 3]);
  });

  test("leaves the entries of an open problem to the Problems tab", () => {
    const entries = [of("vault_sync", 1, "warn"), of("vault_sync", 2, "resolved"), of("vault_sync", 3, "error")];
    expect(updateEntries(entries, new Set(["vault_sync"]))).toEqual([]);
  });

  test("folds the start and the rise of an ended problem into its solved entry", () => {
    const entries = [
      of("vault_sync", 1, "warn"),
      of("vault_sync", 2, "error"),
      of("vault_sync", 3, "resolved"),
      of("vault_sync", 4, "warn"),
    ];
    // A start after the last solved entry is no longer open: it ended with no solved line, so it stays.
    expect(updateEntries(entries, new Set()).map((kept) => kept.seq)).toEqual([3, 4]);
  });
});

describe("problemGroups (#1315)", () => {
  test("a problem that the person snoozed or dismissed waits apart, and the others need the person", () => {
    const problems = [
      { key: "a", hidden: false },
      { key: "b", hidden: true, snoozedUntil: "2026-10-26T09:00:00.000Z" },
      { key: "c", hidden: true },
      { key: "machine:laptop:windows_search", hidden: false },
      // An older Eva sends no mark: its problem needs the person.
      { key: "d" },
    ];
    const groups = problemGroups(problems);
    expect(groups.needs.map((problem) => problem.key)).toEqual(["a", "machine:laptop:windows_search", "d"]);
    expect(groups.setAside.map((problem) => problem.key)).toEqual(["b", "c"]);
  });
});

describe("startTab (#1315)", () => {
  test("opens on Problems when something needs the person, else on Updates", () => {
    expect(startTab({ needs: 1, steps: 0, offline: false })).toBe("problems");
    expect(startTab({ needs: 0, steps: 1, offline: false })).toBe("problems");
    expect(startTab({ needs: 0, steps: 0, offline: true })).toBe("problems");
    expect(startTab({ needs: 0, steps: 0, offline: false })).toBe("updates");
  });
});

describe("snoozeEnd (#1315)", () => {
  test("is 09:00 tomorrow, on the clock of the device", () => {
    expect(snoozeEnd(new Date(2026, 9, 25, 15, 30))).toBe(new Date(2026, 9, 26, 9, 0).toISOString());
    expect(snoozeEnd(new Date(2026, 9, 31, 23, 59))).toBe(new Date(2026, 10, 1, 9, 0).toISOString());
  });

  test("says when a snoozed problem comes back", () => {
    expect(snoozeLabel(new Date(2026, 9, 26, 9, 0).toISOString(), now, "24h")).toBe("Back tomorrow at 09:00");
    expect(snoozeLabel(new Date(2026, 9, 25, 18, 0).toISOString(), now, "24h")).toBe("Back today at 18:00");
    expect(snoozeLabel(new Date(2026, 9, 28, 9, 0).toISOString(), now, "24h")).toBe("Back on Wed 28 Oct at 09:00");
  });
});

describe("withPendingReads", () => {
  test("keeps the reads that Eva has not answered yet, so a poll does not undo them", () => {
    const entries = [entry(1, "news", 25), entry(2, "warn", 25), entry(3, "news", 25)];
    const kept = withPendingReads(entries, { seqs: new Set([1]), keys: new Set(["k2"]), all: false });
    expect(kept.map((kept) => kept.read)).toEqual([true, true, false]);
    expect(withPendingReads(entries, { seqs: new Set(), keys: new Set(), all: true }).every((e) => e.read)).toBe(true);
    expect(withPendingReads(entries, { seqs: new Set(), keys: new Set(), all: false })).toEqual(entries);
  });
});
