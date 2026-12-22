import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AlertCenter } from "../../../../src/core/alerts/alert-center.ts";
import { homePaths } from "../../../../src/core/settings/home.ts";
import { EssentialPlaces } from "../../../../src/core/vault/essential-places.ts";
import { noVaultState } from "../../../../src/core/vault/vault-upkeep.ts";

let folder: string;
let vault: string;
let turnRuns: boolean;
let calls: string[];
/** Runs while the creation waits for the sync queue. */
let whileWaiting: () => void;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-essential-places-"));
  vault = join(folder, "vault");
  mkdirSync(join(vault, "Projects"), { recursive: true });
  turnRuns = false;
  calls = [];
  whileWaiting = () => undefined;
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function make(vaultPath: string | null = vault): { open: () => string[]; service: EssentialPlaces } {
  const alerts = new AlertCenter({ now: () => new Date("2026-10-17T10:00:00Z") });
  const step = (name: string) => () => {
    calls.push(`${name}, About me ${existsSync(join(vault, "Life", "About me.md")) ? "exists" : "is missing"}`);
    return Promise.resolve(noVaultState);
  };
  const service = new EssentialPlaces({
    vaultPath,
    paths: homePaths(join(folder, "home")),
    vault: {
      pull: step("pull"),
      save: step("save"),
      exclusive: (work) =>
        Promise.resolve().then(() => {
          whileWaiting();
          return work();
        }),
    },
    vaultTurnRunning: () => turnRuns,
    alerts,
  });
  return { open: () => alerts.openAlerts().map((alert) => alert.key), service };
}

function openUpgrade(): void {
  mkdirSync(join(vault, ".git"));
  writeFileSync(join(vault, ".git", "HEAD"), "ref: refs/heads/upgrade-v3\n");
}

describe("EssentialPlaces", () => {
  test("with no vault, or before its clone, nothing is missing and nothing is created", async () => {
    const empty = join(folder, "empty");
    mkdirSync(empty);
    for (const path of [null, empty]) {
      const { open, service } = make(path);
      expect(service.missing()).toEqual([]);
      expect(service.promptLine()).toBeNull();
      service.notice();
      expect(open()).toEqual([]);
      const refused: unknown = await service.create().catch((error: unknown) => error);
      expect(refused).toMatchObject({ code: "vault_not_found" });
    }
  });

  test("creates the places between a pull and a save, and ends the warning", async () => {
    const { open, service } = make();
    service.notice();
    expect(open()).toEqual(["vault_places"]);
    expect(service.promptLine()).toContain("Life/About me.md");
    const result = await service.create();
    expect(result.created).toContain("Life/About me.md");
    expect(result.missing).toEqual([]);
    expect(calls).toEqual(["pull, About me is missing", "save, About me exists"]);
    expect(open()).toEqual([]);
    calls = [];
    // With nothing to create, there is nothing to save.
    await service.create();
    expect(calls).toEqual(["pull, About me exists"]);
  });

  test("during a turn, the turn itself pulls and saves", async () => {
    turnRuns = true;
    const { service } = make();
    expect((await service.create()).created).toContain("Life/About me.md");
    expect(calls).toEqual([]);
  });

  test("an open vault upgrade holds the check and refuses the creation", async () => {
    const { open, service } = make();
    openUpgrade();
    expect(service.missing()).toBeNull();
    service.notice();
    expect(open()).toEqual([]);
    const refused: unknown = await service.create().catch((error: unknown) => error);
    expect(refused).toMatchObject({ code: "vault_upgrade_refused" });
    expect(calls).toEqual([]);
  });

  test("an upgrade that opens while the creation waits for the sync queue refuses it too", async () => {
    whileWaiting = openUpgrade;
    const refused: unknown = await make()
      .service.create()
      .catch((error: unknown) => error);
    expect(refused).toMatchObject({ code: "vault_upgrade_refused" });
    expect(existsSync(join(vault, "Life", "About me.md"))).toBe(false);
    expect(calls).toEqual(["pull, About me is missing"]);
  });
});
