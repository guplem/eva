import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PushAlerts, type PushAlertsOptions } from "../../../../src/core/alerts/push-alerts.ts";
import type { PushRequest } from "../../../../src/core/alerts/web-push.ts";
import { homePaths, type HomePaths } from "../../../../src/core/settings/home.ts";

let root: string;
let paths: HomePaths;
let sent: PushRequest[];
let hub: boolean;

const phone = { endpoint: "https://fcm.googleapis.com/fcm/send/phone", keys: { p256dh: "k", auth: "a" } };
const laptop = { endpoint: "https://fcm.googleapis.com/fcm/send/laptop", keys: { p256dh: "k", auth: "a" } };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "eva-push-alerts-"));
  paths = homePaths(root);
  mkdirSync(paths.stateFolder, { recursive: true });
  sent = [];
  hub = true;
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function make(deviceIdOf: PushAlertsOptions["deviceIdOf"] = () => null): PushAlerts {
  return new PushAlerts({
    paths,
    now: () => new Date("2026-10-22T08:00:00.000Z"),
    send: (request) => {
      sent.push(request);
      return Promise.resolve(201);
    },
    isHub: () => hub,
    deviceIdOf,
  });
}

const alert = { key: "k", level: "warn" as const, message: "m", at: "2026-10-22T08:00:00.000Z" };

describe("PushAlerts", () => {
  test("the key tells whether this machine sends the alerts, read at each call", () => {
    const push = make();
    expect(push.key().isHub).toBe(true);
    hub = false;
    expect(push.key().isHub).toBe(false);
    expect(push.key().publicKey).toBeString();
  });

  test("subscribes a device, with the id of its login when it has one", () => {
    const ids: string[] = [];
    const push = make((token) => {
      ids.push(token);
      return token === "t1" ? "device-1" : null;
    });
    push.subscribe(phone, "Phone", "t1");
    push.subscribe(laptop, "Laptop", null);
    expect(push.devices().map((device) => device.label)).toEqual(["Phone", "Laptop"]);
    // A login with the token asks for no device.
    expect(ids).toEqual(["t1"]);
    push.keepDevices(new Set(["other"]));
    expect(push.devices().map((device) => device.label)).toEqual(["Laptop"]);
    expect(push.unsubscribe(laptop.endpoint)).toBe(true);
    expect(push.devices()).toEqual([]);
  });

  test("an alert goes to the devices of its kind and keeps a numbered entry for each device", async () => {
    const push = make();
    push.subscribe(phone, "Phone", null);
    push.subscribe(laptop, "Laptop", null);
    expect(push.setKinds(laptop.endpoint, ["replies"])).toBe(true);
    expect(push.setKinds("https://fcm.googleapis.com/fcm/send/none", [])).toBe(false);
    await push.send(alert, "alerts");
    expect(sent.map((request) => request.endpoint)).toEqual([phone.endpoint]);
    expect(push.recent(phone.endpoint).map((each) => each.seq)).toEqual([1]);
    expect(push.recent(laptop.endpoint)).toEqual([]);
    expect(push.recent()).toHaveLength(1);
  });

  test("an alert for nobody leaves no entry, and the list keeps only the newest 30", async () => {
    const push = make();
    await push.send(alert, "alerts");
    expect(push.recent()).toEqual([]);
    push.subscribe(phone, "Phone", null);
    for (let count = 0; count < 31; count += 1) await push.send({ ...alert, key: `k${String(count)}` }, "alerts");
    expect(push.recent()).toHaveLength(30);
    expect(push.recent()[0]?.key).toBe("k30");
  });

  test("a page in view holds an alert back, and the test goes to every device", async () => {
    const push = make();
    push.subscribe(phone, "Phone", null);
    expect(push.markInView(phone.endpoint, "tab", true)).toBe(true);
    await push.send(alert, "alerts");
    expect(sent).toEqual([]);
    await push.test();
    expect(sent).toHaveLength(1);
    expect(push.recent()[0]?.key).toBe("push_test");
  });
});
