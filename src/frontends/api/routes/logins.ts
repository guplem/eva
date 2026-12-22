/** Eva's own logins at Google and GitHub. The logins of the engines are in `engines.ts`. */
import { z } from "zod";
import { json } from "../json-response.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

/** The address that Google sent the browser to, or its code alone. */
const googleLoginSchema = z.object({ address: z.string().min(1).max(10_000) });

async function route({ request, url, method, eva }: RouteContext): Promise<Response | null> {
  if (method === "DELETE" && url.pathname === "/api/google/login") return json(await eva.google.logOut());
  if (method === "POST" && url.pathname.startsWith("/api/google/")) {
    if (url.pathname === "/api/google/login") return json(eva.google.startLogin());
    if (url.pathname === "/api/google/login/finish")
      return json(await eva.google.finishLogin(googleLoginSchema.parse(await request.json()).address));
  }
  if (method === "POST" && url.pathname === "/api/github/login") return json(await eva.github.startLogin());
  if (method === "POST" && url.pathname === "/api/github/login/finish") return json(await eva.github.finishLogin());
  return null;
}

/** The Google login waits for Google, and the GitHub login waits until the person confirms the code. */
function waitsLong(path: string): boolean {
  return path.startsWith("/api/google/") || path.startsWith("/api/github/");
}

export const loginRoutes: RouteModule = { route, waitsLong };
