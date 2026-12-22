/** The phone access of this computer, and the devices that log in. */
import { z } from "zod";
import type { Eva } from "../../../core/eva.ts";
import type { DeviceLoginRequest } from "../../../core/remote-access/device-logins.ts";
import { json } from "../json-response.ts";
import { cookieValue, deviceCookie } from "../login-checks.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

const approvalSchema = z.object({ answer: z.enum(["allow", "deny"]) });
const deviceCodeSchema = z.object({ code: z.string().min(1).max(20) });

/**
 * The devices and the device requests, for Settings and for the page as an approver. A device login
 * may use them too: the person removes a lost phone, or allows a new one, from any allowed device.
 * Returns null for any other path.
 */
async function route({ request, url, method, parts, eva, pageApprover }: RouteContext): Promise<Response | null> {
  if (method === "POST" && url.pathname.startsWith("/api/remote-access/")) {
    const action = url.pathname.slice("/api/remote-access/".length);
    const access =
      action === "install"
        ? eva.phoneAccess.install()
        : action === "sign-in"
          ? await eva.phoneAccess.signIn()
          : undefined;
    if (access === null) return json({ error: "Phone access is off on this machine." }, 409);
    if (access !== undefined) return json(access);
  }
  const logins = eva.deviceLogins;
  if (parts[0] !== "api" || parts[1] !== "devices") return null;
  if (parts.length === 3 && parts[2] === "link" && method === "POST") return json(logins.createLoginLink(), 201);
  if (parts.length === 2 && method === "GET")
    return json(
      logins.list(cookieValue(request, deviceCookie)).map((device) => ({ ...device, label: eva.redact(device.label) })),
    );
  if (parts[2] === "requests") {
    if (parts.length === 3 && method === "GET")
      return json(logins.waitingFor(pageApprover).map((waiting) => redactedRequest(waiting, eva)));
    if (parts.length === 4 && method === "POST" && parts[3] !== undefined) {
      const { answer } = approvalSchema.parse(await request.json());
      if (!logins.answerAs(pageApprover, decodeURIComponent(parts[3]), answer))
        return json({ error: "This request no longer waits. It expired, or someone answered it." }, 404);
      return new Response(null, { status: 204 });
    }
    return null;
  }
  if (parts.length === 3 && method === "DELETE" && parts[2] !== undefined) {
    if (!logins.forgetById(decodeURIComponent(parts[2]))) return json({ error: "No device has this id." }, 404);
    return new Response(null, { status: 204 });
  }
  if (method === "DELETE" && url.pathname === "/api/devices") return json({ removed: eva.deviceLogins.forgetAll() });
  if (method === "POST" && url.pathname === "/api/devices/allow") {
    // Only the label comes back: the device token reaches only the browser that asked.
    const label = eva.deviceLogins.allowByCode(deviceCodeSchema.parse(await request.json()).code);
    if (label === null)
      return json({ error: "No device waits with this code. Check it, or ask again on the page." }, 404);
    return json({ label });
  }
  return null;
}

/** The account comes from a header, so it is redacted like any outside text. */
export function redactedRequest(request: DeviceLoginRequest, eva: Eva): DeviceLoginRequest {
  return { ...request, account: eva.redact(request.account) };
}

export const deviceRoutes: RouteModule = { route };
