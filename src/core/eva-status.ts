import type { TurnUsage } from "../shared/events.ts";
import type { LifePlaces } from "../shared/life-places.ts";
import type { ProblemDetail } from "./alerts/alert-center.ts";
import type { MachineRole } from "./instance/hub.ts";
import type { RemoteAccess } from "./remote-access/remote-access.ts";
import type { StatusFormat } from "./settings/eva-settings.ts";
import type { ChatBlocker } from "./setup/progress.ts";
import type { UpdateStatus } from "./updates/updater.ts";
import type { VaultSyncState } from "./vault/vault-sync-state.ts";

/** The last finished turn's token counts, so a broken prompt cache shows (lesson 120). */
export interface LastTurnStatus extends TurnUsage {
  readonly at: string;
  readonly costUsd: number | null;
}

/** The state of one Eva, which every front end shows. */
export interface EvaStatus {
  readonly version: string;
  readonly vaultPath: string | null;
  readonly role: MachineRole;
  /** This machine's name, as `.eva/hub.json` names the hub. */
  readonly machine: string;
  /** The hub's machine name, or null before any machine claims it. */
  readonly hub: string | null;
  readonly vaultSync: VaultSyncState;
  /** False when `sync.enabled` is off: the vault status then shows the last sync, not the notes that wait here. */
  readonly vaultAutoSync: boolean;
  readonly sessionCount: number;
  readonly busySessionIds: readonly string[];
  readonly lastTurn: LastTurnStatus | null;
  readonly update: UpdateStatus | null;
  readonly remoteAccess: RemoteAccess | null;
  /** The web UI on this machine only, which needs the token. */
  readonly localUrl: string;
  /** One line for each open problem; empty when all is good. */
  readonly problems: readonly string[];
  /** The same problems with their keys. */
  readonly problemDetails: readonly ProblemDetail[];
  /** How many setup steps still need the person; the Settings page lists them. */
  readonly setupMissing: number;
  /** The missing step that stops every chat, or null when a chat can answer. */
  readonly chatBlocker: ChatBlocker | null;
  /** True when this machine can turn a voice note into text. */
  readonly voiceNotes: boolean;
  /** The clock and the first day of the week that the screens follow, and the units (#770). */
  readonly format: StatusFormat;
  /** Where the About me note and the Life kinds live (#1182): the web app links paths and opens widgets by them. */
  readonly lifePlaces: LifePlaces;
}
