/** The problems, the notifications and the devices that get them. */
import { z } from "zod";
import { notificationKinds } from "../../../core/alerts/chat-notifications.ts";
import type { Eva } from "../../../core/eva.ts";
import { json } from "../json-response.ts";
import type { RouteContext, RouteModule } from "./route-module.ts";

const problemKeySchema = z.object({ key: z.string().min(1) });
/** With `until`, a snooze until that time (#1315). Without it, a dismiss. */
const problemHideSchema = problemKeySchema.extend({ until: z.iso.datetime().optional() });
const notificationsReadSchema = z.union([
  z.object({ seqs: z.array(z.number().int()).max(1000) }),
  z.object({ all: z.literal(true) }),
]);
/** A browser's push subscription, as its push manager gives it. */
const pushDeviceSchema = z.object({
  subscription: z.object({
    endpoint: z.string().min(1).max(2_000),
    keys: z.object({ p256dh: z.string().min(1).max(500), auth: z.string().min(1).max(500) }),
  }),
  label: z.string().min(1).max(200),
});
const pushEndpointSchema = z.object({ endpoint: z.string().min(1).max(2_000) });
const pushKindsSchema = pushEndpointSchema.extend({ kinds: z.array(z.enum(notificationKinds)).max(10) });
/**
 * `chats`: the sessions that the page shows. A page from before #614 sends none, and reads as null.
 * A page of a device with no notifications sends no `endpoint` (#1136). `active`: the person used
 * the page a short time ago. A page from before #1136 sends none, and reads as away.
 */
const pushInViewSchema = z.object({
  endpoint: z
    .string()
    .min(1)
    .max(2_000)
    .nullish()
    .transform((endpoint) => endpoint ?? null),
  pageId: z.string().min(1).max(100),
  inView: z.boolean(),
  active: z.boolean().optional(),
  chats: z
    .array(z.string().min(1).max(100))
    .max(20)
    .optional()
    .transform((chats) => chats ?? null),
});

async function route({ request, url, method, eva, deviceToken }: RouteContext): Promise<Response | null> {
  if (method === "POST" && url.pathname === "/api/problems/hide") {
    const { key, until } = problemHideSchema.parse(await request.json());
    // The problem can clear between the page's poll and the tap.
    const result =
      until === undefined ? (eva.problems.hide(key) ? "hidden" : "not_open") : eva.problems.snooze(key, until);
    if (result === "not_open") return json({ error: "This problem is not open anymore." }, 404);
    // A snooze time in the past comes from a wrong clock on the device.
    if (result === "past_time") return json({ error: "This time has passed. Check the clock of this device." }, 400);
    return json(eva.status());
  }
  if (method === "POST" && url.pathname === "/api/problems/show") {
    if (!eva.problems.show(problemKeySchema.parse(await request.json()).key))
      return json({ error: "This problem is not open anymore." }, 404);
    return json(eva.status());
  }
  if (method === "GET" && url.pathname === "/api/notifications") return json(eva.problems.history());
  if (method === "POST" && url.pathname === "/api/notifications/read")
    return json(eva.problems.markRead(notificationsReadSchema.parse(await request.json())));
  if (url.pathname.startsWith("/api/push")) return pushRoute(request, method, url.pathname, eva, deviceToken);
  if (method === "GET" && url.pathname === "/api/notifications/recent") {
    return json({ alerts: eva.push.recent() });
  }
  // The worker of #360 names its device in the body, so it reads only the alerts that went to it.
  if (method === "POST" && url.pathname === "/api/notifications/recent") {
    const { endpoint } = pushEndpointSchema.parse(await request.json());
    return json({ alerts: eva.push.recent(endpoint) });
  }
  return null;
}

/**
 * The devices that get Eva's notifications: the key, the list, a new device, its kinds, a removal,
 * a page in view and a test.
 */
async function pushRoute(
  request: Request,
  method: string,
  path: string,
  eva: Eva,
  deviceToken: string | null,
): Promise<Response> {
  if (method === "GET" && path === "/api/push") return json({ ...eva.push.key(), devices: eva.push.devices() });
  if (method === "POST" && path === "/api/push/devices") {
    const { subscription, label } = pushDeviceSchema.parse(await request.json());
    eva.push.subscribe(subscription, label, deviceToken);
    return json({ devices: eva.push.devices() });
  }
  if (method === "PATCH" && path === "/api/push/devices") {
    const { endpoint, kinds } = pushKindsSchema.parse(await request.json());
    if (!eva.push.setKinds(endpoint, kinds)) return json({ error: "This device gets no notifications." }, 404);
    return json({ devices: eva.push.devices() });
  }
  if (method === "POST" && path === "/api/push/in-view") {
    const { endpoint, pageId, inView, chats, active } = pushInViewSchema.parse(await request.json());
    if (!eva.push.markInView(endpoint, pageId, inView, chats, active ?? false)) {
      return json({ error: "This device gets no notifications." }, 404);
    }
    return new Response(null, { status: 204 });
  }
  if (method === "DELETE" && path === "/api/push/devices") {
    const { endpoint } = pushEndpointSchema.parse(await request.json());
    eva.push.unsubscribe(endpoint);
    return json({ devices: eva.push.devices() });
  }
  if (method === "POST" && path === "/api/push/test") {
    await eva.push.test();
    return new Response(null, { status: 204 });
  }
  return json({ error: "Not found." }, 404);
}

export const alertRoutes: RouteModule = { route };
