import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { holdsFiles, requireVault } from "../../../../src/core/vault/vault-presence.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";

describe("requireVault", () => {
  test("gives the vault folder back", () => {
    expect(requireVault("/some/vault")).toBe("/some/vault");
  });

  test("refuses with vault_not_found when no vault is configured", () => {
    let thrown: unknown = null;
    try {
      requireVault(null);
    } catch (error) {
      thrown = error;
    }
    expect(isEvaError(thrown) && thrown.code).toBe("vault_not_found");
    expect((thrown as Error).message).toBe("Eva needs your vault. Finish the setup in Settings, on Eva's page.");
  });
});

describe("holdsFiles", () => {
  test("is true only for a folder with something in it", () => {
    const folder = mkdtempSync(join(tmpdir(), "eva-presence-"));
    try {
      expect(holdsFiles(folder)).toBe(false);
      expect(holdsFiles(join(folder, "missing"))).toBe(false);
      writeFileSync(join(folder, "note.md"), "");
      expect(holdsFiles(folder)).toBe(true);
      // A file in place of the folder holds no vault.
      expect(holdsFiles(join(folder, "note.md"))).toBe(false);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
