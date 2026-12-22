import { maxWriteBytes } from "../../core/widgets/widget-data.ts";
import { widgetPolicy } from "../../core/widgets/widget-policy.ts";
import { pagePolicy } from "../../core/pages/page-policy.ts";
import type { LocalApiOptions } from "./local-api-options.ts";
import { guardSite } from "./site-guard.ts";
import { cappedBody } from "./request-body.ts";

/** The core refuses a larger write too; this check stops it before Eva reads the body. */
const maxWidgetWriteBytes = maxWriteBytes;
/** A token of `Widgets.frames`: 32 random bytes in base64url. */
const widgetTokenPattern = /^[A-Za-z0-9_-]{43}$/;

/**
 * The files of a widget (#691), at `/widgets/<token>/<path>`. The token is the access: a sandboxed
 * frame has no cookie. Each answer carries the policy of the approved record and no referrer, and
 * never a redirect, which would drop the path of the policy.
 */
export async function widgetRoute(request: Request, url: URL, options: LocalApiOptions): Promise<Response> {
  const refusal = guardSite(request, options, true);
  if (refusal !== null) return refusal;
  const widgets = options.eva.widgets;
  const [token = "", ...encoded] = url.pathname.slice("/widgets/".length).split("/");
  const host = request.headers.get("host") ?? "";
  const origin = `${request.headers.get("x-forwarded-proto") === "https" ? "https" : "http"}://${host}`;
  // A page of a chat answer (#1129) has a token of its own kind and a policy with no network.
  const pages = options.eva.pages;
  const isPage = pages !== null && widgetTokenPattern.test(token) && pages.has(token);
  const answer = (status: number, body: BodyInit | null = null, contentType?: string): Response => {
    const base = `${origin}/widgets/${token}/`;
    const headers = new Headers({
      "content-security-policy": isPage
        ? pagePolicy(base, origin)
        : widgetPolicy(base, origin, widgets?.hostsOf(token) ?? []),
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
      vary: "Origin",
    });
    // The frame's origin is `null`: a widget's own scripts and reads are requests from another
    // origin. A page loads its document and its style sheet with no such request.
    if (!isPage) headers.set("access-control-allow-origin", "null");
    if (contentType !== undefined) headers.set("content-type", contentType);
    return new Response(request.method === "HEAD" ? null : body, { status, headers });
  };
  if (!isPage && (widgets === null || !widgetTokenPattern.test(token))) return answer(404);
  // A widget or a page opened as a page of its own would show the person's data outside Eva.
  if (request.headers.get("sec-fetch-dest") === "document") return answer(403);
  if (isPage) {
    try {
      const path = encoded.map((part) => decodeURIComponent(part)).join("/");
      const served = pages.serve(token, path, request.method);
      if (served === null) return answer(404);
      const content = served.body === undefined ? null : (served.body as string | Uint8Array<ArrayBuffer>);
      return answer(served.status, content, served.contentType);
    } catch (error) {
      if (error instanceof URIError) return answer(400);
      options.logger?.log("error", "A page request failed.", {
        reason: options.eva.redact(error instanceof Error ? error.message : String(error)),
      });
      return answer(500);
    }
  }
  if (widgets === null) return answer(404);
  if (request.method === "OPTIONS") {
    if (!widgets.isLive(token)) return answer(404);
    const preflight = answer(204);
    // POST creates a calendar event (#974). The core decides which token may write.
    preflight.headers.set("access-control-allow-methods", "GET, POST, PUT, DELETE");
    preflight.headers.set("access-control-allow-headers", "content-type");
    preflight.headers.set("access-control-max-age", "600");
    return preflight;
  }
  try {
    const path = encoded.map((part) => decodeURIComponent(part)).join("/");
    // A dead token reads no body, and a body stops at the limit, also one with no length or a chunked one.
    const sendsBody = request.method === "PUT" || request.method === "POST";
    if (sendsBody && !widgets.isLive(token)) return answer(404);
    let body: Uint8Array | null = null;
    if (sendsBody) {
      body = await cappedBody(request, maxWidgetWriteBytes);
      if (body === null) return answer(413);
    }
    const served = await widgets.serve(token, path, request.method, body, url.searchParams);
    if (served === null) return answer(404);
    // A file read gives a Buffer, which a Response takes as it is.
    const content = served.body === undefined ? null : (served.body as string | Uint8Array<ArrayBuffer>);
    return answer(served.status, content, served.contentType);
  } catch (error) {
    if (error instanceof URIError) return answer(400);
    options.logger?.log("error", "A widget request failed.", {
      reason: options.eva.redact(error instanceof Error ? error.message : String(error)),
    });
    return answer(500);
  }
}
