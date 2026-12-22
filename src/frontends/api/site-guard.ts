/** The checks before every login: the host, the site and the Tailscale account that a request comes from. */
import type { LocalApiOptions } from "./local-api-options.ts";
import { json } from "./json-response.ts";

/**
 * Host, Origin and Tailscale identity checks. Returns a refusal, or null to go on.
 * `widgetRoute`: a sandboxed widget has no origin, so its requests carry `Origin: null`. Only the
 * widget routes take it; every other route, the device login too, keeps the refusal.
 */
export function guardSite(request: Request, options: LocalApiOptions, widgetRoute = false): Response | null {
  const host = hostNameOf(request.headers.get("host"));
  if (host === null || !allowedHostNames(options).has(host)) return json({ error: "Unknown host." }, 403);

  // The whole origin must match, port included: a page on another local port shares the
  // host name and the SameSite cookie, but it is another site.
  const origin = request.headers.get("origin");
  const ownOrigin = origin !== null && safeHost(origin)?.toLowerCase() === request.headers.get("host")?.toLowerCase();
  if (origin !== null && !ownOrigin && !(widgetRoute && origin === "null")) {
    return json({ error: "Requests from other sites are refused." }, 403);
  }

  const identity = request.headers.get("tailscale-user-login");
  const allowed = allowedIdentities(options);
  // `tailscale serve` adds the identity header. A remote request without one is a tagged device or no Tailscale at all.
  const remote = !isLocalRequest(request);
  if (allowed.length > 0 && (identity === null ? remote : !allowed.includes(identity))) {
    // The page loads before this check, so its first read must say why, or it waits for ever (#322).
    const account = identity ?? "with no account name";
    return json(
      {
        error: `This Eva does not let in the Tailscale account ${account}. On Eva's computer, run \`eva setup\` for this Eva, and choose this account at the Tailscale account question. Or run \`eva settings set remoteAccess.allowedTailscaleIdentities '["${account}"]'\` for this Eva, and restart her. Then reload this page.`,
        code: "tailscale_account_refused",
      },
      403,
    );
  }
  return null;
}

/**
 * A request of a program on this computer. `tailscale serve` passes the Host header through and
 * adds X-Forwarded-For, so a forwarded request is remote whatever its host. A local program can
 * forge these headers too, but they only make it look remote, which grants nothing.
 */
export function isLocalRequest(request: Request): boolean {
  const host = hostNameOf(request.headers.get("host"));
  return (
    (host === "127.0.0.1" || host === "localhost") &&
    request.headers.get("tailscale-user-login") === null &&
    request.headers.get("x-forwarded-for") === null &&
    request.headers.get("x-forwarded-proto") === null
  );
}

export function allowedHostNames(options: LocalApiOptions): Set<string> {
  const tailnetHost = options.tailnet?.()?.hostName ?? null;
  return new Set(
    ["127.0.0.1", "localhost", ...options.extraHosts, ...(tailnetHost === null ? [] : [tailnetHost])].map((host) =>
      host.toLowerCase(),
    ),
  );
}

export function allowedIdentities(options: LocalApiOptions): readonly string[] {
  if (options.allowedTailscaleIdentities.length > 0) return options.allowedTailscaleIdentities;
  const owner = options.tailnet?.()?.ownerLogin ?? null;
  return owner === null ? [] : [owner];
}

function hostNameOf(hostHeader: string | null): string | null {
  if (hostHeader === null || hostHeader.length === 0) return null;
  return hostHeader
    .replace(/:\d+$/, "")
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
}

function safeHost(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}
