/** How a browser logs in. These routes answer before the login check, so `local-api.ts` calls them itself. */
import { z } from "zod";
import type { LocalApiOptions } from "./local-api-options.ts";
import { json } from "./json-response.ts";
import { errorResponse } from "./error-response.ts";
import { cookieHeader, cookieMaxAgeSeconds, cookieValue, deviceCookie, sameText, tokenCookie } from "./login-checks.ts";
import { allowedIdentities, isLocalRequest } from "./site-guard.ts";

const loginSchema = z.object({ token: z.string().min(1) });
const loginLinkSchema = z.object({ secret: z.string().min(1).max(200) });
/** The account of a browser on Eva's own computer, which has no Tailscale account. */
const localAccount = "this computer";
/** The part of the browser's user agent that the device label keeps. */
const deviceLabelBrowserLength = 120;

/** Login and logout for the web UI: a strict, HTTP-only cookie, never a token in a URL. */
export async function loginOrLogout(request: Request, url: URL, options: LocalApiOptions): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Not found." }, 404);
  if (url.pathname === "/api/logout") {
    const deviceToken = cookieValue(request, deviceCookie);
    if (deviceToken !== null) options.eva.deviceLogins.forget(deviceToken);
    const headers = new Headers();
    headers.append("set-cookie", cookieHeader(request, tokenCookie, "", 0));
    headers.append("set-cookie", cookieHeader(request, deviceCookie, "", 0));
    return new Response(null, { status: 204, headers });
  }
  let candidate: string;
  try {
    candidate = loginSchema.parse(await request.json()).token;
  } catch {
    return json({ error: "The request body is invalid." }, 400);
  }
  if (!sameText(candidate, options.token)) return json({ error: "This token is not valid." }, 401);
  return new Response(null, {
    status: 204,
    headers: { "set-cookie": cookieHeader(request, tokenCookie, options.token, cookieMaxAgeSeconds) },
  });
}

/**
 * Device login: a browser of an allowed Tailscale account, or on this computer, asks. The owner
 * allows it in Telegram or in the terminal, and the page polls until it gets the device cookie.
 * A browser asks only for itself: a request of another account looks expired.
 */
export function deviceLogin(request: Request, url: URL, options: LocalApiOptions): Response {
  const account = deviceLoginAccount(request, options);
  if (account === null)
    return json({ error: "A device login works through Tailscale from an allowed account, or on this computer." }, 403);
  const deviceLogins = options.eva.deviceLogins;
  try {
    const id = decodeURIComponent(url.pathname.slice("/api/login/device/".length));
    if (request.method === "POST" && url.pathname === "/api/login/device") {
      const browser = (request.headers.get("user-agent") ?? "an unknown browser").slice(0, deviceLabelBrowserLength);
      return json(
        deviceLogins.request(account, `${account}, ${browser}`, { thisComputer: account === localAccount }),
        201,
      );
    }
    if (request.method === "GET" && id.length > 0) {
      const found = deviceLogins.check(id, account);
      if (found.state !== "allowed") return json({ state: found.state });
      return Response.json(
        { state: "allowed" },
        { headers: { "set-cookie": cookieHeader(request, deviceCookie, found.token, cookieMaxAgeSeconds) } },
      );
    }
  } catch (error) {
    return errorResponse(error, request, options);
  }
  return json({ error: "Not found." }, 404);
}

/**
 * A login link of `eva open`: a browser on this computer trades the link's secret for a device
 * cookie, once. A request through Tailscale never can: the link is for Eva's own computer (#407).
 */
export async function loginLink(request: Request, options: LocalApiOptions): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Not found." }, 404);
  if (!isLocalRequest(request)) return json({ error: "A login link works only on Eva's computer." }, 403);
  let secret: string;
  try {
    secret = loginLinkSchema.parse(await request.json()).secret;
  } catch {
    return json({ error: "The request body is invalid." }, 400);
  }
  const browser = (request.headers.get("user-agent") ?? "an unknown browser").slice(0, deviceLabelBrowserLength);
  const deviceToken = options.eva.deviceLogins.redeemLoginLink(secret, `${localAccount}, ${browser}`);
  if (deviceToken === null)
    return json({ error: "This login link was used, or it expired. Run `eva open` again on this computer." }, 401);
  return new Response(null, {
    status: 204,
    headers: { "set-cookie": cookieHeader(request, deviceCookie, deviceToken, cookieMaxAgeSeconds) },
  });
}

/**
 * The account that may ask for a device login: an allowed Tailscale account, or this computer
 * itself, or null. A local program can forge the Tailscale header, so the account never
 * authenticates a request alone.
 */
function deviceLoginAccount(request: Request, options: LocalApiOptions): string | null {
  // Any program here can reach this address, but only a person at Eva's terminal can allow its code.
  if (isLocalRequest(request)) return localAccount;
  const identity = request.headers.get("tailscale-user-login");
  return identity !== null && allowedIdentities(options).includes(identity) ? identity : null;
}
