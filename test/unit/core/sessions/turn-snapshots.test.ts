import { afterEach, describe, expect, test } from "bun:test";
import type { TurnPreparer } from "../../../../src/core/sessions/turn-preparer.ts";
import { EvaError } from "../../../../src/shared/errors.ts";
import {
  chatRecord,
  plainPreparer,
  sessionParts,
  type SessionParts,
  failureOf,
} from "../../../support/session-parts.ts";

let parts: SessionParts | undefined;
function start(preparer: TurnPreparer): SessionParts {
  parts = sessionParts({ preparers: { assistant: preparer, project: preparer, specialist: preparer } });
  return parts;
}
afterEach(() => parts?.dispose());

const chat = chatRecord("a", { pendingRestore: "old" });
const keeping: TurnPreparer = { ...plainPreparer, snapshot: () => Promise.resolve(true) };

describe("a snapshot", () => {
  test("has a new id, or is null when the mode keeps none", async () => {
    const { snapshots } = start(keeping);
    expect(await snapshots.takeSnapshot(chat, keeping)).toBe("id-1");
    expect(await snapshots.takeSnapshot(chat, plainPreparer)).toBeNull();
    expect(await snapshots.takeSnapshot(chat, { ...keeping, snapshot: () => Promise.resolve(false) })).toBeNull();
  });

  test("of a refused repository says why once, until the next turn", async () => {
    const refusing: TurnPreparer = {
      ...plainPreparer,
      snapshot: () => Promise.reject(new EvaError("repository_refused", "The git data is not safe.")),
    };
    const { snapshots, kinds, logged } = start(refusing);
    expect(await snapshots.takeSnapshot(chat, refusing)).toBeNull();
    await snapshots.takeSnapshot(chat, refusing);
    expect(kinds()).toEqual(["notice"]);
    snapshots.forgetRefusal("a");
    await snapshots.takeSnapshot(chat, refusing);
    expect(kinds()).toEqual(["notice", "notice"]);
    expect(logged).toHaveLength(3);
  });

  test("that fails for another reason only logs", async () => {
    const failing: TurnPreparer = { ...plainPreparer, snapshot: () => Promise.reject(new Error("no disk")) };
    const { snapshots, kinds, logged } = start(failing);
    expect(await snapshots.takeSnapshot(chat, failing)).toBeNull();
    expect(kinds()).toEqual([]);
    expect(logged).toEqual(["warn Eva could not keep a snapshot of the files of a chat."]);
  });
});

describe("a pending restore", () => {
  test("keeps the files as they are now, brings the old ones back, and is done", async () => {
    const steps: string[] = [];
    const restoring: TurnPreparer = {
      ...plainPreparer,
      snapshot: (_, id) => Promise.resolve(steps.push(`keep ${id}`) > 0),
      restore: (_, id) => Promise.resolve(void steps.push(`restore ${id}`)),
    };
    const { snapshots, store } = start(restoring);
    store.save(chat);
    await snapshots.restorePending(chat, restoring);
    await snapshots.restorePending(chat, restoring);
    expect(steps).toEqual(["keep id-1", "restore old"]);
    expect(store.get("a")?.pendingRestore).toBeNull();
  });

  test("stays when the files could not be kept or brought back", async () => {
    const failing: TurnPreparer = { ...keeping, restore: () => Promise.reject(new Error("git failed")) };
    const { snapshots, store } = start(failing);
    store.save(chat);
    expect(await failureOf(snapshots.restorePending(chat, failing))).toContain(
      "bring back the files of this answer: git failed",
    );
    expect(
      await failureOf(snapshots.restorePending(chat, { ...plainPreparer, restore: () => Promise.resolve() })),
    ).toContain("could not keep the files as they are now");
    expect(store.get("a")?.pendingRestore).toBe("old");
  });
});

test("the mode forgets the snapshots of the chat, but those that another branch keeps", () => {
  const forgotten: (readonly string[])[] = [];
  const { snapshots } = start({
    ...plainPreparer,
    forget: (_, ids) => {
      forgotten.push(ids);
      throw new Error("a mode must not break a delete");
    },
  });
  snapshots.forgetSnapshots(
    chatRecord("a", { turns: [{ startSnapshot: "s0", endSnapshot: "e0" }, { startSnapshot: "s1" }] }),
    new Set(["e0"]),
  );
  snapshots.forgetSnapshots(chatRecord("empty"));
  expect(forgotten).toEqual([["s0", "s1"]]);
});
