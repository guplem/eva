import { currentLifeKindName, isLifeKind } from "../../../shared/life-kinds.ts";
import { json } from "../json-response.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

function route({ url, method, parts, eva }: RouteContext): Response | null {
  if (method === "GET" && url.pathname.startsWith("/api/life/") && (parts.length === 3 || parts.length === 4)) {
    // A browser that still runs the page from before #940 asks for the old kind name. It finds
    // each card by the kind of the entity, so the answer keeps the name that it asked for.
    const asked = decodeURIComponent(parts[2] ?? "");
    const kind = currentLifeKindName(asked);
    if (!isLifeKind(kind)) return json({ error: "No such kind of entity." }, 404);
    const named = <Entity extends { readonly kind: string }>(entity: Entity): Entity => ({ ...entity, kind: asked });
    if (parts[3] === undefined) return json(eva.life.entities(kind).map(named));
    const entity = eva.life.entity(kind, decodeURIComponent(parts[3]));
    return entity === null ? json({ error: "No such entity." }, 404) : json(named(entity));
  }
  return null;
}

export const lifeRoutes: RouteModule = { route };
