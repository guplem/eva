import { existsSync } from "node:fs";
import type { Logger } from "../../shared/logger.ts";
import { evaVersion } from "../../shared/version.ts";
import type { AlertCenter } from "../alerts/alert-center.ts";
import { machineAheadMessage, migrationFailedMessage, vaultAheadProblem } from "../alerts/problem-rules.ts";
import type { HomePaths } from "../settings/home.ts";
import { upgradeIsOpen } from "../vault/vault-structure.ts";
import { runMigrations, type MigrationRun, type MigrationStore } from "./migration-runner.ts";
import { migrations, vaultAhead } from "./migrations.ts";

export interface VaultMigrationsOptions {
  readonly paths: HomePaths;
  readonly vaultPath: string | null;
  /** The name of this machine, for the alert of a vault from a newer Eva. */
  readonly machine: string;
  readonly now: () => Date;
  readonly alerts: AlertCenter;
  readonly logger?: Logger;
}

/** The migrations of the vault while Eva runs, and what she tells the person about each run. */
export class VaultMigrations {
  private readonly options: VaultMigrationsOptions;

  constructor(options: VaultMigrationsOptions) {
    this.options = options;
  }

  /** Runs the missing vault migrations and reports the run. Null when they cannot run now. The caller checks the hub. */
  run(): MigrationRun | null {
    const vaultPath = this.options.vaultPath;
    // A vault folder that is not cloned yet has no hub file, so this machine reads as the hub.
    // An open vault upgrade holds them until its end (#773).
    if (vaultPath === null || !existsSync(vaultPath) || upgradeIsOpen(vaultPath)) return null;
    const run = runMigrations({
      store: "vault",
      migrations,
      paths: this.options.paths,
      vaultPath,
      version: evaVersion,
      now: this.options.now,
    });
    this.report("vault", run);
    return run;
  }

  /** Logs the migrations that ran, and alerts the person when one failed or when this Eva is too old. */
  report(store: MigrationStore, run: MigrationRun): void {
    if (run.kind === "done") {
      if (run.applied.length > 0) this.options.logger?.log("info", "Migrations ran.", { store, applied: run.applied });
      if (run.later.length > 0)
        this.options.logger?.log("info", "Migrations wait for a later start.", { store, later: run.later });
      return;
    }
    if (run.kind === "failed") {
      this.options.alerts.notify(
        `migration_failed:${store}`,
        "error",
        migrationFailedMessage(store, run.id, run.reason),
      );
      return;
    }
    // noticeAhead raises the alert of a vault that is ahead, and keeps it open until this Eva updates.
    if (store === "machine") this.options.alerts.notify("machine_ahead", "warn", machineAheadMessage(evaVersion));
  }

  /** The version that a vault from a newer Eva needs, "newest" when its record does not say, or undefined. */
  neededVersion(): string | undefined {
    const vaultPath = this.options.vaultPath;
    const ahead = vaultPath === null ? null : vaultAhead(vaultPath);
    if (ahead === null) return undefined;
    return ahead.version ?? "newest";
  }

  /** Warns while a newer Eva migrated the vault, until this Eva updates. */
  noticeAhead(): void {
    const { vaultPath, machine } = this.options;
    if (vaultPath === null) return;
    this.options.alerts.report("vault_ahead", vaultAheadProblem(vaultAhead(vaultPath), machine, evaVersion));
  }
}
