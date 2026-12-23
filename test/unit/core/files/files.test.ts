import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Files, type FilesOptions } from "../../../../src/core/files/files.ts";
import type { SessionRecord } from "../../../../src/core/sessions/session-store.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";

let vault: string;
beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-files-"));
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function filesOf(vaultPath: string | null, chat?: Partial<SessionRecord>): Files {
  const options: FilesOptions = {
    vaultPath,
    redact: (text) => text.replaceAll("hunter2", "[secret]"),
    chatOf: () => chat as SessionRecord,
    projects: () => [],
    encryption: {
      encryptByRename: () => Promise.resolve(),
      createEncrypted: () => Promise.resolve(),
      decryptByRename: () => Promise.resolve(),
    },
    plainOnRemote: () => Promise.resolve(null),
    checkPlainHistory: () => undefined,
  };
  return new Files(options);
}

function codeOf(work: () => unknown): string | null {
  try {
    work();
  } catch (error) {
    return isEvaError(error) ? error.code : "other";
  }
  return null;
}

describe("Files", () => {
  test("refuses each call with vault_not_found when no vault is configured", async () => {
    const files = filesOf(null);
    expect(codeOf(() => files.browse(""))).toBe("vault_not_found");
    expect(codeOf(() => files.favorites())).toBe("vault_not_found");
    expect(codeOf(() => files.receive("a.txt", new Uint8Array()))).toBe("vault_not_found");
    const failure = await files.thumbnail("a.png").then(
      () => null,
      (error: unknown) => error,
    );
    expect(isEvaError(failure) && failure.code).toBe("vault_not_found");
    expect(await files.plainHistoryOf("a.txt")).toEqual({ plain: null });
  });

  test("redacts the text of a file that it browses", () => {
    writeFileSync(join(vault, "note.md"), "the password is hunter2");
    const shown = JSON.stringify(filesOf(vault).browse("note.md"));
    expect(shown).toContain("[secret]");
    expect(shown).not.toContain("hunter2");
  });

  test("refuses a file for a closed chat", () => {
    const files = filesOf(vault, { closed: true });
    expect(codeOf(() => files.receive("a.txt", new Uint8Array([1]), "s1"))).toBe("session_closed");
  });

  test("keeps a file for an Assistant chat in the vault and answers the note", () => {
    const answer = filesOf(vault).receive("a.txt", new Uint8Array([1]));
    expect(answer.note).toContain(answer.path);
  });
});
