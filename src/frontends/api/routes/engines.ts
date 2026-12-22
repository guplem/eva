/** The logins of the engines, pi's models, and the install of a tool. */
import { z } from "zod";
import { installableTools } from "../../../core/engine-install/tools.ts";
import { json } from "../json-response.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

const claudeLoginSchema = z.object({ code: z.string().min(1).max(10_000) });
const piLoginStartSchema = z.object({ provider: z.string().min(1).max(100), method: z.enum(["oauth", "api_key"]) });
// An empty answer is valid: pi asks, for example, for an optional enterprise address.
const piLoginAnswerSchema = z.object({ text: z.string().max(10_000) });
const toolInstallSchema = z.object({ program: z.enum(installableTools) });

async function route({ request, url, method, eva }: RouteContext): Promise<Response | null> {
  if (method === "POST" && url.pathname === "/api/engines/claude-code/login") return json(await eva.startClaudeLogin());
  if (method === "POST" && url.pathname === "/api/engines/claude-code/login/finish")
    return json(await eva.finishClaudeLogin(claudeLoginSchema.parse(await request.json()).code));
  if (url.pathname === "/api/engines/pi/models" && method === "GET") return json(await eva.piModels());
  if (url.pathname === "/api/engines/pi/providers" && method === "GET") return json(await eva.piProviders());
  if (url.pathname.startsWith("/api/engines/pi/providers/") && method === "DELETE") {
    await eva.logOutOfPi(decodeURIComponent(url.pathname.slice("/api/engines/pi/providers/".length)));
    return json({ ok: true });
  }
  if (url.pathname === "/api/engines/pi/login") {
    if (method === "GET") return json(eva.piLoginState());
    if (method === "DELETE") {
      eva.stopPiLogin();
      return json(eva.piLoginState());
    }
    if (method === "POST") {
      const start = piLoginStartSchema.parse(await request.json());
      return json(await eva.startPiLogin(start.provider, start.method));
    }
  }
  if (method === "POST" && url.pathname === "/api/engines/pi/login/answer")
    return json(await eva.answerPiLogin(piLoginAnswerSchema.parse(await request.json()).text));
  if (method === "POST" && url.pathname === "/api/tools/install")
    return json(await eva.tools.install(toolInstallSchema.parse(await request.json()).program));
  return null;
}

/** A tool install waits for its download. */
function waitsLong(path: string): boolean {
  return path === "/api/tools/install";
}

export const engineRoutes: RouteModule = { route, waitsLong };
