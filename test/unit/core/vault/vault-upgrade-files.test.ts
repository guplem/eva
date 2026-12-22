import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ignoredMovesPath, upgradeFolder, VaultUpgradeFiles } from "../../../../src/core/vault/vault-upgrade-files.ts";

let root: string;
let vaultPath: string;
let files: VaultUpgradeFiles;
let answers: string[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "eva-upgrade-files-"));
  vaultPath = join(root, "vault");
  answers = [];
  files = new VaultUpgradeFiles({
    vaultPath,
    stateFolder: join(root, "state"),
    git: () => Promise.resolve({ exitCode: 0, stdout: answers.shift() ?? "", stderr: "" }),
  });
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function put(path: string, text: string): void {
  mkdirSync(dirname(join(vaultPath, path)), { recursive: true });
  writeFileSync(join(vaultPath, path), text);
}

test("the inventory lists each kind of file, without the temporary files and the clones", async () => {
  put("new.md", "hello\n");
  answers = [
    ["100644 abc 0\tNotes.md", "100644 def 0\tScratch/a.md", ""].join("\0"),
    "new.md\0Projects/2026-01-01-0000-app/repos/clone-1/a.md\0",
    "cache/\0gone.md\0",
  ];
  const { path, summary } = await files.writeInventory(2);
  expect(summary).toBe("1 tracked, 1 untracked and 2 ignored");
  expect(readFileSync(path, "utf-8").split("\n")).toEqual([
    "kind\thash\tpath",
    "tracked\tabc\tNotes.md",
    "untracked\tce013625030ba8dba906f756967f9e9ca394464a\tnew.md",
    "ignored\t-\tcache/",
    "ignored\t-\tgone.md",
    "",
  ]);
});

test("moves the ignored files back from Eva's copy, and names one that cannot go back", () => {
  put("New/a.txt", "a");
  put("New/b.txt", "b");
  put("Old/b.txt", "taken");
  mkdirSync(upgradeFolder(vaultPath), { recursive: true });
  writeFileSync(ignoredMovesPath(vaultPath, 2), "Old/a.txt\tNew/a.txt\nOld/b.txt\tNew/b.txt\n\n");
  files.keepCopies(2, "before-v2");
  rmSync(upgradeFolder(vaultPath), { recursive: true });
  expect(files.moveIgnoredBack(2, "before-v2")).toBe(
    "1 git-ignored file is back at the old place. Move these git-ignored files back by hand: New/b.txt (was Old/b.txt).",
  );
  expect(readFileSync(join(vaultPath, "Old/a.txt"), "utf-8")).toBe("a");
  expect(readFileSync(join(vaultPath, "Old/b.txt"), "utf-8")).toBe("taken");
  expect(existsSync(join(root, "state", "before-v2", "v2-ignored-moves.tsv"))).toBe(false);
});

test("with no list of the moves, the inventory names the ignored files that are gone", async () => {
  expect(files.moveIgnoredBack(2, null)).toContain("Eva has no list");
  put("here.txt", "");
  answers = ["", "", "here.txt\0gone.txt\0"];
  await files.writeInventory(2);
  expect(files.moveIgnoredBack(2, null)).toBe("These git-ignored files may need to move back: gone.txt.");
});
