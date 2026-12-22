import { afterEach, beforeEach, expect, test } from "bun:test";
import { createBatch } from "../../../../src/core/sessions/message-batch.ts";
import { chatRecord, partsNow, sessionParts, type SessionParts } from "../../../support/session-parts.ts";

let parts: SessionParts;
let now: Date;
beforeEach(() => {
  now = partsNow;
  parts = sessionParts({ now: () => now });
  parts.store.save(chatRecord("a"));
});
afterEach(() => parts.dispose());

test("a chat that did nothing is free, and has no runtime", () => {
  const { runtimes } = parts;
  expect(runtimes.find("a")).toBeUndefined();
  expect([runtimes.isBusy("a"), runtimes.isTurnRunning("a"), runtimes.isActive("a")]).toEqual([false, false, false]);
  expect(runtimes.waitingMessages("a")).toBe(0);
  expect(runtimes.stop("a")).toBe(false);
});

test("a gathered message makes the chat active, and it waits only behind a running turn", () => {
  const { runtimes } = parts;
  const runtime = runtimes.of("a");
  expect(runtimes.of("a")).toBe(runtime);
  runtime.pending = createBatch();
  runtime.pending.messages.push({ text: "hello", origin: "api" });
  expect(runtimes.isActive("a")).toBe(true);
  expect(runtimes.waitingMessages("a")).toBe(0);
  runtime.busy = true;
  expect(runtimes.waitingMessages("a")).toBe(1);
});

test("a stop marks the chat before it aborts the turn", () => {
  const runtime = parts.runtimes.of("a");
  const controller = new AbortController();
  runtime.controller = controller;
  let stoppedAtAbort = false;
  controller.signal.addEventListener("abort", () => {
    stoppedAtAbort = runtime.stopped;
  });
  expect(parts.runtimes.stop("a")).toBe(true);
  expect(stoppedAtAbort).toBe(true);
});

test("the last activity counts the creation, a message and the last turn", () => {
  const { runtimes } = parts;
  expect(runtimes.hadActivityWithin("a", 1)).toBe(true);
  now = new Date(partsNow.getTime() + 60_000);
  expect(runtimes.hadActivityWithin("a", 1_000)).toBe(false);
  runtimes.noteActivity("a");
  expect(runtimes.hadActivityWithin("a", 1_000)).toBe(true);
  runtimes.forget("a");
  expect(runtimes.hadActivityWithin("a", 1_000)).toBe(false);
  parts.store.save(chatRecord("a", { lastTurnAt: now.toISOString() }));
  expect(runtimes.hadActivityWithin("a", 1_000)).toBe(true);
  expect(runtimes.hadActivityWithin("gone", 1_000)).toBe(false);
});
