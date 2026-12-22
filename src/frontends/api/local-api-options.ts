import type { Eva } from "../../core/eva.ts";
import type { TailnetSnapshot } from "../../core/remote-access/remote-access.ts";
import type { Logger } from "../../shared/logger.ts";

export interface LocalApiOptions {
  readonly eva: Eva;
  /** 0 picks a free port; the default instance uses 7420. */
  readonly port: number;
  readonly token: string;
  /** Host names other than the loopback ones, such as the instance's Tailscale name. */
  readonly extraHosts: readonly string[];
  /** When not empty, a request that `tailscale serve` marks with an identity must carry one of these. */
  readonly allowedTailscaleIdentities: readonly string[];
  /**
   * This machine's tailnet name and owner, read on each request: Tailscale can become ready
   * after the start. With no configured identities, only the owner gets in (plug and play).
   */
  readonly tailnet?: () => TailnetSnapshot | null;
  /** Seconds before Bun closes an idle request. Default: 255, the maximum. A test sets a short one. */
  readonly idleTimeoutSeconds?: number;
  /** Gets each unexpected error of a request. */
  readonly logger?: Logger;
}
