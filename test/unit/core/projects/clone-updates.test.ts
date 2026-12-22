import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { CloneUpdates } from "../../../../src/core/projects/clone-updates.ts";
import type { Clone } from "../../../../src/core/projects/clones.ts";
import type { ProjectWorkOptions } from "../../../../src/core/projects/project-work.ts";
import { createGitSandbox, gitHookTimeoutMs, type GitSandbox } from "../../../support/git-sandbox.ts";
import { projectParts, softwareId, type ProjectParts } from "../../../support/project-parts.ts";
import { failureOf } from "../../../support/session-parts.ts";

let sandbox: GitSandbox;
let parts: ProjectParts;
let updates: CloneUpdates;
let clone: Clone;
let name: string;
beforeEach(async () => {
  sandbox = createGitSandbox();
  parts = projectParts([sandbox.remote]);
  updates = new CloneUpdates(parts.options, parts.use);
  clone = await parts.pool.newClone(softwareId);
  name = clone.repositories[0]!.name;
}, gitHookTimeoutMs);
afterEach(() => {
  parts.dispose();
  sandbox.dispose();
}, gitHookTimeoutMs);

function commitElsewhere(): void {
  const other = sandbox.clone("other");
  sandbox.write(other, "new.md", "from elsewhere\n");
  sandbox.git(other, "add", "-A");
  sandbox.git(other, "commit", "-q", "-m", "add new.md");
  sandbox.git(other, "push", "-q", "origin", "main");
}
const withAnswer = (result: object): CloneUpdates =>
  new CloneUpdates(
    {
      ...parts.options,
      modelCalls: { ask: () => Promise.resolve(result) } as unknown as ProjectWorkOptions["modelCalls"] & object,
    },
    parts.use,
  );

test("a fetch shows what is behind, and a pull brings it", async () => {
  commitElsewhere();
  expect((await updates.clones(softwareId))[0]?.repositories[0]).toMatchObject({ name, branch: "main", behind: 0 });
  const fetched = await updates.fetchClones(softwareId);
  expect(fetched).toMatchObject({ problems: [], clones: [{ repositories: [{ behind: 1 }] }] });
  expect(await updates.pullClones(softwareId)).toMatchObject({
    problems: [],
    clones: [{ repositories: [{ behind: 0 }] }],
  });
  await updates.pullClone(softwareId, "clone-0", name);
});

test("a remote that is gone is a problem of its own repository", async () => {
  sandbox.git(clone.repositories[0]!.path, "remote", "set-url", "origin", join(sandbox.root, "gone.git"));
  const { problems } = await updates.fetchClones(softwareId);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toStartWith(`clone-0/${name}: `);
});

test("a chat that works in the clone blocks its git", async () => {
  commitElsewhere();
  await updates.fetchClones(softwareId);
  parts.use.reserve(clone);
  expect((await updates.pullClones(softwareId)).problems).toEqual([
    "Eva is working in clone-0. Try again when she finishes.",
  ]);
  expect(await failureOf(updates.pushClone(softwareId, "clone-0", name, ""))).toContain("Eva is working in clone-0");
  expect(await failureOf(updates.pullClone(softwareId, "clone-9", name))).toContain("has no clone clone-9");
  expect(await failureOf(updates.pullClone(softwareId, "clone-0", "other"))).toContain("has no repository other");
});

describe("a push", () => {
  const lastSubject = (): string => sandbox.git(sandbox.remote, "log", "-1", "--format=%B", "main");
  beforeEach(() => sandbox.write(clone.repositories[0]!.path, "AGENTS.md", "# Changed\n"));

  test("takes the note of the person", async () => {
    expect(await updates.pushClone(softwareId, "clone-0", name, " my note ")).toEqual({ message: "my note" });
    expect(lastSubject()).toBe("my note");
  });

  test("with no note takes a clean message of the model", async () => {
    const text = '```\nSubject: "Change the title"\n\nIt was wrong.\n```';
    const { message } = await withAnswer({ ok: true, text }).pushClone(softwareId, "clone-0", name, "");
    expect(message).toBe("Change the title\n\nIt was wrong.");
    expect(lastSubject()).toBe(message);
  });

  test("takes a plain message when no model answers", async () => {
    const { message } = await withAnswer({ ok: false, reason: "no login" }).pushClone(softwareId, "clone-0", name, "");
    expect(message).toContain("AGENTS.md");
    expect(parts.logged).toContain("warn A commit message failed: no login");
    sandbox.write(clone.repositories[0]!.path, "AGENTS.md", "# Again\n");
    expect((await withAnswer({ ok: true, text: "``` ```" }).pushClone(softwareId, "clone-0", name, "")).message).toBe(
      message,
    );
  });
});

test("the git state for a summary names each repository, and is null with none", async () => {
  expect(await updates.gitState(clone.path)).toStartWith(`Repository ${name}:\n`);
  expect(await updates.gitState(parts.projectPath)).toBeNull();
});
