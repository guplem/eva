import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  isCloneFolderFile,
  isProjectFileOfEva,
  isScratchFile,
  maxCommittedFileBytes,
  maxScannedFileBytes,
  withheldReason,
} from "../../../../src/core/vault/vault-commit-rules.ts";

const secret = `ghp_${"a1B2".repeat(9)}`;
let vault: string;

function put(path: string, content: string | Uint8Array = ""): void {
  mkdirSync(dirname(join(vault, path)), { recursive: true });
  writeFileSync(join(vault, path), content);
}

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-commit-rules-"));
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

test("withholds a secret and a file that is too large, and scans no large file", () => {
  put("Note.md", "A note.");
  put("Token.md", secret);
  put("Scan.pdf", secret.padEnd(maxScannedFileBytes + 1, "x"));
  put("Film.mp4", new Uint8Array(maxCommittedFileBytes + 1));
  expect(
    ["Note.md", "Token.md", "Scan.pdf", "Film.mp4", "Gone.md"].map((path) => withheldReason(vault, path, null)),
  ).toEqual([null, "secret", null, "too_large", null]);
});

test("the answer of the secret files comes before the other checks", () => {
  put("Token.md", secret);
  expect(withheldReason(vault, "Token.md", () => "no_vault_key")).toBe("no_vault_key");
  expect(withheldReason(vault, "Token.md", () => null)).toBe("secret");
});

test("a scratch file counts while it exists, and the old Scratch/ only in an old vault", () => {
  put(".eva/scratch/a.txt");
  put("Scratch/b.txt");
  expect(isScratchFile(vault, ".eva/scratch/a.txt", false)).toBe(true);
  // A removal still commits.
  expect(isScratchFile(vault, ".eva/scratch/gone.txt", false)).toBe(false);
  expect(isScratchFile(vault, "Scratch/b.txt", false)).toBe(false);
  expect(isScratchFile(vault, "Scratch/b.txt", true)).toBe(true);
});

test("Eva's own files of a project are the clones, the mention copies and an empty placeholder", () => {
  put("Projects/coach/.bashrc");
  put("Projects/demo/.bashrc", "mine");
  expect(isProjectFileOfEva(vault, "projects/coach/Repos/clone-0/a.ts")).toBe(true);
  expect(isProjectFileOfEva(vault, "Projects/coach/.mentions/a.md")).toBe(true);
  expect(isProjectFileOfEva(vault, "Projects/coach/.bashrc")).toBe(true);
  expect(isProjectFileOfEva(vault, "Projects/demo/.bashrc")).toBe(false);
  expect(isProjectFileOfEva(vault, "Projects/coach/Plan.md")).toBe(false);
});

test("a path below repos/ is a clone file, but a file with the name repos is the person's own", () => {
  expect(isCloneFolderFile("Projects/x/repos/clone-1/app/a.md")).toBe(true);
  expect(isCloneFolderFile("projects/x/Repos/AGENTS.md")).toBe(true);
  expect(isCloneFolderFile("Projects/x/repos")).toBe(false);
});
