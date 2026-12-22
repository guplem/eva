import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PageKeeper } from "../../../../src/core/pages/page-keeper.ts";
import type { SessionManager } from "../../../../src/core/sessions/session-manager.ts";

let vault: string;
beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-pages-"));
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function keeperOf(vaultPath: string | null, removed: string[] = []): PageKeeper {
  const sessions = {
    list: () => [],
    get: () => ({}),
    pinPage: () => ({}),
    repinEverywhere: () => undefined,
    unpinEverywhere: (path: string) => removed.push(path),
  } as unknown as SessionManager;
  return new PageKeeper({
    vaultPath,
    now: () => new Date("2026-01-02T03:04:05Z"),
    sessions,
    projects: () => [],
    favorites: () => [],
  });
}

describe("PageKeeper", () => {
  test("refuses with vault_not_found when no vault is configured", () => {
    expect(() => keeperOf(null).save(".eva/scratch/a.html")).toThrow("Eva needs your vault");
    expect(() => keeperOf(null).places("a.html")).toThrow("Eva needs your vault");
  });

  test("saves a scratch page in .eva/pages and unpins it when it is removed", () => {
    mkdirSync(join(vault, ".eva", "scratch"), { recursive: true });
    writeFileSync(join(vault, ".eva", "scratch", "a.html"), "<p>hi</p>");
    const unpinned: string[] = [];
    const keeper = keeperOf(vault, unpinned);
    const saved = keeper.save(".eva/scratch/a.html");
    expect(existsSync(join(vault, saved.path))).toBe(true);
    expect(keeper.remove(saved.path)).toEqual({ path: saved.path });
    expect(unpinned).toEqual([saved.path]);
    expect(existsSync(join(vault, saved.path))).toBe(false);
  });
});
