import { z } from "zod";
import { widgetSizes } from "../../../core/widgets/widget-kinds.ts";
import { maxCardRows } from "../../../core/widgets/widget-layout.ts";
import { widgetInputValueSchema } from "../../../core/widgets/widget-list.ts";
import { widgetTheme } from "../../../core/widgets/widget-policy.ts";
import { json } from "../json-response.ts";
import { allowedHostNames } from "../site-guard.ts";
import { widgetReleaseSchema } from "../shared-schemas.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

const widgetAddSchema = z.object({ repository: z.string().min(1).max(2_000) });
/** The page's colour scheme and the contract colours, as its browser computes them. The core keeps only plain colours. */
const widgetFramesSchema = z.object({
  scheme: z.enum(["light", "dark"]),
  colors: z.record(z.string().max(40), z.string().max(200)).default({}),
  keep: z.array(z.string().max(100)).max(100).default([]),
});
/** The default places of a form (#984), by their path from the vault root. */
const widgetPlacesSchema = z.object({ paths: z.array(z.string().max(1_000)).max(100) });
const widgetFolderSchema = z.object({ path: z.string().min(1).max(1_000) });
const widgetApproveSchema = z.object({
  commit: z.string().min(1).max(100),
  values: z.record(z.string().max(100), widgetInputValueSchema),
  /** True after a format conflict: each input with a conflict gets read access only (#692). */
  readOnly: z.boolean().optional(),
});
/** The preview of a widget from a clone of its project (#693). */
const widgetPreviewSchema = z.object({
  project: z.string().min(1).max(200),
  clone: z.string().min(1).max(100),
  repository: z.string().min(1).max(200),
  mode: z.enum(["example", "mine"]),
  scheme: z.enum(["light", "dark"]),
  colors: z.record(z.string().max(40), z.string().max(200)).default({}),
});
const widgetPreviewApproveSchema = widgetPreviewSchema.omit({ mode: true }).extend({
  digest: z.string().min(1).max(100),
  values: z.record(z.string().max(100), widgetInputValueSchema),
});
const widgetEnabledSchema = z.object({ enabled: z.boolean() });
/**
 * One slot of the layout editor: a place inside the grid, and a shape in columns and rows. A page
 * that an older Eva served can still send a `size` (#985).
 */
const layoutSlotSchema = z
  .object({
    column: z.number().int().min(1).max(4),
    row: z.number().int().min(1).max(60),
    columns: z.number().int().min(1).max(4).optional(),
    rows: z.number().int().min(1).max(maxCardRows).optional(),
    size: z.enum(widgetSizes).optional(),
  })
  .refine((slot) => slot.column + (slot.columns ?? 1) - 1 <= 4, "The card does not fit in four columns.");
const layoutSlotsSchema = z.record(z.string().max(200), layoutSlotSchema).nullable().optional();
/** The widget of the header slot beside the greeting (#1007), or none; null puts the default back. */
const headerChoiceSchema = z
  .object({ id: z.string().max(200).nullable() })
  .nullable()
  .optional();
const widgetLayoutSchema = z.object({
  computer: layoutSlotsSchema,
  phone: layoutSlotsSchema,
  header: headerChoiceSchema,
});

/**
 * The widget list of the settings and the cards of the grid (#691). An id is `<owner>/<name>`.
 * Returns null for any other path.
 */
async function route({ request, method, parts, options }: RouteContext): Promise<Response | null> {
  if (parts[0] !== "api" || parts[1] !== "widgets") return null;
  const widgets = options.eva.widgets;
  if (widgets === null) return json({ error: "No vault is configured." }, 409);
  const ownHosts = [...allowedHostNames(options)];
  if (parts.length === 2 && method === "GET") return json(widgets.list());
  if (parts.length === 2 && method === "POST")
    return json(widgets.add(widgetAddSchema.parse(await request.json()).repository), 201);
  if (parts.length === 3 && parts[2] === "check" && method === "POST") return json(await widgets.reviewAll(ownHosts));
  // "Check for updates": every widget at once, whatever its interval (#693).
  if (parts.length === 3 && parts[2] === "updates" && method === "POST") {
    await widgets.checkUpdates(true, ownHosts);
    return json(widgets.list());
  }
  if (parts.length === 3 && parts[2] === "layout" && method === "PUT")
    return json(widgets.saveLayout(widgetLayoutSchema.parse(await request.json())));
  if (parts.length === 3 && parts[2] === "frames" && method === "POST") {
    const { scheme, colors, keep } = widgetFramesSchema.parse(await request.json());
    return json(widgets.frames(widgetTheme(scheme, colors), keep));
  }
  if (parts.length === 3 && parts[2] === "preview" && method === "POST") {
    const { mode, scheme, colors, ...place } = widgetPreviewSchema.parse(await request.json());
    return json(await widgets.preview(place, mode, widgetTheme(scheme, colors), ownHosts));
  }
  if (parts.length === 3 && parts[2] === "places" && method === "POST")
    return json(widgets.defaultPlaces(widgetPlacesSchema.parse(await request.json()).paths));
  if (parts.length === 3 && parts[2] === "folders" && method === "POST") {
    const { path } = widgetFolderSchema.parse(await request.json());
    await widgets.createFolder(path);
    return json({ path }, 201);
  }
  // A POST of four parts is no widget route of its own: the widget id routes take DELETE only.
  if (parts.length === 4 && parts[2] === "preview" && parts[3] === "approve" && method === "POST") {
    const { digest, values, scheme, colors, ...place } = widgetPreviewApproveSchema.parse(await request.json());
    return json(await widgets.approvePreview(place, digest, values, widgetTheme(scheme, colors), ownHosts));
  }
  if (parts.length === 4 && parts[2] === "frames" && parts[3] === "release" && method === "POST") {
    widgets.release(widgetReleaseSchema.parse(await request.json()).tokens);
    return new Response(null, { status: 204 });
  }
  if (parts.length < 4 || parts.length > 5) return json({ error: "Not found." }, 404);
  const id = `${decodeURIComponent(parts[2] ?? "")}/${decodeURIComponent(parts[3] ?? "")}`.toLowerCase();
  const action = parts[4];
  if (action === undefined && method === "DELETE") return json(widgets.remove(id));
  if (action === "review" && method === "GET") return json(await widgets.review(id, ownHosts));
  if (action === "approve" && method === "POST") {
    const { commit, values, readOnly } = widgetApproveSchema.parse(await request.json());
    return json(await widgets.approve(id, commit, values, ownHosts, readOnly === true));
  }
  if (action === "refuse" && method === "POST") return json(widgets.refuseUpdate(id));
  if (action === "enabled" && method === "PUT")
    return json(widgets.setEnabled(id, widgetEnabledSchema.parse(await request.json()).enabled));
  return json({ error: "Not found." }, 404);
}

export const widgetRoutes: RouteModule = { route };
