import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectWorkOptions } from "../../../../src/core/projects/project-work.ts";
import type { Clone } from "../../../../src/core/projects/clones.ts";
import type { SessionRecord } from "../../../../src/core/sessions/session-store.ts";
import { createGitSandbox, gitHookTimeoutMs, type GitSandbox } from "../../../support/git-sandbox.ts";
import { folderId, projectParts, softwareId, type ProjectParts } from "../../../support/project-parts.ts";
import { failureOf } from "../../../support/session-parts.ts";

let sandbox: GitSandbox;
let parts: ProjectParts;
let changes: number;
let answer: string;
let asked: number;
function start(options: Partial<ProjectWorkOptions> = {}): void {
  parts = projectParts([sandbox.remote], {
    options: {
      onClonesChanged: () => {
        changes += 1;
      },
      modelCalls: {
        ask: () => {
          asked += 1;
          return Promise.resolve({ ok: true, text: answer } as Awaited<
            ReturnType<NonNullable<ProjectWorkOptions["modelCalls"]>["ask"]>
          >);
        },
      },
      ...options,
    },
  });
}
beforeEach(() => {
  sandbox = createGitSandbox();
  changes = 0;
  asked = 0;
  answer = "FINISHED";
  start();
}, gitHookTimeoutMs);
afterEach(() => {
  parts.dispose();
  sandbox.dispose();
}, gitHookTimeoutMs);

const chatIn = async (clone: Clone, message?: string): Promise<SessionRecord> => {
  const { id } = parts.sessions.createSession({
    mode: "project",
    engine: "claude-code",
    source: "web",
    projectId: softwareId,
    startFolder: clone.path,
    clone: clone.name,
  });
  if (message !== undefined) await parts.sessions.send(id, message);
  return parts.sessions.get(id);
};
const choose = (): Promise<Clone> => parts.pool.freeOrNewClone(parts.project());

describe("the choice of a clone", () => {
  test("a clone with a finished chat is ready again, and the chat closes", async () => {
    const clone = await parts.pool.newClone(softwareId);
    expect([clone.name, changes]).toEqual(["clone-0", 1]);
    const chat = await chatIn(clone, "fix it");
    const repository = clone.repositories[0]!.path;
    sandbox.git(repository, "checkout", "-q", "-b", "fix");
    expect((await choose()).name).toBe("clone-0");
    expect(parts.sessions.get(chat.id).closed).toBe(true);
    expect(sandbox.git(repository, "branch", "--show-current")).toBe("main");
    expect(parts.use.isReserved(clone)).toBe(false);
  });

  test("an unfinished chat keeps its clone, and the model reads it once", async () => {
    answer = "NOT FINISHED";
    const clone = await parts.pool.newClone(softwareId);
    await chatIn(clone, "fix it");
    expect(await parts.pool.reuse(parts.project(), clone)).toBeNull();
    expect(await parts.pool.reuse(parts.project(), clone)).toBeNull();
    expect(asked).toBe(1);
    expect((await choose()).name).toBe("clone-1");
  });

  test("a clone with local work, a reservation or an empty chat is not free", async () => {
    const clone = await parts.pool.newClone(softwareId);
    const { pool, use } = parts;
    use.reserve(clone);
    expect(await pool.reuse(parts.project(), clone)).toBeNull();
    use.release(clone);
    writeFileSync(join(clone.path, "notes.md"), "mine\n");
    expect(await pool.reuse(parts.project(), clone)).toBeNull();
    writeFileSync(join(clone.repositories[0]!.path, "new.md"), "mine\n");
    expect(await pool.reuse(parts.project(), { ...clone, path: join(clone.path, "gone") })).toBeNull();
    expect(asked).toBe(0);
    expect(readFileSync(join(clone.path, "notes.md"), "utf8")).toBe("mine\n");
  });

  test("a clone that git cannot prepare is skipped with a log line", async () => {
    const clone = await parts.pool.newClone(softwareId);
    sandbox.git(clone.repositories[0]!.path, "remote", "set-url", "origin", join(sandbox.root, "gone.git"));
    expect(await parts.pool.reuse(parts.project(), clone)).toBeNull();
    expect(parts.logged.join("\n")).toContain("Eva could not prepare clone-0 for a new chat");
  });

  test("the choices of one project run one after the other, also after a failure", async () => {
    const order: string[] = [];
    const { pool } = parts;
    const first = pool.oneCloneChoiceAtATime(parts.project(), async () => {
      await Bun.sleep(5);
      order.push("first");
      throw new Error("no");
    });
    const second = pool.oneCloneChoiceAtATime(parts.project(), () => Promise.resolve(order.push("second")));
    expect(await failureOf(first)).toContain("no");
    await second;
    expect(order).toEqual(["first", "second"]);
  });

  test("a project folder never gets a clone", async () => {
    expect(await failureOf(parts.pool.newClone(folderId))).toContain("has no clones");
  });
});

describe("the delete of a clone", () => {
  test("takes its chats and its folder, but not while a chat works", async () => {
    const clone = await parts.pool.newClone(softwareId);
    const chat = await chatIn(clone);
    const sending = parts.sessions.send(chat.id, "hello");
    expect(await failureOf(parts.pool.deleteClone(softwareId, "clone-0"))).toContain("still working in clone-0");
    await sending;
    expect(await parts.pool.deleteClone(softwareId, "clone-0")).toEqual({ deletedChats: [chat.id] });
    expect([existsSync(clone.path), changes]).toEqual([false, 2]);
    expect(await failureOf(parts.pool.deleteClone(softwareId, "clone-0"))).toContain("has no clone clone-0");
  });

  test("takes the package cache in the background (#1159)", async () => {
    parts.dispose();
    start({ toolCacheRoot: join(sandbox.root, "caches") });
    await parts.pool.newClone(softwareId);
    await parts.pool.deleteClone(softwareId, "clone-0");
    expect(parts.background).toHaveLength(1);
    await Promise.all(parts.background);
  });
});
