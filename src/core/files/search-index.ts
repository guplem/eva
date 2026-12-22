import type { InBackground } from "../../shared/background.ts";
import type { Logger } from "../../shared/logger.ts";
import type { ProcessRunner } from "../../shared/process-runner.ts";
import type { AlertCenter } from "../alerts/alert-center.ts";
import { searchIndexProblem, SearchIndexSync, type VaultSearchIndex } from "./windows-search.ts";

export interface SearchIndexOptions {
  readonly vaultPath: string | null;
  /** Null on a computer with no Windows Search index to keep. */
  readonly sync?: VaultSearchIndex;
  readonly runner: ProcessRunner;
  readonly gitEnvironment: Readonly<Record<string, string>>;
  readonly alerts: Pick<AlertCenter, "report">;
  readonly logger?: Logger;
  readonly inBackground: InBackground;
}

/** The Windows Search index of the vault, kept in the background (#942). */
export class SearchIndex {
  private readonly options: SearchIndexOptions;
  /** Null when this computer has no Windows Search index to keep. */
  private readonly searchIndex: SearchIndexSync | null;

  constructor(options: SearchIndexOptions) {
    this.options = options;
    const vaultPath = options.vaultPath;
    const sync = options.sync;
    this.searchIndex =
      sync === undefined || vaultPath === null
        ? null
        : new SearchIndexSync(async () => {
            const result = await sync(vaultPath, { runner: options.runner, environment: options.gitEnvironment });
            // Each turn asks for a sync, so a sync that changed nothing writes no line.
            const quiet =
              result.kind === "synced" &&
              result.added + result.removed === 0 &&
              result.cut !== true &&
              result.skipped === undefined;
            if (!quiet) {
              const fine =
                (result.kind === "synced" && result.cut !== true && result.skipped === undefined) ||
                result.kind === "unavailable";
              options.logger?.log(fine ? "info" : "warn", "The Windows Search sync ended.", { ...result });
            }
            options.alerts.report("windows_search", searchIndexProblem(result));
            // A save that hangs can hang the whole search service: another one would only wait too. A
            // service that is off stays off until the person turns it on, so the next start checks again.
            return result.kind === "timeout" || result.kind === "unavailable" ? "stop" : undefined;
          });
  }

  /** Syncs the vault's rules in the Windows Search index, in the background (#942). */
  request(): void {
    const searchIndex = this.searchIndex;
    if (searchIndex !== null) this.options.inBackground("The Windows Search sync", () => searchIndex.request());
  }
}
