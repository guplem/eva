import { describe, expect, test } from "bun:test";
import {
  followSession,
  followSessionOf,
  onThingsChanged,
  type SessionTimers,
} from "../../../../../../src/frontends/web/client/things/things-changes.ts";

function fakeTimers(): SessionTimers & { readonly due: (() => void)[] } {
  const due: (() => void)[] = [];
  return {
    due,
    set: (run) => {
      due.push(run);
      return due.length;
    },
    clear: (id) => {
      due[(id as number) - 1] = () => undefined;
    },
  };
}

describe("the Things follow the session (#1452)", () => {
  test("while a session runs, the views read the Things again after a minute", () => {
    const timers = fakeTimers();
    let reads = 0;
    const stop = onThingsChanged(() => reads++);
    followSession(20, timers);
    expect(reads).toBe(0);
    timers.due.at(-1)?.();
    expect(reads).toBe(1);
    stop();
  });

  test("a newer read replaces the timer, and no session stops it", () => {
    const timers = fakeTimers();
    let reads = 0;
    const stop = onThingsChanged(() => reads++);
    followSession(20, timers);
    followSession(19, timers);
    for (const run of timers.due) run();
    expect(reads).toBe(1);
    followSession(18, timers);
    followSession(null, timers);
    for (const run of timers.due.slice(2)) run();
    expect(reads).toBe(1);
    stop();
  });
});

describe("followSessionOf (#1452)", () => {
  test("a view with no card leaves the timer as it is", () => {
    const timers = fakeTimers();
    let reads = 0;
    const stop = onThingsChanged(() => reads++);
    followSession(20, timers);
    followSessionOf([]);
    timers.due.at(-1)?.();
    expect(reads).toBe(1);
    stop();
  });

  test("the first card gives the minutes left, with the real timers", () => {
    let reads = 0;
    const stop = onThingsChanged(() => reads++);
    followSessionOf([{ sessionMinutesLeft: 5 }]);
    followSessionOf([{ sessionMinutesLeft: null }]);
    expect(reads).toBe(0);
    stop();
  });
});
