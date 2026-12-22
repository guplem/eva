import { describe, expect, test } from "bun:test";
import {
  startPushPresence,
  type PresencePage,
} from "../../../../../../src/frontends/web/client/alerts/push-presence.ts";

type Listener = () => void;

interface FakePage {
  readonly page: PresencePage;
  readonly sent: [string | null, string, boolean, readonly string[]][];
  /** Whether each claim said that the person is active. */
  readonly actives: boolean[];
  active: boolean;
  inView: boolean;
  chats: readonly string[];
  endpoint: string | null;
  readonly fire: (name: "view" | "chats" | "leave" | "device" | "input" | "timer") => void;
  readonly listening: () => number;
}

function fakePage(): FakePage {
  const listeners = new Map<string, Listener>();
  const on =
    (name: string) =>
    (listener: Listener): (() => void) => {
      listeners.set(name, listener);
      return () => listeners.delete(name);
    };
  const fake: FakePage = {
    sent: [],
    actives: [],
    active: true,
    inView: true,
    chats: [],
    endpoint: "https://fcm.googleapis.com/fcm/send/phone",
    fire: (name) => listeners.get(name)?.(),
    listening: () => listeners.size,
    page: {
      isInView: () => fake.inView,
      readEndpoint: () => Promise.resolve(fake.endpoint),
      shownChats: () => fake.chats,
      send: (endpoint, pageId, inView, chats, active) => {
        fake.sent.push([endpoint, pageId, inView, chats]);
        fake.actives.push(active);
        return Promise.resolve();
      },
      onViewChange: on("view"),
      onChatsChange: on("chats"),
      onLeave: on("leave"),
      onDeviceChange: on("device"),
      onInput: on("input"),
      isActive: () => fake.active,
      setInterval: (callback) => on("timer")(callback),
      pageId: "tab-1",
    },
  };
  return fake;
}

const settle = (): Promise<void> => Bun.sleep(0);

describe("the page's claim that it is in view", () => {
  test("goes out at the start, on each change, on each renewal in view, and when the page closes", async () => {
    const fake = fakePage();
    startPushPresence(fake.page);
    await settle();
    fake.fire("timer");
    fake.inView = false;
    fake.fire("view");
    // Out of view, the renewal sends nothing: the claim must end.
    fake.fire("timer");
    fake.inView = true;
    fake.fire("view");
    fake.fire("leave");
    const endpoint = fake.endpoint ?? "";
    expect(fake.sent).toEqual([
      [endpoint, "tab-1", true, []],
      [endpoint, "tab-1", true, []],
      [endpoint, "tab-1", false, []],
      [endpoint, "tab-1", true, []],
      [endpoint, "tab-1", false, []],
    ]);
  });

  test("sends only a change: a blur and a hide together send one claim", async () => {
    const fake = fakePage();
    startPushPresence(fake.page);
    await settle();
    fake.inView = false;
    fake.fire("view");
    fake.fire("view");
    fake.fire("leave");
    expect(fake.sent.map(([, , inView]) => inView)).toEqual([true, false]);
  });

  test("names the chats that the page shows, and goes out again when they change (#614)", async () => {
    const fake = fakePage();
    fake.chats = ["chat-a"];
    startPushPresence(fake.page);
    await settle();
    fake.chats = ["chat-b"];
    fake.fire("chats");
    fake.fire("chats");
    fake.fire("timer");
    fake.inView = false;
    fake.chats = [];
    fake.fire("chats");
    expect(fake.sent.map(([, , inView, chats]) => [inView, chats])).toEqual([
      [true, ["chat-a"]],
      [true, ["chat-b"]],
      [true, ["chat-b"]],
      [false, []],
    ]);
  });

  test("ends its claim when it stops, as after a logout", async () => {
    const fake = fakePage();
    const stop = startPushPresence(fake.page);
    await settle();
    stop();
    expect(fake.sent.map(([, , inView]) => inView)).toEqual([true, false]);
    expect(fake.listening()).toBe(0);
  });

  test("goes out in the same tick as the change, with no wait for the browser", async () => {
    const fake = fakePage();
    startPushPresence(fake.page);
    await settle();
    fake.sent.length = 0;
    fake.inView = false;
    fake.fire("view");
    expect(fake.sent).toHaveLength(1);
  });

  test("goes out with no push address on a device with no notifications, and moves when they turn on (#1136)", async () => {
    const fake = fakePage();
    fake.endpoint = null;
    startPushPresence(fake.page);
    // Before the read of the address ends, a claim could go out under the wrong address.
    fake.fire("view");
    expect(fake.sent).toEqual([]);
    await settle();
    fake.endpoint = "https://fcm.googleapis.com/fcm/send/new";
    fake.fire("device");
    await settle();
    expect(fake.sent).toEqual([
      [null, "tab-1", true, []],
      [null, "tab-1", false, []],
      [fake.endpoint, "tab-1", true, []],
    ]);
  });

  test("says whether the person is active, and says at once that they came back (#1136)", async () => {
    const fake = fakePage();
    startPushPresence(fake.page);
    await settle();
    fake.fire("timer");
    fake.active = false;
    // The renewal finds that the person went away.
    fake.fire("timer");
    // The first input after the quiet time goes out at once, and the next ones send nothing.
    fake.active = true;
    fake.fire("input");
    fake.fire("input");
    fake.inView = false;
    fake.fire("view");
    expect(fake.actives).toEqual([true, true, false, true, false]);
    // Out of view, an input changes nothing.
    fake.fire("input");
    expect(fake.sent).toHaveLength(5);
  });

  test("claims nothing after it stops, also when the read of the push address ends later", async () => {
    const fake = fakePage();
    const stop = startPushPresence(fake.page);
    stop();
    await settle();
    expect(fake.sent).toEqual([]);
  });

  test("keeps the newest push address when an older read ends last", async () => {
    const fake = fakePage();
    const reads: ((endpoint: string | null) => void)[] = [];
    startPushPresence({ ...fake.page, readEndpoint: () => new Promise((resolve) => reads.push(resolve)) });
    fake.fire("device");
    reads[1]?.("https://fcm.googleapis.com/fcm/send/new");
    await settle();
    reads[0]?.(null);
    await settle();
    fake.fire("timer");
    expect(fake.sent.map(([endpoint]) => endpoint)).toEqual([
      "https://fcm.googleapis.com/fcm/send/new",
      "https://fcm.googleapis.com/fcm/send/new",
    ]);
  });

  test("a failed claim stays quiet, and a failed read claims with no push address", async () => {
    const fake = fakePage();
    startPushPresence({ ...fake.page, send: () => Promise.reject(new Error("offline")) });
    await settle();
    expect(fake.sent).toEqual([]);
    startPushPresence({ ...fake.page, readEndpoint: () => Promise.reject(new Error("no worker")) });
    await settle();
    expect(fake.sent).toEqual([[null, "tab-1", true, []]]);
  });
});
