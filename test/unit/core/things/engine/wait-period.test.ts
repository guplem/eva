import { describe, expect, test } from "bun:test";
import type { TimePeriod } from "../../../../../src/core/things/engine/models.ts";
import { Thing } from "../../../../../src/core/things/engine/thing.ts";
import { ZonedDate } from "../../../../../src/core/things/engine/zoned-date.ts";

// A wait of months or years counts calendar days. A step of 24 hours drifts by one hour over a clock change, and then
// reads the length of the wrong month.
const waiting = (wait: number, waitUnit: TimePeriod): Thing =>
  new Thing({ id: "t1", groupId: "g1", name: "Waits", wait, waitUnit });

const expectSameDate = (actual: ZonedDate, expected: ZonedDate): void => {
  expect(actual.zone).toBe(expected.zone);
  expect(actual.isAtSameMomentAs(expected), `${actual.toString()} is not ${expected.toString()}`).toBe(true);
};

// The Dart original runs these cases with local dates, on a machine in Europe/Madrid. The copy has no local dates,
// so they run in Europe/Madrid: each wait crosses a clock change.
describe("nextExecutionDateAfterWaitPeriod with local dates", () => {
  test("a wait of 2 months from the first hour of October ends on the same day and hour of December", () => {
    expectSameDate(
      waiting(2, "month").nextExecutionDateAfterWaitPeriod(ZonedDate.of("Europe/Madrid", 2026, 10, 1, 0, 30)),
      ZonedDate.of("Europe/Madrid", 2026, 12, 1, 0, 30),
    );
  });

  test("a wait of 3 months from the first hour of September adds the days of September, October and November", () => {
    expectSameDate(
      waiting(3, "month").nextExecutionDateAfterWaitPeriod(ZonedDate.of("Europe/Madrid", 2026, 9, 1, 0, 30)),
      ZonedDate.of("Europe/Madrid", 2026, 12, 1, 0, 30),
    );
  });

  test("a wait of 2 years with no leap day keeps the day and the hour", () => {
    expectSameDate(
      waiting(2, "year").nextExecutionDateAfterWaitPeriod(ZonedDate.of("Europe/Madrid", 2025, 10, 1, 0, 30)),
      ZonedDate.of("Europe/Madrid", 2027, 10, 1, 0, 30),
    );
  });
});

describe("nextExecutionDateAfterWaitPeriod with dates in the zone of a client", () => {
  test("a wait of 2 months from the first hour of October ends on the same day and hour of December", () => {
    expectSameDate(
      waiting(2, "month").nextExecutionDateAfterWaitPeriod(ZonedDate.of("Europe/Madrid", 2026, 10, 1, 0, 30)),
      ZonedDate.of("Europe/Madrid", 2026, 12, 1, 0, 30),
    );
  });

  test("a wait of 3 months from the first hour of October in New York ends on 1 January", () => {
    // The clocks of New York go back on 2026-11-01. A step of 24 hours then reads November in place of December.
    expectSameDate(
      waiting(3, "month").nextExecutionDateAfterWaitPeriod(ZonedDate.of("America/New_York", 2026, 10, 1, 0, 30)),
      ZonedDate.of("America/New_York", 2027, 1, 1, 0, 30),
    );
  });
});
