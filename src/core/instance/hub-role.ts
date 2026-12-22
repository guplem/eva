import type { Logger } from "../../shared/logger.ts";
import { evaVersion } from "../../shared/version.ts";
import { listComputers, type ComputerSummary } from "./computers.ts";
import { claimHub, claimHubIfUnclaimed, machineRole, readHubClaim, type MachineRole } from "./hub.ts";

export interface HubRoleOptions {
  readonly vaultPath: string | null;
  readonly machine: string;
  readonly now: () => Date;
  readonly logger?: Logger;
  /** "Sync now", which pushes a new claim. */
  readonly syncNow: () => Promise<unknown>;
  /** Runs at a change of the role, before the listeners hear it. */
  readonly beforeListeners: (role: MachineRole) => void;
}

/** Whether this machine is the hub of the vault: its claims, and who hears of a change. */
export class HubRole {
  /** This machine's name, as `.eva/hub.json` names the hub. */
  readonly machine: string;
  private readonly options: HubRoleOptions;
  /** The role at the last notice, which a broken `hub.json` keeps. */
  private lastRole: MachineRole;
  private readonly roleListeners: Set<(role: MachineRole) => void>;

  constructor(options: HubRoleOptions) {
    this.options = options;
    this.machine = options.machine;
    this.roleListeners = new Set();
    // A broken claim at start may hide another hub; a satellite never starts a second Telegram bot.
    this.lastRole = machineRole(options.vaultPath, options.machine, "satellite");
  }

  /** "hub" when this machine runs Telegram and Eva's work. */
  role(): MachineRole {
    return machineRole(this.options.vaultPath, this.machine, this.lastRole);
  }

  /** Calls the listener when this machine becomes the hub or stops being it. Returns an unsubscribe. */
  onChange(listener: (role: MachineRole) => void): () => void {
    this.roleListeners.add(listener);
    return () => {
      this.roleListeners.delete(listener);
    };
  }

  /** "Make this machine the hub": writes the claim, and pushes it so the old hub sees it at its next fetch. */
  async become(): Promise<void> {
    const { vaultPath } = this.options;
    if (vaultPath !== null && readHubClaim(vaultPath)?.machine !== this.machine) {
      claimHub(vaultPath, this.machine, this.options.now());
      this.options.logger?.log("info", "This machine is now the hub.", { machine: this.machine });
      await this.options.syncNow();
    }
    this.noticeChange();
  }

  /** The computers that run Eva with this vault, the hub first, for the Devices page. */
  computers(): ComputerSummary[] {
    return listComputers(this.options.vaultPath, this.machine, evaVersion, this.role());
  }

  /**
   * Claims the hub when a start could not, such as before the network was up (#529). The fetch
   * comes first, so the claim never hides one that another machine pushed. The role stays "hub":
   * a vault with no claim reads as the hub, so the start already ran the vault migrations.
   */
  claimAfterFetch(): void {
    const { vaultPath } = this.options;
    if (vaultPath === null) return;
    // A full disk must not stop the sync step.
    try {
      if (claimHubIfUnclaimed(vaultPath, this.machine, this.options.now()))
        this.options.logger?.log("info", "No machine was the hub yet, so this machine claimed it.");
    } catch (error) {
      this.options.logger?.log("warn", "The hub claim failed.", {
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** Tells the listeners when the role is not the one of the last notice. */
  noticeChange(): void {
    const role = this.role();
    if (role === this.lastRole) return;
    this.lastRole = role;
    this.options.logger?.log(
      "info",
      role === "hub" ? "This machine became the hub." : "Another machine is now the hub.",
    );
    this.options.beforeListeners(role);
    for (const listener of this.roleListeners) listener(role);
  }
}
