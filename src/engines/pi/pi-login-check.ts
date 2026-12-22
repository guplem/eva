/**
 * The check of a pi login after a failed turn. pi's error text differs by provider, so pi's own
 * `pi auth check` tells a lost login apart (lesson 36).
 */
import { withoutClaudeLogin } from "../../shared/claude-provider.ts";
import type { ModelAlias, TurnRequest } from "../../shared/engine-port.ts";
import { systemPiProcessStarter, type PiProcess, type PiProcessStarter } from "./pi-process.ts";

/** The options of the pi engine that the check reads. */
export interface PiLoginCheckOptions {
  readonly command: readonly string[];
  readonly models: Readonly<Record<ModelAlias, string | null>>;
  readonly start?: PiProcessStarter;
  readonly closeTimeoutMs?: number;
  readonly loginCheckMs?: number;
}

/**
 * The target of `pi auth check`: the provider that answered, or the tier's model when pi gave no
 * answer. Null when there is none, or when the turn needs no check: a model call reports no login.
 */
export function loginCheckTarget(
  options: PiLoginCheckOptions,
  request: TurnRequest,
  provider: string | null,
): readonly [string, string] | null {
  if (request.mode === "model-call") return null;
  const target = provider ?? options.models[request.model];
  // A name that starts with a dash would read as a flag of pi.
  if (target === null || !/^\w[\w./:-]*$/.test(target)) return null;
  return provider === null ? ["--model", target] : ["--provider", target];
}

/**
 * Asks `pi auth check` whether pi has a working login for the provider. True only for pi's
 * "credentials not configured": a refresh of an expired subscription login fails that way.
 * Never throws. A check that is slow or stopped counts as a working login.
 */
export async function loginMissing(
  options: PiLoginCheckOptions,
  request: TurnRequest,
  target: readonly [string, string],
): Promise<boolean> {
  let check: PiProcess;
  try {
    check = (options.start ?? systemPiProcessStarter)([...options.command, "auth", "check", ...target, "--json"], {
      cwd: request.startFolder,
      environment: withoutClaudeLogin(request.environment),
    });
  } catch {
    return false;
  }
  const answer = (async (): Promise<boolean> => {
    for await (const record of check.records) {
      if (typeof record["status"] === "string")
        return record["status"] === "not_ready" && record["reason"] === "credentials_not_configured";
    }
    return false;
  })().catch(() => false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort = (): void => undefined;
  // The check may refresh a subscription login over a slow line, so it gets more time than a close.
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      resolve(false);
    }, options.loginCheckMs ?? 20_000);
    onAbort = () => {
      resolve(false);
    };
    request.signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener("abort", onAbort);
    // A grace time, not a kill: pi may still save a new refresh token, and a kill would lose it.
    await check.close(options.closeTimeoutMs ?? 5_000).catch(() => undefined);
  }
}
