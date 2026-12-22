import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AlertCenter } from "../../../../src/core/alerts/alert-center.ts";
import { plainHistoryKey } from "../../../../src/core/vault/plain-history.ts";
import { SecretNotices, type SecretNoticesOptions } from "../../../../src/core/vault/secret-notices.ts";
import type { VaultSecretsStatus } from "../../../../src/core/vault/vault-encryption.ts";
import { noVaultState } from "../../../../src/core/vault/vault-upkeep.ts";

let folder: string;
let keyChanged: boolean;
let newDefaults: string[];
let encrypted: string[];
let failEncryption: boolean;
let logs: string[];

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "eva-secret-notices-"));
  mkdirSync(join(folder, "vault"));
  keyChanged = false;
  newDefaults = [];
  encrypted = [];
  failEncryption = false;
  logs = [];
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function make(change: Partial<SecretNoticesOptions> = {}): {
  sent: string[];
  open: () => string[];
  service: SecretNotices;
} {
  const alerts = new AlertCenter({ now: () => new Date("2026-10-17T10:00:00Z") });
  const sent: string[] = [];
  alerts.onAlert((alert) => {
    sent.push(alert.key);
  });
  const service = new SecretNotices({
    vaultPath: join(folder, "vault"),
    secrets: { takeNewDefaults: () => newDefaults.splice(0), takeNewlyEncrypted: () => encrypted.splice(0) },
    encryption: {
      status: () => ({ hasKey: true, keyChanged }) as VaultSecretsStatus,
      takeOldNames: () => new Map(),
    },
    vault: {
      currentState: noVaultState,
      plainOnRemote: (paths) => Promise.resolve([...paths]),
      encryptSecrets: () => (failEncryption ? Promise.reject(new Error("no")) : Promise.resolve()),
    },
    statePath: join(folder, "plain-history.json"),
    alerts,
    logger: { log: (level, message) => logs.push(`${level}: ${message}`) },
    ...change,
  });
  return { sent, open: () => alerts.openAlerts().map((alert) => alert.key), service };
}

describe("SecretNotices", () => {
  test("with no vault it says nothing", async () => {
    keyChanged = true;
    const { open, service } = make({ vaultPath: null, secrets: null });
    service.notice();
    service.checkPlainHistory();
    await Bun.sleep(1);
    expect(open()).toEqual([]);
  });

  test("a changed key raises a problem, and new default patterns come as news once", () => {
    keyChanged = true;
    newDefaults = ["*.pem"];
    const { sent, open, service } = make();
    service.notice();
    service.notice();
    expect(open()).toHaveLength(1);
    expect(sent.filter((key) => key === "vault_new_secret_defaults")).toHaveLength(1);
  });

  test("a plain version on the remote stays a notice until the person reads it", async () => {
    encrypted = [".env"];
    const key = plainHistoryKey(".env");
    const first = make();
    first.service.checkPlainHistory();
    await Bun.sleep(5);
    expect(first.sent).toEqual([key]);
    // A restart opens it again, unsent.
    const second = make();
    second.service.reopen();
    expect(second.sent).toEqual([]);
    expect(second.open()).toEqual([key]);
    expect(second.service.read("vault_sync")).toBe(false);
    expect(second.service.read(key)).toBe(true);
    const third = make();
    third.service.reopen();
    expect(third.open()).toEqual([]);
  });

  test("a check of the history that fails goes to the log", async () => {
    encrypted = [".env"];
    const { open, service } = make({
      vault: {
        currentState: noVaultState,
        plainOnRemote: () => Promise.reject(new Error("no git")),
        encryptSecrets: () => Promise.resolve(),
      },
    });
    service.checkPlainHistory();
    await Bun.sleep(5);
    expect(logs).toEqual(["warn: Eva could not check the vault history for plain versions."]);
    expect(open()).toEqual([]);
  });

  test("the start encrypts first, then says what it found, and a failure goes to the log", async () => {
    keyChanged = true;
    const { open, service } = make();
    service.encryptAtStart();
    expect(open()).toEqual([]);
    await Bun.sleep(5);
    expect(open()).toHaveLength(1);
    failEncryption = true;
    const failed = make();
    failed.service.encryptAtStart();
    await Bun.sleep(5);
    expect(failed.open()).toEqual([]);
    expect(logs).toEqual(["warn: Eva could not encrypt the vault's secret files at start."]);
  });
});
