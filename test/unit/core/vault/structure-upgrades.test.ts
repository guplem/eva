import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AlertCenter } from "../../../../src/core/alerts/alert-center.ts";
import { StructureUpgrades, type StructureUpgradesOptions } from "../../../../src/core/vault/structure-upgrades.ts";
import {
  newestStructureVersion,
  readStructureNotices,
  writeVaultStructure,
} from "../../../../src/core/vault/vault-structure.ts";

let folder: string;
let vault: string;
let stateFile: string;
let hub: boolean;
let calls: string[];

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-structure-upgrades-"));
  vault = join(folder, "vault");
  mkdirSync(join(vault, ".eva"), { recursive: true });
  stateFile = join(folder, "vault-structure.json");
  hub = true;
  calls = [];
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function make(change: Partial<StructureUpgradesOptions> = {}): {
  sent: string[];
  open: () => string[];
  service: StructureUpgrades;
} {
  const alerts = new AlertCenter({ now: () => new Date("2026-10-17T10:00:00Z") });
  const sent: string[] = [];
  alerts.onAlert((alert) => {
    sent.push(alert.key);
  });
  const service = new StructureUpgrades({
    upgrade: {
      run: (action) => {
        calls.push(action);
        if (action === "drop") return Promise.reject(new Error("refused"));
        writeVaultStructure(vault, action === "undo" ? 2 : newestStructureVersion);
        return Promise.resolve("report");
      },
    },
    vaultPath: vault,
    stateFile,
    isHub: () => hub,
    alerts,
    logger: { log: (level, message) => calls.push(`${level}: ${message}`) },
    reportSyncState: () => calls.push("sync state"),
    noticePlaces: () => calls.push(`places, ${String(alerts.openAlerts().length)} open`),
    ...change,
  });
  return { sent, open: () => alerts.openAlerts().map((alert) => alert.key), service };
}

describe("StructureUpgrades", () => {
  test("with no vault there is no version, no warning and no upgrade", async () => {
    const { open, service } = make({ vaultPath: null, upgrade: null });
    expect(service.view()).toBeNull();
    service.report();
    expect(open()).toEqual([]);
    expect(service.markRead()).toBe(false);
    expect(service.takePromptLine()).toBeNull();
    const refused: unknown = await service.run("start").catch((error: unknown) => error);
    expect(refused).toMatchObject({ code: "vault_not_found" });
    expect(calls).toEqual([]);
  });

  test("the phone hears of a version once, and a restart opens the warning unsent", () => {
    const first = make();
    first.service.report();
    first.service.report();
    expect(first.sent).toEqual(["vault_structure"]);
    const second = make();
    second.service.report();
    expect(second.sent).toEqual([]);
    expect(second.open()).toEqual(["vault_structure"]);
  });

  test("a read warning stays gone for its version", () => {
    const { open, service } = make();
    expect(service.markRead()).toBe(false);
    service.report();
    expect(service.markRead()).toBe(true);
    service.report();
    expect(open()).toEqual([]);
    expect(readStructureNotices(stateFile).read).toBe(newestStructureVersion);
  });

  test("the prompt line comes once, after the alert", () => {
    const { service } = make();
    expect(service.takePromptLine()).toBeNull();
    service.report();
    expect(service.takePromptLine()).toContain(String(newestStructureVersion));
    expect(service.takePromptLine()).toBeNull();
  });

  test("a satellite shows the version, but no warning and no prompt line", () => {
    const { open, service } = make();
    service.report();
    hub = false;
    expect(service.view()).toMatchObject({ current: 2, available: newestStructureVersion, canUpgrade: false });
    expect(service.takePromptLine()).toBeNull();
    service.report();
    expect(open()).toEqual([]);
  });

  test("a state file that Eva cannot write keeps the warning, unsent, and gives no prompt line", () => {
    mkdirSync(stateFile);
    const { sent, open, service } = make();
    service.report();
    expect(sent).toEqual([]);
    expect(open()).toEqual(["vault_structure"]);
    expect(service.takePromptLine()).toBeNull();
    expect(service.markRead()).toBe(true);
    expect(calls).toEqual([
      "warn: Eva could not record the vault structure notice.",
      "warn: Eva could not record that the vault structure warning is read.",
    ]);
  });

  test("each step shows the sync state, then the warning, then the places, also when it fails", async () => {
    const { service } = make();
    service.report();
    expect(await service.run("finish")).toBe("report");
    await service.run("undo");
    const failed: unknown = await service.run("drop").catch((error: unknown) => error);
    expect(failed).toMatchObject({ message: "refused" });
    expect(calls).toEqual([
      ...["finish", "sync state", "places, 0 open"],
      ...["undo", "sync state", "places, 1 open"],
      ...["drop", "sync state", "places, 1 open"],
    ]);
  });
});
