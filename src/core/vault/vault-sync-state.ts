import { failureReason } from "../../shared/process-runner.ts";
import type { GitResult } from "./vault-git.ts";

/** "paused": the vault is on the branch of a vault upgrade, and every step waits for its end (#773). */
export type VaultSyncStatus = "ok" | "offline" | "conflict" | "error" | "skipped" | "paused";

/**
 * Why a file stays out of the commit. A stored and sent name: the Settings page and the terminal map
 * each one. The last four come from the encryption of the vault's secret files (#707).
 */
export type WithheldReason =
  /** It looks like a secret: a known token shape, or a link with a secret name. */
  | "secret"
  /** It is over the size limit. */
  | "too_large"
  /** A secret file, but the vault has no password yet. */
  | "no_vault_key"
  /** A secret file, but the vault's key changed on another machine. */
  | "vault_key_changed"
  /** It keeps Eva's header, but someone changed its encrypted text. */
  | "not_decryptable"
  /** A plain `.env` that holds a token. */
  | "env_has_secret"
  /** A secret file that Eva could not read, such as one that another program holds open. */
  | "unreadable";

export interface WithheldFile {
  readonly path: string;
  readonly reason: WithheldReason;
}

export interface VaultSyncState {
  readonly status: VaultSyncStatus;
  readonly lastCommitAt: Date | null;
  readonly lastPushAt: Date | null;
  readonly lastError: string | null;
  /** Files that the last commit left out. */
  readonly withheldFiles: readonly WithheldFile[];
}

/** The state of the vault sync, which every part of the sync reports to. */
export class SyncState {
  private readonly redact: ((text: string) => string) | undefined;
  private state: VaultSyncState;

  constructor(redact?: (text: string) => string) {
    this.redact = redact;
    this.state = { status: "ok", lastCommitAt: null, lastPushAt: null, lastError: null, withheldFiles: [] };
  }

  get current(): VaultSyncState {
    return this.state;
  }

  update(changes: Partial<VaultSyncState>): VaultSyncState {
    const redact = this.redact;
    const lastError = changes.lastError;
    this.state = {
      ...this.state,
      ...changes,
      ...(redact === undefined || lastError === undefined || lastError === null
        ? {}
        : { lastError: redact(lastError) }),
    };
    return this.state;
  }

  /** Keeps every line of git's reason: a refused fast-forward names the blocking files on the lines after the first. */
  failStep(name: string, result: GitResult): false {
    const reason = failureReason(result, "git")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .join(" ");
    this.update({ status: "error", lastError: `git ${name} failed: ${reason.slice(0, 500)}` });
    return false;
  }
}
