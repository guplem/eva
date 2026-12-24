import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runGit } from "../support/git-sandbox.ts";

/** The part of `install/uninstall.sh` that names unsaved work. `scripts/smoke-install.*` run the whole scripts in CI. */
const script = readFileSync(join(import.meta.dir, "../../install/uninstall.sh"), "utf8");
const unsavedWork = /^unsaved_work\(\) \{\n[\s\S]*?\n\}\n/m.exec(script)?.[0] ?? "";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-uninstall-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

test.skipIf(process.platform === "win32")("names each clone with work that no commit holds (#1517)", () => {
  const repository = (path: string, isChanged: boolean): string => {
    const folder = join(home, path);
    mkdirSync(folder, { recursive: true });
    runGit(folder, ["init", "-q"]);
    if (isChanged) writeFileSync(join(folder, "new.txt"), "new\n");
    return folder;
  };
  const vault = repository("vault", false);
  writeFileSync(join(vault, ".git", "info", "exclude"), "Projects/\n");
  const repos = "vault/Projects/2026-01-31-0915-example-app/repos";
  const changed = repository(`${repos}/clone-0/example app`, true);
  const dotted = repository(`${repos}/clone-0/.github`, true);
  repository(`${repos}/clone-0/clean`, false);
  // The form from before a clone held several repositories.
  const old = repository(`${repos}/old-clone`, true);
  const listed = Bun.spawnSync(["sh", "-c", `set -eu\n${unsavedWork}\nunsaved_work "$1"`, "sh", home], {
    env: { PATH: process.env["PATH"] ?? "" },
  });
  expect(listed.stdout.toString().trim().split("\n").sort()).toEqual([changed, dotted, old].sort());
});
