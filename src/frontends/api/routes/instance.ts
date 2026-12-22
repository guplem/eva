/** This Eva and her computers: the status, the hub, the logs, the checks and the restart. */
import { z } from "zod";
import { checkNames } from "../../../core/checks.ts";
import { json } from "../json-response.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

const logsQuerySchema = z.object({
  level: z.enum(["warn", "error"]).default("warn"),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

async function route({ url, method, parts, eva }: RouteContext): Promise<Response | null> {
  if (method === "GET" && url.pathname === "/api/status") return json(eva.status());
  if (method === "POST" && url.pathname === "/api/hub") return json(await eva.becomeHub());
  if (method === "GET" && url.pathname === "/api/computers") return json(eva.hub.computers());
  if (method === "GET" && url.pathname === "/api/logs") {
    const query = logsQuerySchema.parse({
      level: url.searchParams.get("level") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    return json(eva.recentLogs({ minimumLevel: query.level, limit: query.limit }));
  }
  if (method === "POST" && url.pathname === "/api/restart") {
    eva.restart();
    return json({ restarting: true }, 202);
  }
  if (method === "POST" && parts[0] === "api" && parts[1] === "checks" && parts[2] !== undefined) {
    const name = checkNames.find((candidate) => candidate === parts[2]);
    if (name === undefined) return json({ error: "No such check." }, 404);
    return json(await eva.checks.run(name));
  }
  return null;
}

/** An engine check waits for a whole real turn. */
function waitsLong(path: string): boolean {
  return path.startsWith("/api/checks/");
}

export const instanceRoutes: RouteModule = { route, waitsLong };
