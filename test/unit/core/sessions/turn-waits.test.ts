import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chatRecord, sessionParts, type SessionParts, failureOf } from "../../../support/session-parts.ts";

const live = new AbortController().signal;
const inClone = { mode: "project" as const, clone: "clone-0", startFolder: "/vault/clone-0" };
let parts: SessionParts;
beforeEach(() => {
  parts = sessionParts();
});
afterEach(() => parts.dispose());

describe("the folder of a turn", () => {
  test("one turn holds it, and the next one waits and says so once", async () => {
    const { waits, sent } = parts;
    const release = await waits.takeFolder(chatRecord("a", inClone), live);
    const order: string[] = [];
    const second = waits.takeFolder(chatRecord("b", inClone), live).then((releaseSecond) => {
      order.push("second starts");
      releaseSecond();
    });
    await Bun.sleep(0);
    order.push("first ends");
    release();
    await second;
    expect(order).toEqual(["first ends", "second starts"]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ sessionId: "b", kind: "notice" });
    (await waits.takeFolder(chatRecord("c", inClone), live))();
  });

  test("a chat with Eva never waits, and two clones never wait for each other", async () => {
    const { waits, sent } = parts;
    await waits.takeFolder(chatRecord("a", inClone), live);
    await waits.takeFolder(chatRecord("b", { ...inClone, startFolder: "/vault/clone-1" }), live);
    await waits.takeFolder(chatRecord("c", { startFolder: "/vault/clone-0" }), live);
    expect(sent).toEqual([]);
  });

  test("a stop ends the wait with a reason", async () => {
    const { waits } = parts;
    await waits.takeFolder(chatRecord("a", inClone), live);
    const controller = new AbortController();
    const waiting = waits.takeFolder(chatRecord("b", inClone), controller.signal);
    controller.abort();
    expect(await failureOf(waiting)).toContain("waited for another chat in this clone");
    const folder = chatRecord("d", { mode: "project", startFolder: "/vault/clone-0" });
    expect(await failureOf(waits.takeFolder(folder, AbortSignal.abort()))).toContain(
      "waited for another chat of this project",
    );
  });
});

describe("a specialist that works for a chat", () => {
  const specialist = chatRecord("s", { mode: "project", reportsTo: "asking" });

  test("starts when the turn of that chat ends", async () => {
    const { waits, runtimes, events } = parts;
    runtimes.of("asking").turnRunning = true;
    let started = false;
    const waiting = waits.waitForAskingTurn(specialist, live).then(() => {
      started = true;
    });
    events.emit("other", { kind: "turn_failed", reason: "no" });
    await Bun.sleep(0);
    expect(started).toBe(false);
    events.emit("asking", { kind: "turn_failed", reason: "no" });
    await waiting;
    expect(started).toBe(true);
  });

  test("starts at once when no turn runs there, and a stop ends the wait", async () => {
    const { waits, runtimes, sent } = parts;
    await waits.waitForAskingTurn(specialist, live);
    expect(sent).toEqual([]);
    runtimes.of("asking").turnRunning = true;
    await waits.waitForAskingTurn(chatRecord("p", { ...inClone, reportsTo: "asking" }), live);
    expect(await failureOf(waits.waitForAskingTurn(specialist, AbortSignal.abort()))).toContain("waited for the chat");
  });
});
