import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decryptMoveOf, encryptMoveOf } from "../../../../src/core/files/secret-moves.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";

let folder: string;
let vault: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-secret-moves-"));
  vault = join(folder, "vault");
  write("Methods/Plan.md", "# Plan\n");
  write("notes.txt", "Buy milk.\n");
  write(".eva/assistant.md", "# You are Eva\n");
  write(".git/config", "[core]\n");
  write("Projects/2025-03-02-1015-example-app/repos/example-app-0/main.py", "print('hi')\n");
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function write(relativePath: string, content: string): void {
  const path = join(vault, relativePath);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
}

describe("encryptMoveOf: the new name of the Encrypt action (#1108)", () => {
  const codeOf = (action: () => unknown): string | null => {
    try {
      action();
      return null;
    } catch (error) {
      return isEvaError(error) ? error.code : "another error";
    }
  };

  test("a vault file gets the .eva-secret end, in its own folder", () => {
    expect(encryptMoveOf(vault, "notes.txt")).toEqual({ from: "notes.txt", to: "notes.txt.eva-secret" });
    expect(encryptMoveOf(vault, "Methods/Plan.md")).toEqual({
      from: "Methods/Plan.md",
      to: "Methods/Plan.md.eva-secret",
    });
  });

  test("a folder, a missing file, the vault root and a file that Eva needs plain are refused", () => {
    write("AGENTS.md", "# Rules\n");
    write(".gitignore", "repos/\n");
    expect(codeOf(() => encryptMoveOf(vault, "Methods"))).toBe("file_not_writable");
    expect(codeOf(() => encryptMoveOf(vault, ""))).toBe("file_not_writable");
    expect(codeOf(() => encryptMoveOf(vault, "missing.md"))).toBe("file_not_found");
    for (const path of ["AGENTS.md", ".gitignore", ".eva/assistant.md"])
      expect([path, codeOf(() => encryptMoveOf(vault, path))]).toEqual([path, "file_not_writable"]);
  });

  test("a file in .eva/scratch or in a clone is refused: the sync never encrypts it", () => {
    write(".eva/scratch/received/photo.png", "PNG");
    write("Scratch/passport.jpg", "JPG");
    // A password change finds no encrypted file in a root Scratch/ folder, so it would stay on the old key.
    expect(codeOf(() => encryptMoveOf(vault, "Scratch/passport.jpg"))).toBe("file_not_writable");
    expect(codeOf(() => encryptMoveOf(vault, ".eva/scratch/received/photo.png"))).toBe("file_not_writable");
    expect(codeOf(() => encryptMoveOf(vault, "Projects/2025-03-02-1015-example-app/repos/example-app-0/main.py"))).toBe(
      "file_not_writable",
    );
  });

  test("a taken new name and a name that grows too long are refused", () => {
    write("notes.txt.eva-secret", "old");
    expect(codeOf(() => encryptMoveOf(vault, "notes.txt"))).toBe("file_not_writable");
    write(`${"x".repeat(250)}.md`, "long");
    expect(codeOf(() => encryptMoveOf(vault, `${"x".repeat(250)}.md`))).toBe("file_not_writable");
  });

  test.skipIf(process.platform === "win32")("a link is refused, so its target never moves", () => {
    symlinkSync(join(vault, "notes.txt"), join(vault, "link.txt"));
    expect(codeOf(() => encryptMoveOf(vault, "link.txt"))).toBe("file_not_writable");
  });
});

describe("decryptMoveOf: the new name of the Decrypt action (#1109)", () => {
  const encrypted =
    "Encrypted by Eva. Open this file in Eva's Files page to read it.\neva-encrypted-v1 0123456789abcdef\nAAAA\n";
  const codeOf = (action: () => unknown): string | null => {
    try {
      action();
      return null;
    } catch (error) {
      return isEvaError(error) ? error.code : "another error";
    }
  };

  test("an encrypted .eva-secret file loses its end, in any letter case, in its own folder", () => {
    write("Photos/photo.jpg.eva-secret", encrypted);
    write("Photos/scan.PDF.EVA-SECRET", encrypted);
    expect(decryptMoveOf(vault, "Photos/photo.jpg.eva-secret")).toEqual({
      from: "Photos/photo.jpg.eva-secret",
      to: "Photos/photo.jpg",
    });
    expect(decryptMoveOf(vault, "Photos/scan.PDF.EVA-SECRET").to).toBe("Photos/scan.PDF");
  });

  test("a file that another pattern encrypts, a plain file and a bare end are refused", () => {
    write("notes.secrets", encrypted);
    write("plain.md.eva-secret", "plain\n");
    write(".eva-secret", encrypted);
    for (const path of ["notes.secrets", "plain.md.eva-secret", ".eva-secret", "Methods"])
      expect([path, codeOf(() => decryptMoveOf(vault, path))]).toEqual([path, "file_not_writable"]);
    expect(codeOf(() => decryptMoveOf(vault, "gone.md.eva-secret"))).toBe("file_not_found");
  });

  test("a plain env name and a taken name are refused: the vault lock checks the patterns", () => {
    // notes.txt is in the vault from beforeEach, so its .eva-secret file has a taken name.
    write("prod.env.eva-secret", encrypted);
    write("notes.txt.eva-secret", encrypted);
    for (const path of ["prod.env.eva-secret", "notes.txt.eva-secret"])
      expect([path, codeOf(() => decryptMoveOf(vault, path))]).toEqual([path, "file_not_writable"]);
  });
});

describe("decryptMoveOf: places and names that stay encrypted (review of #1109)", () => {
  const encrypted =
    "Encrypted by Eva. Open this file in Eva's Files page to read it.\neva-encrypted-v1 0123456789abcdef\nAAAA\n";
  const codeOf = (action: () => unknown): string | null => {
    try {
      action();
      return null;
    } catch (error) {
      return isEvaError(error) ? error.code : "another error";
    }
  };

  test("a file in a clone and a name that agents or git read are refused", () => {
    const clone = "Projects/2025-03-02-1015-example-app/repos/example-app-0";
    write(`${clone}/key.txt.eva-secret`, encrypted);
    write("Life/AGENTS.md.eva-secret", encrypted);
    write(".gitignore.eva-secret", encrypted);
    for (const path of [`${clone}/key.txt.eva-secret`, "Life/AGENTS.md.eva-secret", ".gitignore.eva-secret"])
      expect([path, codeOf(() => decryptMoveOf(vault, path))]).toEqual([path, "file_not_writable"]);
  });
});
