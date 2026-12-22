import { z } from "zod";
import { json } from "../json-response.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

/**
 * A point from the web app's location, with the radius of its error in meters. A web app that
 * loaded before #689 sends `lat` and `lon`, so Eva reads them too. Remove them after one release.
 */
const locationSchema = z.preprocess(
  (body) =>
    typeof body === "object" && body !== null && !("latitude" in body) && "lat" in body
      ? { latitude: body.lat, ...("lon" in body ? { longitude: body.lon } : {}), ...body }
      : body,
  z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracy: z.number().min(0).nullable().default(null),
    /** When the device took the point, in milliseconds since 1970, as the browser gives it. */
    takenAt: z.number().int().positive(),
  }),
);

async function route({ request, url, method, eva }: RouteContext): Promise<Response | null> {
  if (url.pathname === "/api/location") {
    if (method === "GET") {
      const place = eva.location.currentPlace();
      // The old names stay for one release, for a web app or a script from before #689.
      const withOldNames = place === null ? null : { ...place, lat: place.latitude, lon: place.longitude };
      return json({ place: withOldNames, isHub: eva.hub.role() === "hub", nearHome: eva.location.nearHome() });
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
