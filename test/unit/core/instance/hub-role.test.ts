import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HubRole } from "../../../../src/core/instance/hub-role.ts";
import { claimHub, hubFilePath, readHubClaim } from "../../../../src/core/instance/hub.ts";

let vault: string;
let calls: string[];
const now = new Date("2026-10-17T10:00:00Z");

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-hub-role-"));
  mkdirSync(join(vault, ".eva"));
  calls = [];
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function make(vaultPath: string | null = vault): HubRole {
  const hub = new HubRole({
    vaultPath,
    machine: "desk",
    now: () => now,
    logger: { log: (level, message) => calls.push(`${level}: ${message}`) },
    syncNow: () => {
      calls.push(`sync, claimed by ${readHubClaim(vault)?.machine ?? "nobody"}`);
      return Promise.resolve();
    },
    beforeListeners: (role) => calls.push(`before ${role}`),
  });
  hub.onChange((role) => calls.push(`listener ${role}`));
  return hub;
}

describe("HubRole", () => {
  test("with no vault this machine is the hub, and a claim does nothing", async () => {
    const hub = make(null);
    expect(hub.role()).toBe("hub");
    hub.claimAfterFetch();
    await hub.become();
    expect(calls).toEqual([]);
    expect(hub.computers()).toMatchObject([{ name: "desk", role: "hub", current: true }]);
  });

  test("a broken claim at the start makes a satellite, and a later one keeps the last role", () => {
    writeFileSync(hubFilePath(vault), "{ no");
    expect(make().role()).toBe("satellite");
    claimHub(vault, "desk", now);
    const hub = make();
    writeFileSync(hubFilePath(vault), "{ no");
    expect(hub.role()).toBe("hub");
  });

  test("the claim goes to the vault before the sync, and the listeners hear the change last", async () => {
    claimHub(vault, "laptop", now);
    const hub = make();
    await hub.become();
    expect(calls).toEqual([
      "info: This machine is now the hub.",
      "sync, claimed by desk",
      "info: This machine became the hub.",
      "before hub",
      "listener hub",
    ]);
    calls = [];
    await hub.become();
    expect(calls).toEqual([]);
  });

  test("the role follows the claim file at each read, but the listeners wait for the notice", () => {
    claimHub(vault, "desk", now);
    const hub = make();
    const heard: string[] = [];
    hub.onChange((role) => heard.push(role))();
    claimHub(vault, "laptop", now);
    expect(hub.role()).toBe("satellite");
    expect(calls).toEqual([]);
    hub.noticeChange();
    hub.noticeChange();
    expect(calls).toEqual(["info: Another machine is now the hub.", "before satellite", "listener satellite"]);
    // The unsubscribed listener heard nothing.
    expect(heard).toEqual([]);
  });

  test("a claim after a fetch takes only a vault with no hub", () => {
    const hub = make();
    hub.claimAfterFetch();
    hub.claimAfterFetch();
    expect(readHubClaim(vault)?.machine).toBe("desk");
    expect(calls).toEqual(["info: No machine was the hub yet, so this machine claimed it."]);
  });

  test("a claim that cannot be written goes to the log, and the sync goes on", () => {
    const hub = make();
    rmSync(join(vault, ".eva"), { recursive: true });
    writeFileSync(join(vault, ".eva"), "a file in place of the folder");
    hub.claimAfterFetch();
    expect(calls).toEqual(["warn: The hub claim failed."]);
  });
});
