import { describe, expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { serviceWorkerScript } from "../../../../src/frontends/web/service-worker-script.ts";
import {
  shareCache,
  sharedFileUrl,
  sharedIndexUrl,
  sharedNameHeader,
} from "../../../../src/frontends/web/share-target.ts";

interface Shown {
  readonly title: string;
  readonly body: string;
  readonly tag: string;
  readonly renotify?: boolean;
  readonly data: { readonly url: string };
}

type Listener = (event: { waitUntil: (work: Promise<unknown>) => void; notification?: unknown }) => void;

/** Runs the worker script with a fake browser: a cache, a fetch of the alert list, and notifications. */
interface FakeWorker {
  readonly shown: Shown[];
  readonly opened: string[];
  /** The method and body of each read of the alert list. */
  readonly reads: { readonly method: string; readonly body: unknown }[];
  readonly push: () => Promise<void>;
  readonly click: (url: string) => Promise<void>;
}

function worker(alerts: () => unknown[], endpoint: string | null = null, windows: unknown[] = []): FakeWorker {
  const reads: { method: string; body: unknown }[] = [];
  const listeners = new Map<string, Listener>();
  const shown: Shown[] = [];
  const store = new Map<string, string>();
  const opened: string[] = [];
  const self = {
    addEventListener: (name: string, listener: Listener) => listeners.set(name, listener),
    skipWaiting: () => undefined,
    clients: {
      claim: () => Promise.resolve(),
      matchAll: () => Promise.resolve(windows),
      openWindow: (url: string) => opened.push(url),
    },
    registration: {
      showNotification: (title: string, options: Omit<Shown, "title">) => {
        shown.push({ title, ...options });
        return Promise.resolve();
      },
      pushManager: { getSubscription: () => Promise.resolve(endpoint === null ? null : { endpoint }) },
    },
    location: { origin: "https://eva.example.ts.net" },
  };
  const caches = {
    open: () =>
      Promise.resolve({
        match: (url: string) => Promise.resolve(store.has(url) ? new Response(store.get(url)) : undefined),
        put: (url: string, response: Response): Promise<void> =>
          response.text().then((text) => {
            store.set(url, text);
          }),
      }),
  };
  const fetch = (_url: string, init?: { method?: string; body?: string }): Promise<Response> => {
    reads.push({ method: init?.method ?? "GET", body: init?.body === undefined ? null : JSON.parse(init.body) });
    return Promise.resolve(new Response(JSON.stringify({ alerts: alerts() })));
  };
  runInNewContext(serviceWorkerScript, { self, caches, fetch, Response, URL, Promise });
  const run = async (name: string, notification?: unknown): Promise<void> => {
    let work: Promise<unknown> = Promise.resolve();
    listeners.get(name)?.({
      waitUntil: (promise) => {
        work = promise;
      },
      notification,
    });
    await work;
  };
  return {
    shown,
    opened,
    reads,
    push: () => run("push"),
    click: (url: string) => run("notificationclick", { close: () => undefined, data: { url } }),
  };
}

const alert = (seq: number, key: string, level = "warn"): Record<string, unknown> => ({
  seq,
  key,
  level,
  message: `Alert ${String(seq)}`,
  at: "",
});

describe("the service worker", () => {
  test("a tap moves the open page, and opens a new one when the worker may not move it, as after a hard reload", async () => {
    const moved: string[] = [];
    const page = (navigate: (url: string) => Promise<void>): unknown => ({
      url: "https://eva.example.ts.net/#/chats",
      navigate,
      focus: () => Promise.resolve(moved.push("focus")),
    });
    const open = worker(() => [], null, [page((url) => Promise.resolve(void moved.push(url)))]);
    await open.click("/#/things");
    expect(moved).toEqual(["/#/things", "focus"]);
    expect(open.opened).toEqual([]);
    const refused = worker(() => [], null, [page(() => Promise.reject(new TypeError("not the active worker")))]);
    await refused.click("/#/things");
    expect(refused.opened).toEqual(["/#/things"]);
  });

  test("shows each new alert once, also when two come close together", async () => {
    let list = [alert(2, "vault_sync"), alert(1, "eva_work:lunch walk", "error")];
    const sw = worker(() => list);
    await sw.push();
    expect(sw.shown.map((each) => [each.title, each.body, each.data.url])).toEqual([
      ["Eva: problem", "Alert 1", "/#/eva-work/lunch%20walk"],
      ["Eva: problem", "Alert 2", "/#/settings"],
    ]);
    // The second push of the pair finds nothing new, so it only shows the newest again, silent.
    await sw.push();
    expect(sw.shown.at(-1)).toMatchObject({ body: "Alert 2", renotify: false });
    list = [alert(3, "template_alignment", "resolved"), ...list];
    await sw.push();
    expect(sw.shown.at(-1)).toMatchObject({
      title: "Eva: solved",
      renotify: false,
      data: { url: "/#/settings/vault/template-alignment" },
    });
  });

  test("a question about a deleted calendar event opens the notification center, with its answers", async () => {
    const sw = worker(() => [alert(1, "thing_calendar:dentist", "warn")]);
    await sw.push();
    expect(sw.shown.at(-1)?.data.url).toBe("/#/notifications");
  });

  test("the news that Eva changed a Thing from its event opens the notification center (#1438)", async () => {
    const sw = worker(() => [alert(1, "thing_calendar_change:dentist", "news")]);
    await sw.push();
    expect(sw.shown.at(-1)?.data.url).toBe("/#/notifications");
  });

  test("shows a generic notice when it cannot read the alerts, as after a logout", async () => {
    const sw = worker(() => []);
    await sw.push();
    expect(sw.shown).toMatchObject([{ title: "Eva", body: "Eva has news. Open Eva to see it." }]);
  });

  test("after a restart of Eva, the numbers start again and every listed alert is new", async () => {
    let list = [alert(7, "a")];
    const sw = worker(() => list);
    await sw.push();
    list = [alert(1, "b")];
    await sw.push();
    expect(sw.shown.map((each) => each.body)).toEqual(["Alert 7", "Alert 1"]);
  });

  test("reads only the alerts of its own device", async () => {
    const endpoint = "https://fcm.googleapis.com/fcm/send/phone";
    const sw = worker(() => [alert(1, "a")], endpoint);
    await sw.push();
    expect(sw.reads).toEqual([{ method: "POST", body: { endpoint } }]);
    const old = worker(() => [alert(1, "a")]);
    await old.push();
    expect(old.reads).toEqual([{ method: "GET", body: null }]);
  });

  test("shows a chat's notice with its title, rings again, and opens the chat", async () => {
    const sw = worker(() => [
      { ...alert(1, "chat:chat-1", "news"), title: "Plan the trip", url: "/#/chat/chat-1", message: "Ready." },
    ]);
    await sw.push();
    expect(sw.shown).toMatchObject([
      { title: "Plan the trip", body: "Ready.", tag: "chat:chat-1", renotify: true, data: { url: "/#/chat/chat-1" } },
    ]);
  });

  test("a tap opens the page that fixes the problem", async () => {
    const sw = worker(() => []);
    await sw.click("/#/eva-work/lunch");
    expect(sw.opened).toEqual(["/#/eva-work/lunch"]);
  });
});

/** Runs the worker script with fake caches that keep responses by cache name, to test the share target (#1300). */
function shareWorker(): {
  readonly caches: Map<string, Map<string, Response>>;
  readonly fetch: (request: Request) => Promise<Response | null>;
} {
  type FetchListener = (event: { request: Request; respondWith: (answer: Promise<Response>) => void }) => void;
  const listeners = new Map<string, FetchListener>();
  const stores = new Map<string, Map<string, Response>>();
  const self = {
    addEventListener: (name: string, listener: FetchListener) => listeners.set(name, listener),
    location: { origin: "https://eva.example.ts.net" },
  };
  const caches = {
    delete: (name: string) => Promise.resolve(stores.delete(name)),
    open: (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return Promise.resolve({
        put: (url: string, response: Response) => {
          store.set(url, response);
          return Promise.resolve();
        },
      });
    },
  };
  runInNewContext(serviceWorkerScript, { self, caches, Response, URL, Promise, JSON, String });
  return {
    caches: stores,
    fetch: (request) => {
      const answered: { answer: Promise<Response> | null } = { answer: null };
      listeners.get("fetch")?.({
        request,
        respondWith: (given) => {
          answered.answer = given;
        },
      });
      return answered.answer ?? Promise.resolve(null);
    },
  };
}

describe("the share target of the service worker (#1300)", () => {
  const shareUrl = "https://eva.example.ts.net/share";
  const post = (form: FormData | string): Request => new Request(shareUrl, { method: "POST", body: form });
  const kept = (sw: ReturnType<typeof shareWorker>, url: string): Response | undefined =>
    sw.caches.get(shareCache)?.get(url);

  test("keeps the shared text and files, then opens Eva to take them", async () => {
    const sw = shareWorker();
    sw.caches.set(shareCache, new Map([["/old", new Response("old share")]]));
    sw.caches.set("eva-notifications", new Map([["/last-shown-alert", new Response("7")]]));
    const form = new FormData();
    form.append("title", "Example");
    form.append("text", "Look at this");
    form.append("url", "https://example.com/a");
    form.append("files", new File(["photo"], "a b.jpg", { type: "image/jpeg" }));
    form.append("files", new File(["note"], "notes.txt", { type: "text/plain" }));
    const answer = await sw.fetch(post(form));
    expect(answer?.status).toBe(303);
    expect(answer?.headers.get("location")).toBe("https://eva.example.ts.net/?shared=1");
    expect(kept(sw, "/old")).toBeUndefined();
    // The alerts that the worker showed stay.
    expect(sw.caches.get("eva-notifications")?.has("/last-shown-alert")).toBe(true);
    expect(JSON.parse(await kept(sw, sharedIndexUrl)!.text())).toEqual({
      title: "Example",
      text: "Look at this",
      url: "https://example.com/a",
      files: 2,
    });
    const photo = kept(sw, sharedFileUrl(0))!;
    expect(photo.headers.get("content-type")).toBe("image/jpeg");
    expect(decodeURIComponent(photo.headers.get(sharedNameHeader) ?? "")).toBe("a b.jpg");
    expect(await photo.text()).toBe("photo");
    expect(await kept(sw, sharedFileUrl(1))!.text()).toBe("note");
  });

  test("a share of only a link keeps no file, and a missing field is empty", async () => {
    const sw = shareWorker();
    const form = new FormData();
    form.append("url", "https://example.com/a");
    // A form with an empty file field sends a file with no name and no bytes.
    form.append("files", new File([], ""));
    await sw.fetch(post(form));
    expect(JSON.parse(await kept(sw, sharedIndexUrl)!.text())).toEqual({
      title: "",
      text: "",
      url: "https://example.com/a",
      files: 0,
    });
  });

  test("a share that the worker cannot read still opens Eva, and an old share goes", async () => {
    const sw = shareWorker();
    sw.caches.set(shareCache, new Map([["/old", new Response("old share")]]));
    const answer = await sw.fetch(post("not a form"));
    expect(answer?.status).toBe(303);
    expect(sw.caches.has(shareCache)).toBe(false);
  });

  test("leaves every other request to the network", async () => {
    const sw = shareWorker();
    expect(await sw.fetch(new Request(shareUrl))).toBeNull();
    expect(await sw.fetch(new Request("https://eva.example.ts.net/api/files", { method: "POST" }))).toBeNull();
    expect(await sw.fetch(new Request("https://other.example.com/share", { method: "POST" }))).toBeNull();
  });
});
