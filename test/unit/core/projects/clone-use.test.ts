import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { listClones, type Clone, type CloneRepository } from "../../../../src/core/projects/clones.ts";
import { projectParts, softwareId, type ProjectParts } from "../../../support/project-parts.ts";
import { failureOf } from "../../../support/session-parts.ts";

let parts: ProjectParts;
let clone: Clone;
let repository: CloneRepository;
beforeEach(() => {
  parts = projectParts([]);
  mkdirSync(join(parts.projectPath, "repos", "clone-0", "example-app", ".git"), { recursive: true });
  clone = listClones(parts.projectPath)[0]!;
  repository = clone.repositories[0]!;
});
afterEach(() => parts.dispose());

test("a reservation lasts until its release", () => {
  const { use } = parts;
  expect(use.isReserved(clone)).toBe(false);
  use.reserve(clone);
  expect(use.isReserved(clone)).toBe(true);
  use.release(clone);
  expect(use.isReserved(clone)).toBe(false);
});

test("one repository takes one pull or push at a time, also after a failure", async () => {
  const { use } = parts;
  let finish = (): void => undefined;
  const first = use.oneSyncAtATime(repository, () => new Promise<void>((resolve) => (finish = resolve)));
  expect([use.isSyncing(clone), use.isSyncingFolder(clone.path)]).toEqual([true, true]);
  expect(await failureOf(use.oneSyncAtATime(repository, () => Promise.resolve()))).toContain(
    "already pulls or pushes example-app",
  );
  finish();
  await first;
  expect(await failureOf(use.oneSyncAtATime(repository, () => Promise.reject(new Error("no network"))))).toContain(
    "no network",
  );
  expect([use.isSyncing(clone), use.isSyncingFolder(clone.path)]).toEqual([false, false]);
});

test("the chats of a clone are the ones that start in its folder", () => {
  const { use, sessions } = parts;
  const chat = {
    mode: "project" as const,
    engine: "claude-code" as const,
    source: "web" as const,
    projectId: softwareId,
  };
  const inside = sessions.createSession({ ...chat, startFolder: clone.path, clone: clone.name });
  sessions.createSession({ ...chat, startFolder: parts.projectPath });
  expect(use.chatsIn(clone).map((session) => session.id)).toEqual([inside.id]);
});
