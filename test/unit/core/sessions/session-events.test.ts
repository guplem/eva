import { afterEach, beforeEach, expect, test } from "bun:test";
import type { SessionEvent } from "../../../../src/shared/events.ts";
import { partsNow, secret, sessionParts, type SessionParts } from "../../../support/session-parts.ts";

let parts: SessionParts;
beforeEach(() => {
  parts = sessionParts();
});
afterEach(() => parts.dispose());

test("each event gets the next seq, the time and the chat, and no secret", () => {
  parts.events.emit("a", { kind: "notice", text: secret });
  parts.events.emit("b", { kind: "session_closed" });
  expect(parts.sent.map(({ sessionId, seq, at }) => ({ sessionId, seq, at }))).toEqual([
    { sessionId: "a", seq: 1, at: partsNow.toISOString() },
    { sessionId: "b", seq: 2, at: partsNow.toISOString() },
  ]);
  expect(JSON.stringify(parts.sent)).not.toContain(secret);
  expect(parts.events.currentSeq()).toBe(2);
});

test("a broken listener keeps the event from nobody, and logs once until it works again", () => {
  let isBroken = true;
  const later: SessionEvent[] = [];
  parts.events.subscribe(() => {
    if (isBroken) throw new Error("no page");
  });
  parts.events.subscribe((event) => later.push(event));
  parts.events.emit("a", { kind: "session_closed" });
  parts.events.emit("a", { kind: "session_closed" });
  expect(later).toHaveLength(2);
  expect(parts.logged).toEqual(["error A front end failed on a chat event."]);
  isBroken = false;
  parts.events.emit("a", { kind: "session_closed" });
  isBroken = true;
  parts.events.emit("a", { kind: "session_closed" });
  expect(parts.logged).toHaveLength(2);
});

test("a listener that left gets no event", () => {
  const events: SessionEvent[] = [];
  const leave = parts.events.subscribe((event) => events.push(event));
  leave();
  parts.events.emit("a", { kind: "session_closed" });
  expect(events).toEqual([]);
});

test("the last failure reason stays until the chat goes, with no secret", () => {
  parts.events.emit("a", { kind: "turn_failed", reason: `bad ${secret}` });
  expect(parts.events.lastFailureOf("a")).toStartWith("bad ");
  expect(parts.events.lastFailureOf("a")).not.toContain(secret);
  parts.events.forget("a");
  expect(parts.events.lastFailureOf("a")).toBeUndefined();
});
