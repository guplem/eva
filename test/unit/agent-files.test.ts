/**
 * Tests for the agent instruction files of this repository. CI runs them, because a cloud
 * agent commits with no git hooks, so the `no-claude-md` hook in `lefthook.yml` never sees its commits.
 */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));

function trackedFiles(): string[] {
  const result = Bun.spawnSync(["git", "ls-files"], { cwd: root });
  return result.stdout
    .toString()
    .split("\n")
    .filter((path) => path !== "");
}

describe("agent instruction files", () => {
  test("no CLAUDE.md exists, because one hides every AGENTS.md from Claude Code", () => {
    expect(trackedFiles().filter((path) => path === "CLAUDE.md" || path.endsWith("/CLAUDE.md"))).toEqual([]);
  });

  test("the root AGENTS.md names each folder that has its own rules, so an agent finds them", async () => {
    const text = await Bun.file(join(root, "AGENTS.md")).text();
    const list = /^- These folders have their own `AGENTS\.md`: (.*)$/m.exec(text)?.[1] ?? "";
    const named = [...list.matchAll(/`([^`]+\/)`/g)].map((match) => match[1]);
    // The files in `templates/` are for a vault or a widget, not for the agents of this repository.
    const withRules = trackedFiles()
      .filter((path) => path.endsWith("/AGENTS.md") && !path.startsWith("templates/"))
      .map((path) => path.slice(0, -"AGENTS.md".length));
    expect(named.toSorted()).toEqual(withRules.toSorted());
  });
});
