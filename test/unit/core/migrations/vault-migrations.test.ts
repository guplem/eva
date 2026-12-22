import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AlertCenter } from "../../../../src/core/alerts/alert-center.ts";
import { VaultMigrations } from "../../../../src/core/migrations/vault-migrations.ts";
import { homePaths } from "../../../../src/core/settings/home.ts";

let folder: string;
let vault: string;
let logs: string[];
const now = new Date("2026-12-17T10:00:00Z");

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-vault-migrations-"));
  vault = join(folder, "vault");
  mkdirSync(join(vault, ".eva"), { recursive: true });
  logs = [];
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function make(vaultPath: string | null = vault): { alerts: AlertCenter; sent: string[]; service: VaultMigrations } {
  const alerts = new AlertCenter({ now: () => now });
  const sent: string[] = [];
  alerts.onAlert((alert) => {
    sent.push(alert.key);
  });
  const service = new VaultMigrations({
    paths: homePaths(join(folder, "home")),
    vaultPath,
    machine: "desk",
    now: () => now,
    alerts,
    logger: { log: (_level, message) => logs.push(message) },
  });
  return { alerts, sent, service };
}

/** A record of the vault that a newer Eva wrote. */
function writeNewerRecord(applied: unknown): void {
  writeFileSync(join(vault, ".eva", "migrations.json"), JSON.stringify({ applied }));
}

describe("VaultMigrations", () => {
  test("with no vault, or before its clone, nothing runs", () => {
    const none = make(null);
    expect(none.service.run()).toBeNull();
    expect(none.service.neededVersion()).toBeUndefined();
    none.service.noticeAhead();
    expect(none.alerts.openAlerts()).toEqual([]);
    expect(make(join(folder, "missing")).service.run()).toBeNull();
  });

  test("a run applies the missing migrations once, and logs them", () => {
    const { service, sent } = make();
    expect(service.run()?.kind).toBe("done");
    expect(logs).toContain("Migrations ran.");
    logs = [];
    expect(service.run()).toMatchObject({ kind: "done", applied: [] });
    expect(logs).not.toContain("Migrations ran.");
    expect(sent).toEqual([]);
  });

  test("a failed run and a machine store from a newer Eva reach the person, a vault that is ahead does not", () => {
    const { service, sent } = make();
    service.report("machine", { kind: "failed", applied: [], id: "a", reason: "no" });
    service.report("machine", { kind: "ahead", unknown: ["b"] });
    service.report("vault", { kind: "ahead", unknown: ["b"] });
    expect(sent).toEqual(["migration_failed:machine", "machine_ahead"]);
  });

  test("a vault from a newer Eva names the version that it needs, and its alert ends with the record", () => {
    const { service, alerts } = make();
    writeNewerRecord([{ id: "2099-01-01-new", at: "2099-01-01T00:00:00Z", version: "99.0.0" }]);
    expect(service.neededVersion()).toBe("99.0.0");
    service.noticeAhead();
    expect(alerts.openAlerts().map((alert) => alert.key)).toEqual(["vault_ahead"]);
    writeNewerRecord("not a list");
    expect(service.neededVersion()).toBe("newest");
    writeNewerRecord([]);
    service.noticeAhead();
    expect(service.neededVersion()).toBeUndefined();
    expect(alerts.openAlerts()).toEqual([]);
  });
});
