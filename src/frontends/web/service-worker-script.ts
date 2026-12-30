/**
 * The service worker of the web app, as the text that `/sw.js` serves. It shows Eva's alerts as
 * system notifications while the app is closed (#369).
 *
 * A push from Eva is empty: it only wakes this worker. The worker then reads the newest alerts from
 * Eva with the login cookie, so no alert text passes through the browser's push service. Each
 * alert has a number, and the worker keeps the last number that it showed. So two alerts that come
 * close together show twice, and a push that comes after them shows nothing twice.
 *
 * It also takes a share from the Android share menu (#1300).
 */
import {
  shareAction,
  shareCache,
  sharedFilePrefix,
  sharedIndexUrl,
  sharedNameHeader,
  sharedQuery,
} from "./share-target.ts";

export const serviceWorkerScript = `
const stateCache = "eva-notifications";
const lastShownUrl = "/last-shown-alert";
/** A phone that was off for a day gets at most this many notifications at once. */
const maxAtOnce = 3;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

/**
 * The alerts that went to this device (#360). Each device picks its own kinds, so another device's
 * entry must not show here. Without a subscription, the worker reads the whole list.
 */
async function recentAlerts() {
  try {
    const subscription = await self.registration.pushManager.getSubscription();
    const own =
      subscription === null
        ? {}
        : {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ endpoint: subscription.endpoint }),
          };
    const response = await fetch("/api/notifications/recent", { credentials: "same-origin", cache: "no-store", ...own });
    if (!response.ok) return [];
    return (await response.json()).alerts;
  } catch {
    return [];
  }
}

async function lastShown() {
  const cache = await caches.open(stateCache);
  const response = await cache.match(lastShownUrl);
  return response === undefined ? 0 : Number(await response.text());
}

async function remember(seq) {
  const cache = await caches.open(stateCache);
  await cache.put(lastShownUrl, new Response(String(seq)));
}

/** The page that fixes the problem of an alert, as the problem notices of the app pick it. */
function pageOf(key) {
  if (key.startsWith("eva_work:")) return "/#/eva-work/" + encodeURIComponent(key.slice("eva_work:".length));
  // The question about a deleted calendar event has its three answers in the notification center. The news that
  // Eva changed a Thing from its event has nothing to fix: it shows there too (#1438).
  if (key.startsWith("thing_calendar:") || key.startsWith("thing_calendar_change:")) return "/#/notifications";
  if (key === "template_alignment") return "/#/settings/vault/template-alignment";
  return key === "push_test" ? "/" : "/#/settings";
}

const titles = { error: "Eva: problem", warn: "Eva: problem", resolved: "Eva: solved", news: "Eva" };

/**
 * A chat's notification carries its own title and page: the chat's title, and the chat. \`again\`:
 * the alert showed already, so it comes back silent.
 */
function show(alert, again = false) {
  return self.registration.showNotification(alert.title ?? titles[alert.level] ?? "Eva", {
    body: alert.message,
    tag: alert.key,
    // A problem that comes back, or a chat's new answer, sounds again while the old notice is still there.
    renotify: !again && (alert.level === "warn" || alert.level === "error" || alert.url !== undefined),
    icon: "/icon-192.png",
    data: { url: alert.url ?? pageOf(alert.key) },
  });
}

async function showNew() {
  const alerts = await recentAlerts();
  // After a logout or a restart of Eva, the list is empty, but a push must still show something.
  if (alerts.length === 0) {
    return self.registration.showNotification("Eva", { body: "Eva has news. Open Eva to see it.", tag: "eva", data: { url: "/" } });
  }
  const last = await lastShown();
  // A lower number means that Eva restarted, so every alert in the list is new to this device.
  const fresh = alerts.filter((alert) => alert.seq > last || alerts[0].seq < last).slice(0, maxAtOnce);
  await remember(alerts[0].seq);
  // A push with no new alert still shows one, as browsers require: the newest replaces its own notice, silent.
  if (fresh.length === 0) return show(alerts[0], true);
  await Promise.all(fresh.reverse().map((alert) => show(alert)));
}

self.addEventListener("push", (event) => event.waitUntil(showNew()));

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data.url;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (windows) => {
      const open = windows.find((each) => new URL(each.url).origin === self.location.origin);
      if (open === undefined) return self.clients.openWindow(url);
      try {
        await open.navigate(url);
        return await open.focus();
      } catch {
        // After a hard reload, no worker controls the page, so the browser refuses the move.
        return self.clients.openWindow(url);
      }
    }),
  );
});

/** The name in a header holds ASCII only. A name that cannot encode, such as one with a broken character, gives none. */
function headerName(name) {
  try {
    return encodeURIComponent(name);
  } catch {
    return "";
  }
}

/**
 * The share target of the manifest (#1300). The worker keeps the shared text and files in a cache, so the post never
 * reaches the core. Then it opens the page, which asks where they go: a new chat or a chat that exists (#1391).
 * A worker answers this post, so the strict login cookie needs no change.
 */
async function keepShare(request) {
  try {
    // An old share that the page did not take gives way, also when this one cannot be read.
    await caches.delete(${JSON.stringify(shareCache)});
    const form = await request.formData();
    // A form with an empty file field sends a file with no bytes, and an empty file is of no use in a chat.
    const files = form
      .getAll("files")
      .filter((each) => typeof each !== "string" && each.size > 0);
    const field = (name) => {
      const value = form.get(name);
      return typeof value === "string" ? value : "";
    };
    const cache = await caches.open(${JSON.stringify(shareCache)});
    // The text first, so a file that fails to keep does not lose it.
    const kept = { title: field("title"), text: field("text"), url: field("url"), files: files.length };
    await cache.put(${JSON.stringify(sharedIndexUrl)}, new Response(JSON.stringify(kept)));
    await Promise.all(
      files.map((file, index) =>
        cache
          .put(
            ${JSON.stringify(sharedFilePrefix)} + String(index),
            new Response(file, {
              headers: {
                "content-type": file.type || "application/octet-stream",
                ${JSON.stringify(sharedNameHeader)}: headerName(file.name),
              },
            }),
          )
          // The page leaves out a file that the cache does not hold.
          .catch(() => undefined),
      ),
    );
  } catch {
    // A share that the worker cannot read still opens Eva.
  }
  return Response.redirect(new URL("/?${sharedQuery}=1", self.location.origin).href, 303);
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  const share = url.origin === self.location.origin && url.pathname === ${JSON.stringify(shareAction)};
  if (event.request.method !== "POST" || !share) return;
  event.respondWith(keepShare(event.request));
});
`;
