import { z } from "zod";
import { isEvaError } from "../../shared/errors.ts";
import type { LocalApiOptions } from "./local-api-options.ts";
import { json } from "./json-response.ts";

/** The routes that carry the id of a pending device login, which lets a browser in. */
const deviceLoginIdPrefixes = ["/api/login/device/", "/api/devices/requests/"] as const;

/** The path of a request for the log, without the id of a pending device login. */
export function loggedPath(pathname: string): string {
  const prefix = deviceLoginIdPrefixes.find((each) => pathname.startsWith(each));
  return prefix === undefined ? pathname : `${prefix}…`;
}

/** An EvaError message can hold a value from the request or from git, so it is redacted first (lesson 95). */
export function errorResponse(error: unknown, request: Request, options: LocalApiOptions): Response {
  const eva = options.eva;
  // `decodeURIComponent` throws on a bad `%` escape in a path. That is the client's fault, not Eva's.
  if (error instanceof URIError) return json({ error: "The address is invalid." }, 400);
  if (error instanceof z.ZodError || error instanceof SyntaxError)
    return json({ error: "The request body is invalid." }, 400);
  if (!isEvaError(error)) {
    // A bug: the answer stays generic. `/logs` shows the route and the first line of the reason on
    // the phone; the log file keeps the whole stack.
    options.logger?.log("error", `A request failed: ${request.method} ${loggedPath(new URL(request.url).pathname)}`, {
      reason: eva.redact(error instanceof Error ? (error.stack ?? error.message) : String(error)),
    });
    return json({ error: "Eva failed to handle the request." }, 500);
  }
  // The code lets a page tell one failure from another that shares its status.
  const body = { error: eva.redact(error.message), code: error.code };
  if (
    isEvaError(error, "session_not_found") ||
    isEvaError(error, "project_not_found") ||
    isEvaError(error, "file_not_found") ||
    isEvaError(error, "widget_not_found") ||
    isEvaError(error, "thing_not_found")
  )
    return json(body, 404);
  if (
    isEvaError(error, "config_invalid") ||
    isEvaError(error, "project_invalid") ||
    isEvaError(error, "title_invalid") ||
    isEvaError(error, "reminder_invalid") ||
    isEvaError(error, "menu_item_invalid") ||
    isEvaError(error, "approval_invalid") ||
    isEvaError(error, "widget_invalid") ||
    isEvaError(error, "thing_invalid")
  )
    return json(body, 400);
  if (isEvaError(error, "vault_password_invalid") || isEvaError(error, "vault_password_wrong")) return json(body, 400);
  if (isEvaError(error, "rate_limited")) return json(body, 429);
  // The page asks for the vault password on this code (#707).
  if (isEvaError(error, "setting_forbidden") || isEvaError(error, "vault_locked")) return json(body, 403);
  return json(body, 409);
}
