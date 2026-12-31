import { z } from "zod";
import { thingsReportLimit } from "../../../core/things/things-changed.ts";
import { ownerFolders } from "../../../core/things/thing-scan.ts";
import { json } from "../json-response.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

/** What `eva things` changed (#1426). Eva trusts no path: she syncs only the Things that she finds in the vault. */
const thingsReportSchema = z.object({ paths: z.array(z.string().min(1).max(2_000)).max(thingsReportLimit) });
/** The answer to the question about a calendar event that someone deleted (#1438). */
const thingCalendarAnswerSchema = z.object({
  thingId: z.string().min(1),
  answer: z.enum(["restore", "complete", "clear", "apply"]),
});
/** The form of a Thing in the web app (#1412). The core reads each value, so a wrong one answers its reason. */
const thingFormSchema = z.strictObject({
  name: z.string().max(500).optional(),
  description: z.string().max(100_000).nullable().optional(),
  importance: z.union([z.string(), z.number()]).optional(),
  durationMin: z.string().max(100).optional(),
  durationMax: z.string().max(100).optional(),
  startDate: z.string().max(100).nullable().optional(),
  finishDate: z.string().max(100).nullable().optional(),
  repetitions: z.number().optional(),
  repetitionsUnit: z.string().max(50).optional(),
  wait: z.number().optional(),
  waitUnit: z.string().max(50).optional(),
  weeklySchedule: z.array(z.string().max(200)).max(100).optional(),
  needs: z.array(z.string().max(200)).max(100).optional(),
  dependencies: z
    .array(
      z.strictObject({
        thingId: z.string().min(1),
        completionCriteria: z.enum(["fullyFinished", "temporallyFinished"]),
      }),
    )
    .max(500)
    .optional(),
  // The fields of Eva's work (#1417): only a Thing of Eva takes them.
  model: z.string().max(50).nullable().optional(),
  enabled: z.boolean().optional(),
  text: z.string().max(100_000).nullable().optional(),
  file: z.string().max(2_000).nullable().optional(),
});
const thingTarget = { reference: z.string().min(1), version: z.string().optional() };
/** Whose Things: the person's, or Eva's own work in `.eva/Things/` (#1417). */
const thingsOwnerSchema = z.enum(["person", "eva"]);
const thingOwner = { owner: thingsOwnerSchema.optional() };
const thingChangeSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("create"),
    ...thingOwner,
    name: z.string().min(1).max(500),
    // Default: the folder of the owner. Eva's work always has one.
    folder: z.string().min(1).optional(),
    form: thingFormSchema,
  }),
  z.strictObject({ action: z.enum(["edit", "reject"]), ...thingOwner, ...thingTarget, form: thingFormSchema }),
  z.strictObject({ action: z.enum(["complete", "delete", "restore"]), ...thingOwner, ...thingTarget }),
  z.strictObject({ action: z.literal("uncomplete"), ...thingOwner, ...thingTarget, at: z.string().min(1) }),
]);
const sessionSettingsSchema = z.strictObject({
  avoidedFolders: z.array(z.string().max(1_000)).max(500).optional(),
  avoidance: z.enum(["deprioritize", "avoid", "completelyAvoid"]).optional(),
  minimumImportance: z.number().min(0).max(1).optional(),
  shortFirst: z.boolean().optional(),
});
const unmetNeedsSchema = z.array(z.string().max(200)).max(100);
const untilSchema = z.string().max(20);
/** One change of the Things session from the home page (#1413). */
const thingSessionSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("start"),
    until: untilSchema,
    unmetNeeds: unmetNeedsSchema,
    settings: sessionSettingsSchema.optional(),
  }),
  z.strictObject({
    action: z.literal("change"),
    until: untilSchema.optional(),
    unmetNeeds: unmetNeedsSchema.optional(),
    settings: sessionSettingsSchema.optional(),
  }),
  z.strictObject({ action: z.literal("next") }),
  z.strictObject({
    action: z.literal("thing"),
    change: z.discriminatedUnion("action", [
      z.strictObject({ action: z.literal("reject"), ...thingTarget, form: thingFormSchema }),
      z.strictObject({ action: z.enum(["complete", "delete"]), ...thingTarget }),
    ]),
  }),
  z.strictObject({ action: z.literal("end"), clearActive: z.boolean() }),
]);

async function route({ request, url, method, eva }: RouteContext): Promise<Response | null> {
  if (method === "GET" && url.pathname === "/api/things") {
    const owner = thingsOwnerSchema.parse(url.searchParams.get("owner") ?? "person");
    // Eva's work lives in one folder, so a list of it names none.
    const folder = url.searchParams.get("folder") ?? (owner === "eva" ? ownerFolders.eva : null);
    if (folder === null || folder === "") return json({ error: "Name the folder." }, 400);
    return json(eva.things.list(folder, url.searchParams.get("finished") === "true", owner));
  }
  if (method === "GET" && url.pathname === "/api/things/all") return json(eva.things.search());
  if (method === "GET" && url.pathname === "/api/things/states") return json(eva.things.fileStates());
  if (method === "GET" && url.pathname === "/api/things/thing") {
    const owner = thingsOwnerSchema.parse(url.searchParams.get("owner") ?? "person");
    const reference = url.searchParams.get("ref");
    if (reference === null || reference === "") return json({ error: "Name the Thing." }, 400);
    return json(eva.things.details(reference, owner));
  }
  if (method === "POST" && url.pathname === "/api/things/change")
    return json(await eva.things.change(thingChangeSchema.parse(await request.json())));
  if (method === "GET" && url.pathname === "/api/things/session") return json(eva.things.session());
  if (method === "POST" && url.pathname === "/api/things/session")
    return json(await eva.things.changeSession(thingSessionSchema.parse(await request.json())));
  if (method === "POST" && url.pathname === "/api/things/changed") {
    // The command must not wait for Google: the calendar sync goes on after the answer.
    eva.things.reportChanged(thingsReportSchema.parse(await request.json()));
    return json({}, 202);
  }
  if (method === "POST" && url.pathname === "/api/things/calendar-answer") {
    const { thingId, answer } = thingCalendarAnswerSchema.parse(await request.json());
    await eva.thingCalendar.answer(thingId, answer);
    return json(eva.status());
  }
  return null;
}

export const thingRoutes: RouteModule = { route };
