import { z } from "zod";
import { widgetTheme } from "../../../core/widgets/widget-policy.ts";
import { json } from "../json-response.ts";
import { widgetReleaseSchema } from "../shared-schemas.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

/** The frame of one page in a chat answer (#1129): its path from the vault root, and the theme as for a widget. */
const pageFrameSchema = z.object({
  path: z.string().min(1).max(1_000),
  scheme: z.enum(["light", "dark"]),
  colors: z.record(z.string().max(40), z.string().max(200)).default({}),
  /** True for a file that the Files page shows (#1381): the file at the path, and no other page of its name. */
  exact: z.boolean().default(false),
});
/** The token of a page frame that loaded. */
const pageLoadedSchema = z.object({ token: z.string().max(100) });
/** A page to save or remove, by the path of its marker. */
const pagePathSchema = z.object({ path: z.string().min(1).max(1_000) });
/** The page to save, and the folder that the person chose for it (#1379). With no folder, Eva picks the place. */
const pageSaveSchema = z.object({ path: z.string().min(1).max(1_000), folder: z.string().max(1_000).optional() });
/** The page that the chooser of Save opens for, and the chat that shows it (#1379). */
const pagePlacesSchema = z.object({ path: z.string().min(1).max(1_000), session: z.string().max(200).optional() });

/**
 * The tokens of the page frames in chat answers (#1129). A logged-in page already reads each vault
 * file on the Files page, so a token gives it no new access. Returns null for any other path.
 */
async function route({ request, url, eva }: RouteContext): Promise<Response | null> {
  if (request.method !== "POST" || !url.pathname.startsWith("/api/pages/")) return null;
  const pages = eva.pages;
  if (pages === null) return json({ error: "No vault is configured." }, 409);
  if (url.pathname === "/api/pages/frame") {
    const { path, scheme, colors, exact } = pageFrameSchema.parse(await request.json());
    return json(pages.frame(path, widgetTheme(scheme, colors), exact));
  }
  if (url.pathname === "/api/pages/loaded")
    return json({ served: pages.loaded(pageLoadedSchema.parse(await request.json()).token) });
  if (url.pathname === "/api/pages/release") {
    pages.release(widgetReleaseSchema.parse(await request.json()).tokens);
    return new Response(null, { status: 204 });
  }
  // Save writes in `.eva/` (#1130), or in a folder that the Files page can write in (#1379). Remove deletes only in
  // `.eva/`. Neither gives the page itself new access.
  if (url.pathname === "/api/pages/save") {
    const { path, folder } = pageSaveSchema.parse(await request.json());
    return json(eva.savedPages.save(path, folder));
  }
  if (url.pathname === "/api/pages/places") {
    const { path, session } = pagePlacesSchema.parse(await request.json());
    return json(eva.savedPages.places(path, session));
  }
  if (url.pathname === "/api/pages/remove")
    return json(eva.savedPages.remove(pagePathSchema.parse(await request.json()).path));
  return null;
}

export const pageRoutes: RouteModule = { route };
