/**
 * A fake Google for tests: the token endpoint, one cheap read of each service, a Drive folder, and
 * the calendar list and events of Google Calendar with their writes, and the task lists and tasks of Google Tasks, at
 * `baseUrl`. A test sets an error to see how Eva names the step to fix.
 */
import type { Server } from "bun";

export interface FakeGoogle {
  readonly url: string;
  /** The form of each token request. */
  readonly tokenRequests: URLSearchParams[];
  /** The form of each token revoke. */
  readonly revokeRequests: URLSearchParams[];
  /** The path of each API request. */
  readonly apiRequests: string[];
  /** The query of each API request, by its path. */
  readonly apiQueries: { readonly path: string; readonly query: URLSearchParams }[];
  /** The entries of the calendar list, in Google's format. */
  calendarList: unknown[];
  /** The events of each calendar, by its id, in Google's format. One page holds at most `eventPageSize`. */
  readonly calendarEvents: Map<string, unknown[]>;
  eventPageSize: number;
  /** The events that a write deleted, as `<calendar>/<event>`: Google answers 410 for them. */
  readonly deletedEvents: Set<string>;
  /** Each write of an event: its method, path as sent, query and JSON body. */
  readonly calendarWrites: CalendarWrite[];
  /** A status for every write of an event, with Google's reason in the body, such as 403 and `forbidden`. */
  calendarWriteStatus: { readonly status: number; readonly reason: string; readonly message?: string } | null;
  /** A write whose connection drops before the answer, as a lost network does. */
  calendarWriteDropped: boolean;
  /** The body of each calendar that Eva created. Its events start in `calendarEvents`. */
  readonly createdCalendars: Record<string, unknown>[];
  /** The task lists, in Google's format. */
  taskLists: unknown[];
  /** The tasks of each task list, by its id, in Google's format. One page holds at most `taskPageSize`. */
  readonly tasks: Map<string, unknown[]>;
  taskPageSize: number;
  /** The task lists that Google no longer has: a read of their tasks answers 404. */
  readonly missingTaskLists: Set<string>;
  /** The name of each Drive folder that Eva created. */
  readonly driveFolders: string[];
  /** A broken answer to a new Drive folder: a dropped connection, or a body that is not JSON. */
  driveFailure: "dropped" | "unreadable" | null;
  /** The account of the ID token. */
  email: string;
  /** The scopes that the person allowed, with spaces between them. */
  grantedScope: string;
  /** An OAuth error for every token request, such as `invalid_client`. */
  tokenError: string | null;
  /** A status for every token request, with a body that is not JSON, such as 503. */
  tokenOutage: number | null;
  /** A status for every API read, such as 401. */
  apiStatus: number | null;
  /** The services whose API is off, such as `calendar`. */
  readonly disabled: Set<string>;
  stop(): void;
}

export interface CalendarWrite {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly body: unknown;
}

const servicePaths: readonly [string, string][] = [
  ["/calendar/", "calendar"],
  ["/drive/", "drive"],
  ["/tasks/", "tasks"],
  ["/gmail/", "gmail"],
  ["/v1/people/", "contacts"],
];

export function fakeGoogle(): FakeGoogle {
  const fake: Omit<FakeGoogle, "url" | "stop"> = {
    tokenRequests: [],
    revokeRequests: [],
    apiRequests: [],
    apiQueries: [],
    calendarList: [],
    calendarEvents: new Map(),
    eventPageSize: 2500,
    calendarWrites: [],
    deletedEvents: new Set(),
    calendarWriteStatus: null,
    calendarWriteDropped: false,
    createdCalendars: [],
    taskLists: [],
    tasks: new Map(),
    taskPageSize: 100,
    missingTaskLists: new Set(),
    driveFolders: [],
    driveFailure: null,
    email: "person@example.com",
    grantedScope: "openid https://www.googleapis.com/auth/calendar.readonly",
    tokenError: null,
    tokenOutage: null,
    apiStatus: null,
    disabled: new Set(),
  };
  const server: Server<undefined> = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const url = new URL(request.url);
      if (url.pathname === "/revoke") {
        fake.revokeRequests.push(new URLSearchParams(await request.text()));
        return Response.json({});
      }
      if (url.pathname === "/token") {
        const form = new URLSearchParams(await request.text());
        fake.tokenRequests.push(form);
        if (fake.tokenOutage !== null) return new Response("<html>busy</html>", { status: fake.tokenOutage });
        if (fake.tokenError !== null) return Response.json({ error: fake.tokenError }, { status: 400 });
        const payload = Buffer.from(JSON.stringify({ email: fake.email })).toString("base64url");
        return Response.json({
          access_token: "the-access-token",
          expires_in: 3599,
          scope: fake.grantedScope,
          ...(form.get("grant_type") === "authorization_code"
            ? { refresh_token: "the-refresh-token", id_token: `e30.${payload}.signature` }
            : {}),
        });
      }
      fake.apiRequests.push(url.pathname);
      fake.apiQueries.push({ path: url.pathname, query: url.searchParams });
      const service = servicePaths.find(([prefix]) => url.pathname.startsWith(prefix))?.[1];
      if (service === undefined) return Response.json({ error: { code: 404 } }, { status: 404 });
      if (request.headers.get("authorization") !== "Bearer the-access-token")
        return Response.json({ error: { code: 401 } }, { status: 401 });
      if (fake.apiStatus !== null)
        return Response.json({ error: { code: fake.apiStatus } }, { status: fake.apiStatus });
      if (fake.disabled.has(service))
        return Response.json(
          { error: { code: 403, status: "PERMISSION_DENIED", details: [{ reason: "SERVICE_DISABLED" }] } },
          { status: 403 },
        );
      if (request.method === "POST" && url.pathname === "/drive/v3/files") {
        // A body that fails at once makes the fetch itself fail, as a lost network does.
        if (fake.driveFailure === "dropped")
          return new Response(new ReadableStream({ start: (stream) => stream.error(new Error("dropped")) }));
        if (fake.driveFailure === "unreadable") return new Response("<html>busy</html>");
        const { name } = (await request.json()) as { name: string };
        fake.driveFolders.push(name);
        const id = `folder-${String(fake.driveFolders.length)}`;
        return Response.json({ id, webViewLink: `https://drive.google.com/drive/folders/${id}` });
      }
      if (request.method === "POST" && url.pathname === "/calendar/v3/calendars") {
        const created = (await request.json()) as Record<string, unknown>;
        fake.createdCalendars.push(created);
        const id = `eva-calendar-${String(fake.createdCalendars.length)}`;
        fake.calendarEvents.set(id, []);
        return Response.json({ ...created, id });
      }
      // A calendar exists while `calendarEvents` holds it.
      const calendar = /^\/calendar\/v3\/calendars\/([^/]+)$/.exec(url.pathname);
      if (calendar !== null)
        return fake.calendarEvents.has(decodeURIComponent(calendar[1] ?? ""))
          ? Response.json({ id: decodeURIComponent(calendar[1] ?? "") })
          : Response.json({ error: { code: 404 } }, { status: 404 });
      const eventWrite = /^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/.exec(url.pathname);
      if (eventWrite !== null && request.method !== "GET") return writeEvent(fake, request, url, eventWrite);
      if (eventWrite?.[2] !== undefined) {
        const found = (fake.calendarEvents.get(decodeURIComponent(eventWrite[1] ?? "")) ?? []).find(
          (event) => (event as { id?: unknown }).id === decodeURIComponent(eventWrite[2] ?? ""),
        );
        return found === undefined ? Response.json({ error: { code: 404 } }, { status: 404 }) : Response.json(found);
      }
      if (url.pathname === "/calendar/v3/users/me/calendarList") return Response.json({ items: fake.calendarList });
      const events = /^\/calendar\/v3\/calendars\/([^/]+)\/events$/.exec(url.pathname);
      if (events !== null)
        return page(fake.calendarEvents.get(decodeURIComponent(events[1] ?? "")) ?? [], url, fake.eventPageSize);
      if (url.pathname === "/tasks/v1/users/@me/lists") return page(fake.taskLists, url, fake.taskPageSize);
      const tasks = /^\/tasks\/v1\/lists\/([^/]+)\/tasks$/.exec(url.pathname);
      if (tasks !== null && fake.missingTaskLists.has(decodeURIComponent(tasks[1] ?? "")))
        return Response.json({ error: { code: 404 } }, { status: 404 });
      if (tasks !== null) return page(fake.tasks.get(decodeURIComponent(tasks[1] ?? "")) ?? [], url, fake.taskPageSize);
      return Response.json({ items: [] });
    },
  });
  return Object.assign(fake, {
    url: `http://127.0.0.1:${String(server.port)}`,
    stop: () => {
      void server.stop(true);
    },
  });
}

/** Creates, patches or deletes an event in `calendarEvents`, as Google Calendar does. */
async function writeEvent(
  fake: Omit<FakeGoogle, "url" | "stop">,
  request: Request,
  url: URL,
  match: RegExpExecArray,
): Promise<Response> {
  const calendarId = decodeURIComponent(match[1] ?? "");
  const id = match[2] === undefined ? null : decodeURIComponent(match[2]);
  const body = request.method === "DELETE" ? null : ((await request.json()) as Record<string, unknown>);
  fake.calendarWrites.push({ method: request.method, path: url.pathname, query: url.searchParams, body });
  if (fake.calendarWriteDropped)
    return new Response(new ReadableStream({ start: (stream) => stream.error(new Error("dropped")) }));
  const failure = fake.calendarWriteStatus ?? refusal(fake, calendarId, id, request.method, body);
  if (failure !== null)
    return Response.json(
      {
        error: {
          code: failure.status,
          message: failure.message ?? "",
          errors: [{ domain: "calendar", reason: failure.reason, message: failure.message ?? "" }],
        },
      },
      { status: failure.status },
    );
  const events = (fake.calendarEvents.get(calendarId) ?? []) as Record<string, unknown>[];
  fake.calendarEvents.set(calendarId, events);
  const number = String(fake.calendarWrites.length);
  if (request.method === "POST" && id === null) {
    const created = {
      ...body,
      id: `created-${number}`,
      etag: `"${number}"`,
      status: "confirmed",
      htmlLink: `https://www.google.com/calendar/event?eid=created-${number}`,
    };
    events.push(created);
    return Response.json(created);
  }
  const index = events.findIndex((event) => event["id"] === id);
  if (id === null || index === -1) return Response.json({ error: { code: 404 } }, { status: 404 });
  if (request.method === "DELETE") {
    fake.deletedEvents.add(`${calendarId}/${id}`);
    events.splice(index, 1);
    return new Response(null, { status: 204 });
  }
  if (request.method !== "PATCH") return Response.json({ error: { code: 405 } }, { status: 405 });
  const patched = { ...patch(events[index] ?? {}, body ?? {}), etag: `"${number}"` };
  events[index] = patched;
  return Response.json(patched);
}

/** What Google refuses before it writes, as its own API does. */
function refusal(
  fake: Omit<FakeGoogle, "url" | "stop">,
  calendarId: string,
  id: string | null,
  method: string,
  body: Record<string, unknown> | null,
): { readonly status: number; readonly reason: string; readonly message?: string } | null {
  const entry = fake.calendarList.find((each) => (each as { id?: unknown }).id === calendarId) as
    { accessRole?: unknown } | undefined;
  if (entry?.accessRole === "reader" || entry?.accessRole === "freeBusyReader")
    return { status: 403, reason: "requiredAccessLevel" };
  if (id !== null && fake.deletedEvents.has(`${calendarId}/${id}`)) return { status: 410, reason: "deleted" };
  if (method === "POST" && (body?.["start"] === undefined || body["end"] === undefined))
    return { status: 400, reason: "required" };
  return null;
}

/** Google's patch: a given field replaces the old one, a null removes it, and `start` and `end` merge one level down. */
function patch(event: Record<string, unknown>, change: Record<string, unknown>): Record<string, unknown> {
  const withoutNulls = (fields: object): Record<string, unknown> =>
    Object.fromEntries(Object.entries(fields).filter(([, part]) => part !== null));
  const next: Record<string, unknown> = { ...event };
  for (const [key, value] of Object.entries(change))
    next[key] =
      (key === "start" || key === "end") && typeof value === "object" && value !== null
        ? withoutNulls({ ...(event[key] as object), ...value })
        : value;
  return withoutNulls(next);
}

/** One page of a Google list: the page token is the index of its first item. */
function page(all: readonly unknown[], url: URL, size: number): Response {
  const start = Number(url.searchParams.get("pageToken") ?? "0");
  const end = start + size;
  return Response.json({ items: all.slice(start, end), ...(end < all.length ? { nextPageToken: String(end) } : {}) });
}
