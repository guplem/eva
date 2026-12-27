import { z } from "zod";
import { json } from "../json-response.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

/** A point from the web app's location, with the radius of its error in meters. */
const locationSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().min(0).nullable().default(null),
  /** When the device took the point, in milliseconds since 1970, as the browser gives it. */
  takenAt: z.number().int().positive(),
});

async function route({ request, url, method, eva }: RouteContext): Promise<Response | null> {
  if (url.pathname === "/api/location") {
    if (method === "GET") {
      return json({
        place: eva.location.currentPlace(),
        isHub: eva.hub.role() === "hub",
        nearHome: eva.location.nearHome(),
      });
    }
    if (method === "POST") {
      const { takenAt, latitude, longitude, accuracy } = locationSchema.parse(await request.json());
      const point = { latitude, longitude, accuracy };
      return json({ saved: eva.location.save(point, "web", new Date(takenAt), false) });
    }
  }
  return null;
}

export const locationRoutes: RouteModule = { route };
