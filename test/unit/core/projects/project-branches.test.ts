import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { listClones } from "../../../../src/core/projects/clones.ts";
import { ProjectBranches } from "../../../../src/core/projects/project-branches.ts";
import type { ProjectWorkOptions } from "../../../../src/core/projects/project-work.ts";
import { takeSnapshot } from "../../../../src/core/projects/clone-snapshots.ts";
import type { SessionManager } from "../../../../src/core/sessions/session-manager.ts";
import type { SessionRecord } from "../../../../src/core/sessions/session-store.ts";
import { systemProcessRunner } from "../../../../src/shared/process-runner.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import { createGitSandbox, gitEnvironment, gitHookTimeoutMs, type GitSandbox } from "../../../support/git-sandbox.ts";
import { projectParts, softwareId, type ProjectParts } from "../../../support/project-parts.ts";
import { plainPreparer, failureOf } from "../../../support/session-parts.ts";

const run = { runner: systemProcessRunner, environment: gitEnvironment };
const project = {
  ...plainPreparer,
  snapshot: async (session: SessionRecord, id: string) => {
    await takeSnapshot(session.startFolder, id, run);
    return true;
  },
};
let sandbox: GitSandbox;
let parts: ProjectParts;
let canCarry: boolean;
let chat: SessionRecord;
beforeEach(async () => {
  sandbox = createGitSandbox();
  canCarry = true;
  const engine = Object.assign(
    new FakeEngine((request, turn) => {
      // Each turn leaves one file in the clone, so a branch shows from which answer it starts.
      const repository = listClones(parts.projectPath).find((clone) => clone.path === request.startFolder)
        ?.repositories[0];
      if (repository !== undefined) writeFileSync(join(repository.path, `file-${String(turn)}.md`), "x\n");
      return FakeEngine.answer(request, `answer ${String(turn)}`);
    }),
    { carryHistory: () => canCarry },
  );
  parts = projectParts([sandbox.remote], {
    sessions: { engines: [engine], preparers: { assistant: plainPreparer, project, specialist: plainPreparer } },
  });
  const clone = await parts.pool.newClone(softwareId);
  const { id } = parts.sessions.createSession({
    mode: "project",
    engine: "claude-code",
    source: "web",
    projectId: softwareId,
    startFolder: clone.path,
    clone: clone.name,
  });
  await parts.sessions.send(id, "first");
  await parts.sessions.send(id, "second");
  chat = parts.sessions.get(id);
}, gitHookTimeoutMs);
afterEach(() => {
  parts.dispose();
  sandbox.dispose();
}, gitHookTimeoutMs);

const branches = (more: Partial<ProjectWorkOptions> = {}): ProjectBranches =>
  new ProjectBranches({ ...parts.options, ...more }, parts.pool);
const files = (session: SessionRecord): boolean[] => {
  const repository = listClones(parts.projectPath).find((clone) => clone.path === session.startFolder)?.repositories[0];
  return [1, 2].map((turn) => existsSync(join(repository?.path ?? "", `file-${String(turn)}.md`)));
};
const idle = async (sessions: SessionManager, id: string): Promise<void> => {
  while (sessions.isActive(id)) await Bun.sleep(5);
};

describe("a fork", () => {
  const firstAnswer = (): string => chat.turns[0]?.lastMessageId ?? "";

  test("in the same clone is a branch of the chat", async () => {
    const { session, notice } = await branches().fork(chat.id, firstAnswer());
    expect(session).toMatchObject({ parentId: chat.id, clone: "clone-0" });
    expect(notice).toBeNull();
  });

  test("in a new clone starts with the files of its answer", async () => {
    const { session, notice } = await branches().fork(chat.id, firstAnswer(), "snapshot-clone");
    expect(session).toMatchObject({ parentId: null, clone: "clone-1", forkedFrom: { sessionId: chat.id } });
    expect(notice).toBeNull();
    expect(files(session)).toEqual([true, false]);
    expect(await failureOf(branches().fork(chat.id, "unknown", "clean-clone"))).toContain("has no answer unknown");
  });

  test("with no history starts from a summary, or says why there is none", async () => {
    canCarry = false;
    const summarizer = { summarize: () => Promise.resolve({ ok: true as const, text: "What we did." }) };
    const summed = await branches({ summarizer }).fork(chat.id, firstAnswer(), "clean-clone");
    expect(summed.notice).toContain("starts from a summary");
    expect(summed.session).toMatchObject({ firstMessageDraft: "What we did.", continuedFrom: chat.id });
    expect(files(summed.session)).toEqual([false, false]);
    const { notice } = await branches().fork(chat.id, firstAnswer(), "clean-clone");
    expect(notice).toContain("with no history. The summary failed too: This Eva writes no summaries.");
  });

  test("of a chat in a project folder stays there", async () => {
    const { id } = parts.sessions.createSession({
      mode: "project",
      engine: "claude-code",
      source: "web",
      projectId: softwareId,
      startFolder: parts.projectPath,
    });
    expect(await failureOf(branches().fork(id, "m", "clean-clone"))).toContain("has no clones");
    expect(await failureOf(branches().retry(id, 0, "new-clone"))).toContain("has no clones");
  });
});

describe("a retry", () => {
  test("in a new clone has the files from before the turn, and runs its message again", async () => {
    const { session } = await branches().retry(chat.id, 1, "new-clone");
    expect(session.clone).toBe("clone-1");
    await idle(parts.sessions, session.id);
    expect(files(session)).toEqual([true, false]);
    expect(parts.sessions.get(session.id).turns[0]?.userText).toBe("second");
  });

  test("in the same clone is a branch of the chat", async () => {
    const { session } = await branches().retry(chat.id, 1);
    expect(session.parentId).toBe(chat.id);
    await idle(parts.sessions, session.id);
  });

  test("with a snapshot that git lost removes the new clone", async () => {
    const repository = listClones(parts.projectPath)[0]?.repositories[0]?.path ?? "";
    for (const ref of sandbox.git(repository, "for-each-ref", "--format=%(refname)", "refs/eva").split("\n"))
      sandbox.git(repository, "update-ref", "-d", ref);
    expect(await failureOf(branches().retry(chat.id, 1, "new-clone"))).not.toBe("It did not reject.");
    expect(listClones(parts.projectPath).map((clone) => clone.name)).toEqual(["clone-0"]);
  });
});
