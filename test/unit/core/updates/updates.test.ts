import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AlertCenter } from "../../../../src/core/alerts/alert-center.ts";
import { defaultConfig, homePaths } from "../../../../src/core/settings/home.ts";
import { LiveSettings } from "../../../../src/core/settings/live-settings.ts";
import type { UpdateChannel, UpdateCheck } from "../../../../src/core/updates/updater.ts";
import { Updates } from "../../../../src/core/updates/updates.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";

let home: string;
let now: Date;
let sent: string[];
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-updates-"));
  now = new Date("2026-10-14T10:30:00Z");
  sent = [];
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

function make(channel: UpdateChannel | null, isIdle = true, restart: () => void = () => undefined): Updates {
  const paths = homePaths(home);
  const alerts = new AlertCenter({ now: () => now });
  alerts.onAlert((alert) => {
    sent.push(alert.key);
  });
  return new Updates({
    channel,
    live: new LiveSettings({
      paths,
      config: { ...defaultConfig, updates: { ...defaultConfig.updates, frequency: "off", install: "patch" } },
      secrets: {},
      redactor: new Redactor(),
      readVaultRemote: () => Promise.resolve(null),
      engines: [],
    }),
    requiredVersion: () => undefined,
    isIdle: () => isIdle,
    restart,
    now: () => now,
    alerts,
    stateFile: paths.updatesState,
  });
}

/** An executable at 1.0.0 with one newer release, which counts its checks. */
function channelWith(version: string): UpdateChannel & { checks: number } {
  const found: UpdateCheck = {
    current: "1.0.0",
    latest: version,
    available: true,
    releases: [{ version, notes: "", publishedAt: "2026-10-13T10:00:00Z" }],
  };
  const channel = {
    kind: "executable" as const,
    checks: 0,
    check: () => {
      channel.checks++;
      return Promise.resolve(found);
    },
    apply: () => Promise.resolve(found),
  };
  return channel;
}

describe("Updates", () => {
  test("does nothing without a channel", async () => {
    const updates = make(null);
    expect(updates.status()).toBeNull();
    expect(await updates.check()).toBeNull();
    expect(await updates.checkIfStale()).toBeNull();
    expect(await updates.updateNow()).toBeNull();
    await updates.tick();
    updates.notice();
    expect(updates.downloading()).toBe(false);
    expect(sent).toEqual([]);
  });

  test("announces a release that the policy holds back once, also after a restart", async () => {
    const channel = channelWith("2.0.0");
    const updates = make(channel);
    expect((await updates.check())?.heldBack).toBe("2.0.0");
    await updates.check();
    expect(sent).toEqual(["update_held_back"]);
    expect(JSON.parse(readFileSync(homePaths(home).updatesState, "utf8"))).toEqual({ announced: "2.0.0" });
    await make(channel).check();
    expect(sent).toEqual(["update_held_back"]);
  });

  test("the Versions page checks again only after an hour", async () => {
    const channel = channelWith("2.0.0");
    const updates = make(channel);
    await updates.checkIfStale();
    now = new Date(now.getTime() + 59 * 60_000);
    await updates.checkIfStale();
    expect(channel.checks).toBe(1);
    now = new Date(now.getTime() + 60_000);
    await updates.checkIfStale();
    expect(channel.checks).toBe(2);
  });

  test("an update waits while Eva works", async () => {
    let restarts = 0;
    const updates = make(channelWith("1.0.1"), false, () => restarts++);
    expect((await updates.updateNow())?.phase).toBe("waiting_for_idle");
    await updates.tick();
    expect(restarts).toBe(0);
  });
});
