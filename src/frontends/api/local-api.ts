/**
 * The local API of one Eva instance: HTTP for commands, a WebSocket for events.
 * It listens on the loopback address only; remote access goes through
 * `tailscale serve`. Every request passes the guards below first.
 */
import { readFileSync } from "node:fs";
import type { Server, ServerWebSocket } from "bun";
import type { DeviceLoginApprover, DeviceLoginEvent } from "../../core/remote-access/device-logins.ts";
import webPage from "../web/index.html";
import icon192 from "../web/icons/icon-192.png" with { type: "file" };
import icon512 from "../web/icons/icon-512.png" with { type: "file" };
import iconSvg from "../web/icons/icon.svg" with { type: "file" };
import shortcutCases from "../web/icons/shortcut-cases.png" with { type: "file" };
import shortcutChat from "../web/icons/shortcut-chat.png" with { type: "file" };
import shortcutFiles from "../web/icons/shortcut-files.png" with { type: "file" };
import shortcutProjects from "../web/icons/shortcut-projects.png" with { type: "file" };
import { serviceWorkerScript } from "../web/service-worker-script.ts";
import { shareAction } from "../web/share-target.ts";
import { compressedJson } from "./json-compression.ts";
import { bundledWebRoutes } from "./web-bundle-routes.ts";
import type { SessionEvent } from "../../shared/events.ts";
import { deviceLogin, loginLink, loginOrLogout } from "./browser-login.ts";
import { errorResponse } from "./error-response.ts";
import { json } from "./json-response.ts";
import type { LocalApiOptions } from "./local-api-options.ts";
import { cookieValue, deviceCookie, hasValidDeviceCookie, hasValidToken } from "./login-checks.ts";
import { alertRoutes } from "./routes/alerts.ts";
import { composerMenuRoutes } from "./routes/composer-menu.ts";
import { deviceRoutes, redactedRequest } from "./routes/devices.ts";
import { engineRoutes } from "./routes/engines.ts";
import { fileRoutes } from "./routes/files.ts";
import { instanceRoutes } from "./routes/instance.ts";
import { lifeRoutes } from "./routes/life.ts";
import { locationRoutes } from "./routes/location.ts";
import { loginRoutes } from "./routes/logins.ts";
import { pageRoutes } from "./routes/pages.ts";
import { projectRoutes } from "./routes/projects.ts";
import type { RouteContext, RouteModule } from "./routes/route-module.ts";
import { sessionRoutes } from "./routes/sessions.ts";
import { settingsRoutes } from "./routes/settings.ts";
import { thingRoutes } from "./routes/things.ts";
import { updateRoutes } from "./routes/updates.ts";
import { vaultEncryptionRoutes } from "./routes/vault-encryption.ts";
import { vaultRoutes } from "./routes/vault.ts";
import { voiceRoutes } from "./routes/voice.ts";
import { widgetRoutes } from "./routes/widgets.ts";
import { guardSite } from "./site-guard.ts";
import { widgetRoute } from "./widget-files.ts";

export interface LocalApi {
  readonly url: string;
  stop(): void;
}

interface SocketData {
  unsubscribe: (() => void)[];
  /** A web page, which shows device requests. `eva chat` opens a socket too, but shows none. */
  isPage: boolean;
  /** The device token of a device login, or null for a login with the token. A removal closes the socket. */
  deviceToken: string | null;
}

/**
 * The routes behind the login. No two modules answer the same method and path, so their order
 * changes nothing. A path that no module knows gets 404.
 */
const routeModules: readonly RouteModule[] = [
  sessionRoutes,
  thingRoutes,
  fileRoutes,
  projectRoutes,
  pageRoutes,
  widgetRoutes,
  lifeRoutes,
  vaultRoutes,
  vaultEncryptionRoutes,
  alertRoutes,
  settingsRoutes,
  composerMenuRoutes,
  engineRoutes,
  loginRoutes,
  deviceRoutes,
  instanceRoutes,
  updateRoutes,
  voiceRoutes,
  locationRoutes,
];

export function startLocalApi(options: LocalApiOptions): LocalApi {
  const sockets = new Set<ServerWebSocket<SocketData>>();
  const pages = new Set<ServerWebSocket<SocketData>>();
  const toPages = (event: DeviceLoginEvent): void => {
    for (const page of pages) page.send(JSON.stringify(event));
  };
  // A logged-in page is an approver too. A sleeping phone may keep a dead socket open, but
  // Telegram and the terminal still get each request.
  const pageApprover: DeviceLoginApprover = {
    name: "Eva page",
    canApprove: () => pages.size > 0,
    ask: (request) => toPages({ kind: "device_login_request", request: redactedRequest(request, options.eva) }),
    settled: (id, answer) => toPages({ kind: "device_login_settled", id, answer }),
  };
  const detachPageApprover = options.eva.deviceLogins.attachApprover(pageApprover);
  // The login is checked once, at the upgrade. So a removed device, such as a lost phone, would
  // keep its stream of events and stay an approver until its socket dropped.
  const stopForgetWatch = options.eva.deviceLogins.onForget(() => {
    for (const socket of sockets) {
      const deviceToken = socket.data.deviceToken;
      if (deviceToken !== null && !options.eva.deviceLogins.isValidToken(deviceToken)) socket.close();
    }
  });
  const webRoutes = bundledWebRoutes(webPage);
  const server: Server<SocketData> = Bun.serve<SocketData>({
    hostname: "127.0.0.1",
    port: options.port,
    // The page, its bundled files and the icons hold no data, so they load before the login. The
    // bundle gives the manifest a hashed path but leaves its icon paths as written, so those get fixed routes.
    // The built executable serves the page's files from its own routes, compressed and cached (#1042).
    routes: {
      ...(webRoutes ?? { "/": webPage }),
      "/icon.svg": staticFile(iconSvg, "image/svg+xml"),
      "/icon-192.png": staticFile(icon192, "image/png"),
      "/icon-512.png": staticFile(icon512, "image/png"),
      // The shortcuts of the installed app, on a long press of its icon (#1304).
      "/shortcut-chat.png": staticFile(shortcutChat, "image/png"),
      "/shortcut-files.png": staticFile(shortcutFiles, "image/png"),
      "/shortcut-projects.png": staticFile(shortcutProjects, "image/png"),
      "/shortcut-cases.png": staticFile(shortcutCases, "image/png"),
      // The worker must load from the root, so its scope is the whole app. It holds no data.
      "/sw.js": new Response(serviceWorkerScript, {
        headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" },
      }),
      // The service worker takes a share from the Android share menu (#1300). With no worker, as on the first load,
      // the share opens Eva, and the shared items are lost. This route reads no data.
      [shareAction]: { POST: () => new Response(null, { status: 303, headers: { location: "/" } }) },
    },
    development: false,
    // Bun closes a request after 10 idle seconds by default. Most routes run git or gh for a short
    // time, such as a setup report, so allow Bun's maximum. Longer routes turn the limit off below.
    idleTimeout: options.idleTimeoutSeconds ?? 255,
    fetch: async (request, bunServer) => {
      const url = new URL(request.url);
      // Before the login check: a widget has no cookie, and its token is its access (#691).
      if (url.pathname.startsWith("/widgets/")) return widgetRoute(request, url, options);
      const siteRefusal = guardSite(request, options);
      if (siteRefusal !== null) return siteRefusal;
      if (url.pathname === "/api/login" || url.pathname === "/api/logout") return loginOrLogout(request, url, options);
      if (url.pathname === "/api/login/device" || url.pathname.startsWith("/api/login/device/"))
        return deviceLogin(request, url, options);
      if (url.pathname === "/api/login/link") return loginLink(request, options);
      // A Tailscale identity alone never authenticates: any program on this machine can forge the header.
      if (!hasValidToken(request, options.token) && !hasValidDeviceCookie(request, options.eva)) {
        // A strict cookie stays out of a link that another app opens, and an installed iPhone app keeps
        // its own cookies. So a vault address opens the file on the Files page, behind the login (#1371).
        if (request.method === "GET" && url.pathname.startsWith("/vault/"))
          return new Response(null, {
            status: 303,
            headers: { location: `/#/files/${url.pathname.slice("/vault/".length)}` },
          });
        return json({ error: "A valid token is required." }, 401);
      }
      // The owner's rule: only a person with a shell as Eva's user, who can read the token, allows a device.
      if (url.pathname === "/api/devices/allow" && !hasValidToken(request, options.token))
        return json({ error: "Only the token, from a terminal on Eva's computer, can allow a device." }, 403);
      // The same rule for a login link: it lets in a new browser too.
      if (url.pathname === "/api/devices/link" && !hasValidToken(request, options.token))
        return json({ error: "Only the token, from a terminal on Eva's computer, can make a login link." }, 403);
      if (url.pathname === "/api/events") {
        return bunServer.upgrade(request, {
          data: {
            unsubscribe: [],
            isPage: url.searchParams.has("devices"),
            deviceToken: hasValidToken(request, options.token) ? null : cookieValue(request, deviceCookie),
          },
        })
          ? undefined
          : json({ error: "A WebSocket upgrade was expected." }, 400);
      }
      // Bun closes a request after the idle time above. Each longer route ends at its own timeout.
      if (routeModules.some((module) => module.waitsLong?.(url.pathname, request.method) === true))
        bunServer.timeout(request, 0);
      try {
        // As for the socket: a login with the token has no device login, whatever cookie it also carries.
        const deviceToken = hasValidToken(request, options.token) ? null : cookieValue(request, deviceCookie);
        const context: RouteContext = {
          request,
          url,
          method: request.method,
          parts: url.pathname.split("/").filter((part) => part.length > 0),
          eva: options.eva,
          options,
          deviceToken,
          pageApprover,
        };
        return await compressedJson(request, await answerOf(context));
      } catch (error) {
        return errorResponse(error, request, options);
      }
    },
    websocket: {
      open(socket: ServerWebSocket<SocketData>) {
        sockets.add(socket);
        if (socket.data.isPage) {
          pages.add(socket);
          // Each page reads its Things again after a change, from any front end or from `eva things` (#1426).
          socket.data.unsubscribe.push(options.eva.things.onChanged((event) => socket.send(JSON.stringify(event))));
        }
        socket.data.unsubscribe.push(
          options.eva.sessions.subscribe((event: SessionEvent) => {
            socket.send(JSON.stringify(event));
          }),
        );
        // Each page shows the unsent text that another page typed (issue 652).
        socket.data.unsubscribe.push(options.eva.unsentTexts.subscribe((event) => socket.send(JSON.stringify(event))));
      },
      message() {
        // Commands go over HTTP; the socket only carries events to the client.
      },
      close(socket: ServerWebSocket<SocketData>) {
        sockets.delete(socket);
        pages.delete(socket);
        for (const unsubscribe of socket.data.unsubscribe) unsubscribe();
      },
    },
  });

  return {
    url: `http://127.0.0.1:${String(server.port)}`,
    stop: () => {
      detachPageApprover();
      stopForgetWatch();
      void server.stop(true);
    },
  };
}

async function answerOf(context: RouteContext): Promise<Response> {
  for (const module of routeModules) {
    const answer = await module.route(context);
    if (answer !== null) return answer;
  }
  return json({ error: "Not found." }, 404);
}

/** A route value must be a Response: the single executable refuses a `Bun.file` there. */
function staticFile(path: string, contentType: string): Response {
  return new Response(readFileSync(path), { headers: { "content-type": contentType } });
}
