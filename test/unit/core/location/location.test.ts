import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AlertCenter } from "../../../../src/core/alerts/alert-center.ts";
import { Location } from "../../../../src/core/location/location.ts";
import { homePaths } from "../../../../src/core/settings/home.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";

let root: string;
let vault: string;
let hub: boolean;
let turnRunning: boolean;
let background: string[];
let clock: Date;

const madrid = { latitude: 40.4, longitude: -3.7, accuracy: null };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "eva-location-"));
  vault = join(root, "vault");
  mkdirSync(join(vault, "Life"), { recursive: true });
  writeFileSync(join(vault, "Life", "About me.md"), "---\nname: Alex\n---\n\n# About Alex\n");
  hub = true;
  turnRunning = false;
  background = [];
  clock = new Date("2026-10-17T10:00:00Z");
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function make(
  vaultPath: string | null = vault,
  exclusive: <Result>(work: () => Result) => Promise<Result> = (work) => Promise.resolve().then(work),
): { alerts: AlertCenter; location: Location } {
  const alerts = new AlertCenter({ now: () => clock });
  const location = new Location({
    vaultPath,
    paths: homePaths(join(root, "home")),
    now: () => clock,
    isHub: () => hub,
    exclusive,
    vaultTurnRunning: () => turnRunning,
    alerts,
    inBackground: (what) => background.push(what),
  });
  return { alerts, location };
}

describe("Location", () => {
  test("a job of the sync queue that fails becomes a problem and is logged, and the next write can queue", async () => {
    const failing = (): Promise<never> => Promise.reject(new Error("disk full"));
    const { alerts, location } = make(vault, failing);
    location.save(madrid, "web", clock, true);
    await location.writeIfDue();
    expect(alerts.openAlerts().map((alert) => alert.key)).toEqual(["last_location"]);
    await location.writeIfDue();
    expect(alerts.openAlerts()).toHaveLength(1);
  });

  test("only the hub keeps a point, and a kept point queues the write", () => {
    const { location } = make();
    expect(location.save(madrid, "web", clock, true)).toBe(true);
    expect(background).toEqual(["The location write"]);
    expect(location.newest()?.latitude).toBe(40.4);
    hub = false;
    try {
      location.save(madrid, "web", clock, true);
      throw new Error("no error");
    } catch (error) {
      expect(isEvaError(error) && error.code).toBe("setting_forbidden");
    }
  });

  test("an older point is dropped, and no point leaves the place null", () => {
    const { location } = make(null);
    expect(location.currentPlace()).toBeNull();
    expect(location.nearHome()).toBeNull();
    expect(location.save(madrid, "web", clock, true)).toBe(true);
    expect(location.save(madrid, "web", new Date(clock.getTime() - 60_000), true)).toBe(false);
    expect(location.currentPlace()).toMatchObject({ source: "web" });
  });

  test("a satellite clears the location problem and writes nothing", async () => {
    const { alerts, location } = make();
    alerts.report("last_location", { level: "warn", message: "m", resolvedMessage: "r" });
    hub = false;
    await location.writeIfDue();
    expect(alerts.openAlerts()).toEqual([]);
  });

  test("a turn that runs holds the write back, and the end of a turn writes before its snapshot", async () => {
    const { location } = make();
    location.save(madrid, "web", clock, true);
    turnRunning = true;
    await location.writeIfDue();
    expect(location.newest()?.latitude).toBe(40.4);
    turnRunning = false;
    clock = new Date(clock.getTime() + 60_000);
    await location.writeIfDue("chat-1");
    expect(readFileSync(join(vault, "Life", "About me.md"), "utf-8")).toContain("lastLocation");
  });

  test("a failed write becomes a problem and never throws", async () => {
    const { alerts, location } = make();
    location.save(madrid, "web", clock, true);
    rmSync(join(vault, "Life"), { recursive: true });
    await location.writeIfDue();
    expect(alerts.openAlerts().map((alert) => alert.key)).toEqual(["last_location"]);
  });
});
