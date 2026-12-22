import type { Logger } from "../../shared/logger.ts";
import type { RemoteAccess, RemoteAccessControl } from "./remote-access.ts";

export interface PhoneAccessOptions {
  /** Null: `tailscaleServe` is off. */
  readonly control: RemoteAccessControl | null;
  readonly logger?: Logger;
}

/** Phone access through Tailscale, as the page and Telegram start it and see it. */
export class PhoneAccess {
  private readonly options: PhoneAccessOptions;

  constructor(options: PhoneAccessOptions) {
    this.options = options;
  }

  /** The state of the last read. Null: phone access is off. */
  current(): RemoteAccess | null {
    return this.options.control?.current() ?? null;
  }

  /**
   * Starts the Tailscale install and answers at once: a download or an administrator
   * prompt can outlast an HTTP request. The status shows the outcome. Null: phone access is off.
   */
  install(): RemoteAccess | null {
    const remoteAccess = this.options.control;
    if (remoteAccess === null) return null;
    // A promise that nobody awaits must never end Eva silently (lesson 50).
    void remoteAccess
      .install()
      .then((access) => {
        // Only the install and start steps carry an install failure; another step's problem is not one.
        if (access.problem !== null && (access.step === "install" || access.step === "start"))
          this.options.logger?.log("warn", "Tailscale install failed.", { problem: access.problem });
      })
      .catch((error: unknown) => {
        this.options.logger?.log("error", "Tailscale install failed.", {
          reason: error instanceof Error ? error.message : String(error),
        });
      });
    return remoteAccess.current();
  }

  /** Asks Tailscale for a fresh sign-in link. Null: phone access is off. */
  async signIn(): Promise<RemoteAccess | null> {
    return (await this.options.control?.signIn()) ?? null;
  }
}
