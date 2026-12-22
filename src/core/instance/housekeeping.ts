import type { InBackground } from "../../shared/background.ts";
import { cleanScratch } from "../files/vault-files.ts";
import { emptyToolCacheTrash, sweepToolCaches } from "../tool-caches.ts";

const housekeepingIntervalMs = 24 * 60 * 60_000;

export interface HousekeepingOptions {
  readonly now: () => Date;
  readonly vaultTurnRunning: () => boolean;
  /** Deletes the log files past their retention. */
  readonly removeOldLogs?: () => void;
  readonly vaultPath: string | null;
  readonly cacheRoot: string;
  /** The folders of the chats that work now. */
  readonly workingFolders: () => string[];
  readonly inBackground: InBackground;
}

/** The daily delete of old logs, old scratch files and package caches that no chat uses. */
export class Housekeeping {
  private readonly options: HousekeepingOptions;
  private lastHousekeepingAt: Date | null;

  constructor(options: HousekeepingOptions) {
    this.options = options;
    this.lastHousekeepingAt = null;
  }

  /**
   * Removes old logs, scratch files and package caches once a day, with or without vault sync. It waits
   * for the end of an Assistant turn, so a file never goes away under a running agent (lessons 22, 30).
   */
  runIfDue(): void {
    const now = this.options.now();
    if (this.lastHousekeepingAt !== null && now.getTime() - this.lastHousekeepingAt.getTime() < housekeepingIntervalMs)
      return;
    if (this.options.vaultTurnRunning()) return;
    this.lastHousekeepingAt = now;
    this.options.removeOldLogs?.();
    const { vaultPath, cacheRoot } = this.options;
    if (vaultPath !== null) cleanScratch(vaultPath, now);
    // The cache of a chat that works now stays, whatever its age (#1159).
    sweepToolCaches(cacheRoot, now, this.options.workingFolders());
    this.options.inBackground("The package cache delete", () => emptyToolCacheTrash(cacheRoot));
  }
}
