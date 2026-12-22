import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { homePaths, saveSecrets } from "../../../../src/core/settings/home.ts";
import { isEmptyFolder, offerVaultPush } from "../../../../src/frontends/cli/setup-vault.ts";
import { answersOf, setupOptions } from "./setup-support.ts";

let home: string;
let lines: string[];
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-setup-vault-"));
  lines = [];
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

test("a missing folder counts as empty", () => {
  expect(isEmptyFolder(join(home, "missing"))).toBe(true);
  expect(isEmptyFolder(home)).toBe(true);
  writeFileSync(join(home, "note.md"), "");
  expect(isEmptyFolder(home)).toBe(false);
});

describe("offerVaultPush", () => {
  test("without a GitHub login, it asks nothing and says how to log in", async () => {
    const questions: string[] = [];
    await offerVaultPush(setupOptions(home, lines), join(home, "vault"), answersOf([], questions));
    expect(questions).toEqual([]);
    expect(lines.join("\n")).toContain("log in to GitHub");
  });

  test("a failed create asks a person for another name, and lets a script go on", async () => {
    saveSecrets(homePaths(home), { githubToken: "a-github-token" });
    const questions: string[] = [];
    await offerVaultPush(setupOptions(home, lines), join(home, "vault"), answersOf(["vault", ""], questions));
    expect(questions).toHaveLength(2);
    expect(lines.at(-1)).toContain("Type another name.");
    const script: string[] = [];
    const options = setupOptions(home, lines, { interactive: false });
    await offerVaultPush(options, join(home, "vault"), answersOf(["vault"], script));
    expect(script).toHaveLength(1);
  });
});
