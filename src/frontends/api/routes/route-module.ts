import type { Eva } from "../../../core/eva.ts";
import type { DeviceLoginApprover } from "../../../core/remote-access/device-logins.ts";
import type { LocalApiOptions } from "../local-api-options.ts";

/** A request that passed the site guard and the login check. */
export interface RouteContext {
  readonly request: Request;
  readonly url: URL;
  readonly method: string;
  /** The parts of the path that are not empty, still encoded: `["api", "sessions", "<id>"]`. */
  readonly parts: readonly string[];
  readonly eva: Eva;
  readonly options: LocalApiOptions;
  /**
   * The caller's device login, or null for a login with the token. A device login has the same
   * control as the token: the owner chose this in #137.
   */
  readonly deviceToken: string | null;
  /** The logged-in pages, which allow or refuse a new device. */
  readonly pageApprover: DeviceLoginApprover;
}

/** The routes of one module. */
export interface RouteModule {
  /** The answer, or null for a request that is not of this module. */
  readonly route: (context: RouteContext) => Promise<Response | null> | Response | null;
  /** True for a route that can wait longer than the idle limit. Such a route ends at its own timeout. */
  readonly waitsLong?: (path: string, method: string) => boolean;
}
