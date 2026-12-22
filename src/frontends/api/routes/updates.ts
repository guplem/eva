/** The versions of Eva and of her tools, and their updates. */
import { z } from "zod";
import { json } from "../json-response.ts";
import { optionalJson } from "../request-body.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

const updateSchema = z.object({
  version: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/)
    .optional(),
});
/** `ifStale` reuses a recent check, as the Versions page does on each open. */
const updateCheckSchema = z.object({ ifStale: z.boolean().optional() });

async function route({ request, url, method, eva }: RouteContext): Promise<Response | null> {
  if (method === "GET" && url.pathname === "/api/versions") return json(await eva.versions());
  if (method === "GET" && url.pathname === "/api/versions/latest") return json(await eva.latestToolVersions());
  if (url.pathname === "/api/update/engine") {
    if (method === "GET") return json(eva.engineUpdates.status());
    if (method === "POST") {
      const status = eva.engineUpdates.updateNow();
      return status === null ? json({ error: "No claude program was found." }, 409) : json(status);
    }
  }
  if (method === "GET" && url.pathname === "/api/update/changelog") return json(await eva.updates.changelog());
  if (url.pathname === "/api/update" || url.pathname === "/api/update/check") {
    if (method === "GET" && url.pathname === "/api/update") return json(eva.updates.status());
    if (method === "POST") {
      const status =
        url.pathname === "/api/update"
          ? await eva.updates.updateNow(updateSchema.parse(await optionalJson(request)).version)
          : updateCheckSchema.parse(await optionalJson(request)).ifStale === true
            ? await eva.updates.checkIfStale()
            : await eva.updates.check();
      return status === null ? json({ error: "This Eva has no update channel." }, 409) : json(status);
    }
  }
  return null;
}

/** An update waits for the download of the new version. */
function waitsLong(path: string): boolean {
  return path === "/api/update";
}

export const updateRoutes: RouteModule = { route, waitsLong };
