/** Tests of what Eva checks in the vault at start: structure, migrations and secret files. The shared setup is in `test/support/eva-testbed.ts` (#1043). */
import type { StartMigrations } from "../../../src/core/migrations/migrations.ts";
import { newestStructureVersion } from "../../../src/core/vault/vault-structure.ts";
import { beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Alert } from "../../../src/core/alerts/alert-center.ts";
import type { Eva } from "../../../src/core/eva.ts";
import { defaultConfig, homePaths } from "../../../src/core/settings/home.ts";
import { templateParts } from "../../../src/core/vault/vault-template.ts";
import { FakeEngine } from "../../support/fake-engine.ts";
import {
  useEvaTestbed,
  clock,
  home,
  sandbox,
  start,
  syncOff,
  syncOn,
  useNewestStructure,
  vault,
  waitFor,
} from "../../support/eva-testbed.ts";

useEvaTestbed();

describe("vault structure (#773)", () => {
  const startMigrations: StartMigrations = { machine: { kind: "done", applied: [], later: [] }, vault: null };
  const structureWarnings = (instance: Eva): unknown[] =>
    instance.status().problemDetails.filter((problem) => problem.key === "vault_structure");

  test("the hub tells the person once for each version, and the first new chat gets the line once", async () => {
    const engine = new FakeEngine();
    const instance = start(engine);
    const alerts: Alert[] = [];
    instance.problems.onAlert((alert) => {
      alerts.push(alert);
    });
    expect(instance.vaultUpgrades.view()).toMatchObject({
      current: 2,
      available: newestStructureVersion,
      canUpgrade: true,
    });
    instance.reportStartMigrations(startMigrations);
    instance.reportStartMigrations(startMigrations);
    const news = alerts.filter((alert) => alert.key === "vault_structure");
    expect(news.map((alert) => alert.level)).toEqual(["warn"]);
    expect(news[0]?.message).toContain("Vault and sync, Vault structure");
    // A restart reads the hub's memory, so the alert does not come again; the warning stays (#801).
    const again = start(engine);
    const later: Alert[] = [];
    again.problems.onAlert((alert) => {
      later.push(alert);
    });
    again.reportStartMigrations(startMigrations);
    expect(later.filter((alert) => alert.key === "vault_structure")).toEqual([]);
    expect(structureWarnings(again)).toHaveLength(1);
    const line = `[Vault structure: version ${String(newestStructureVersion)} is available. This vault is at version 2.`;
    const first = again.chats.createAssistant({ source: "web" });
    await again.sessions.send(first.id, "Hello");
    const second = again.chats.createAssistant({ source: "web" });
    await again.sessions.send(second.id, "Hello again");
    const prompts = engine.requests.map((request) => request.appendSystemPrompt ?? "");
    expect(prompts.filter((prompt) => prompt.includes(line))).toHaveLength(1);
  });

  test("a vault with the newest structure gets no alert, and the card says so", () => {
    useNewestStructure();
    const instance = start(new FakeEngine());
    const alerts: Alert[] = [];
    instance.problems.onAlert((alert) => {
      alerts.push(alert);
    });
    instance.reportStartMigrations(startMigrations);
    expect(alerts.filter((alert) => alert.key === "vault_structure")).toEqual([]);
    expect(instance.vaultUpgrades.view()).toMatchObject({ current: newestStructureVersion, summary: "" });
  });

  test("a read warning goes, and stays gone for that version after a restart (#801)", () => {
    const engine = new FakeEngine();
    const instance = start(engine);
    instance.reportStartMigrations(startMigrations);
    expect(structureWarnings(instance)).toMatchObject([{ level: "warn", hidden: false }]);
    expect(instance.problems.hide("vault_structure")).toBe(true);
    expect(structureWarnings(instance)).toEqual([]);
    expect(instance.problems.history().entries.filter((entry) => entry.key === "vault_structure")).toMatchObject([
      { level: "warn", read: true },
    ]);
    const again = start(engine);
    again.reportStartMigrations(startMigrations);
    expect(structureWarnings(again)).toEqual([]);
  });

  test("marking all as read reads the warning's entry, and the warning stays until a dismiss (#1315)", () => {
    const instance = start(new FakeEngine());
    instance.reportStartMigrations(startMigrations);
    instance.problems.markRead({ all: true });
    expect(structureWarnings(instance)).toMatchObject([{ level: "warn", hidden: false }]);
    expect(instance.problems.history().entries.every((entry) => entry.read)).toBe(true);
  });

  test("a snooze hides the warning but does not close it, so it comes back after a restart (#1315)", () => {
    const engine = new FakeEngine();
    const instance = start(engine);
    instance.reportStartMigrations(startMigrations);
    const until = new Date(clock.getTime() + 60 * 60_000).toISOString();
    expect(instance.problems.snooze("vault_structure", until)).toBe("snoozed");
    expect(structureWarnings(instance)).toMatchObject([{ hidden: true }]);
    const again = start(engine);
    again.reportStartMigrations(startMigrations);
    expect(structureWarnings(again)).toMatchObject([{ level: "warn" }]);
  });

  test("the warning clears when the vault reaches the newest structure, with no resolved alert (#801)", async () => {
    const instance = start(new FakeEngine());
    const alerts: Alert[] = [];
    instance.problems.onAlert((alert) => {
      alerts.push(alert);
    });
    instance.reportStartMigrations(startMigrations);
    // As `eva vault-upgrade finish` records it; a step that fails still looks again.
    sandbox.write(vault, ".eva/vault-structure.json", JSON.stringify({ version: newestStructureVersion }));
    await instance.vaultUpgrades.run("finish").catch(() => undefined);
    expect(structureWarnings(instance)).toEqual([]);
    expect(alerts.filter((alert) => alert.key === "vault_structure").map((alert) => alert.level)).toEqual(["warn"]);
    // An undo takes the vault back: the warning that was never read comes back, unsent.
    sandbox.write(vault, ".eva/vault-structure.json", JSON.stringify({ version: 2 }));
    await instance.vaultUpgrades.run("undo").catch(() => undefined);
    expect(structureWarnings(instance)).toHaveLength(1);
    expect(alerts.filter((alert) => alert.key === "vault_structure")).toHaveLength(1);
  });

  test("a hub that cannot record the alert still shows the warning, unsent (#801)", () => {
    // A folder in place of the state file makes each write fail.
    mkdirSync(homePaths(home).vaultStructureState, { recursive: true });
    const instance = start(new FakeEngine());
    const alerts: Alert[] = [];
    instance.problems.onAlert((alert) => {
      alerts.push(alert);
    });
    instance.reportStartMigrations(startMigrations);
    expect(alerts.filter((alert) => alert.key === "vault_structure")).toEqual([]);
    expect(structureWarnings(instance)).toHaveLength(1);
  });

  test("a satellite shows no warning (#801)", () => {
    sandbox.write(vault, ".eva/hub.json", JSON.stringify({ machine: "other-pc", since: "" }));
    const instance = start(new FakeEngine(), { machineName: "example-pc" });
    instance.reportStartMigrations(startMigrations);
    expect(instance.hub.role()).toBe("satellite");
    expect(structureWarnings(instance)).toEqual([]);
  });
});

describe("migrations (#119)", () => {
  function collectAlerts(instance: Eva): Alert[] {
    const alerts: Alert[] = [];
    instance.problems.onAlert((alert) => {
      alerts.push(alert);
    });
    return alerts;
  }
  const futureRecord = JSON.stringify({ applied: [{ id: "2099-01-01-from-the-future", at: "", version: "9.0.0" }] });
  // A vault with the newest structure, so no vault structure alert mixes in.
  beforeEach(() => {
    useNewestStructure();
  });

  test("a vault that needs a newer Eva makes the update install at least that version, past the policy", async () => {
    sandbox.write(
      vault,
      ".eva/migrations.json",
      JSON.stringify({ applied: [{ id: "2099-01-01-from-the-future", at: "", version: "0.3.0" }] }),
    );
    const releases = [
      { version: "1.0.0", notes: "" },
      { version: "0.3.0", notes: "" },
      { version: "0.2.1", notes: "" },
    ];
    const instance = start(
      new FakeEngine(),
      { updates: { ...defaultConfig.updates, install: "patch" } },
      {
        updateChannel: {
          kind: "executable",
          check: () => Promise.resolve({ current: "0.2.0", latest: "1.0.0", available: true, releases }),
          apply: () => Promise.resolve({ current: "0.2.0", latest: "0.3.0", available: false, releases: [] }),
        },
      },
    );
    expect(await instance.updates.check()).toMatchObject({ target: "0.3.0", heldBack: "1.0.0" });
  });

  test("a computer where the shell of a Project chat has no wall says so at start, with why (#711)", async () => {
    const instance = start(
      new FakeEngine(),
      {},
      {
        shellWallGap: () =>
          Promise.resolve({ reason: "The shell sandbox needs bubblewrap.", fixable: true, piOnly: false }),
      },
    );
    const alerts = collectAlerts(instance);
    instance.reportStartMigrations({
      machine: { kind: "done", applied: [], later: [] },
      vault: { kind: "done", applied: [], later: [] },
    });
    await Promise.resolve();
    expect(alerts.find((alert) => alert.key === "shell_wall")).toMatchObject({ level: "warn" });
    expect(alerts.find((alert) => alert.key === "shell_wall")?.message).toContain("bubblewrap");
  });

  test("a computer with only pi checks the sandbox too, and the notice names pi chats (#759)", async () => {
    const engine = new FakeEngine();
    // Only the engine's name matters here: the start check runs for each engine with a Project shell.
    Object.defineProperty(engine, "name", { value: "pi" });
    const instance = start(
      engine,
      {},
      {
        shellWallGap: () =>
          Promise.resolve({ reason: "pi's shell sandbox needs ripgrep.", fixable: true, piOnly: true }),
      },
    );
    const alerts = collectAlerts(instance);
    instance.reportStartMigrations({
      machine: { kind: "done", applied: [], later: [] },
      vault: { kind: "done", applied: [], later: [] },
    });
    await Promise.resolve();
    expect(alerts.find((alert) => alert.key === "shell_wall")?.message).toContain("The shell of a pi Project chat");
  });

  test("Eva's AppArmor profile, left over next to the system's own, is a problem of its own (#903)", async () => {
    const instance = start(
      new FakeEngine(),
      {},
      { shellWallGap: () => Promise.resolve(null), bwrapProfileLeft: () => true },
    );
    const alerts = collectAlerts(instance);
    instance.reportStartMigrations({
      machine: { kind: "done", applied: [], later: [] },
      vault: { kind: "done", applied: [], later: [] },
    });
    await Promise.resolve();
    expect(alerts.find((alert) => alert.key === "bwrap_profile_left")).toMatchObject({ level: "warn" });
    // The wall works with either profile, so the shell gap stays closed.
    expect(instance.status().problemDetails.some((problem) => problem.key === "shell_wall")).toBe(false);
  });

  test("with no leftover AppArmor profile, Eva reports no such problem (#903)", async () => {
    const instance = start(
      new FakeEngine(),
      {},
      { shellWallGap: () => Promise.resolve(null), bwrapProfileLeft: () => false },
    );
    instance.reportStartMigrations({
      machine: { kind: "done", applied: [], later: [] },
      vault: { kind: "done", applied: [], later: [] },
    });
    await Promise.resolve();
    expect(instance.status().problemDetails.some((problem) => problem.key === "bwrap_profile_left")).toBe(false);
  });

  test("a gap that the person cannot fix, as on Windows, is news and not a problem that stays open (#825)", async () => {
    const instance = start(
      new FakeEngine(),
      {},
      {
        shellWallGap: () =>
          Promise.resolve({ reason: "Eva has no shell sandbox on Windows.", fixable: false, piOnly: false }),
      },
    );
    const alerts = collectAlerts(instance);
    instance.reportStartMigrations({
      machine: { kind: "done", applied: [], later: [] },
      vault: { kind: "done", applied: [], later: [] },
    });
    await Promise.resolve();
    expect(alerts.filter((alert) => alert.key === "shell_wall").map((alert) => alert.level)).toEqual(["news"]);
    expect(instance.status().problemDetails.some((problem) => problem.key === "shell_wall")).toBe(false);
  });

  test("at start, Eva syncs the vault in the Windows Search index, and warns when Windows Search hangs (#942)", async () => {
    const vaults: string[] = [];
    const instance = start(
      new FakeEngine(),
      {},
      {
        searchIndex: (vaultPath) => {
          vaults.push(vaultPath);
          return Promise.resolve({ kind: "timeout" });
        },
      },
    );
    const alerts = collectAlerts(instance);
    instance.reportStartMigrations({
      machine: { kind: "done", applied: [], later: [] },
      vault: { kind: "done", applied: [], later: [] },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(vaults).toHaveLength(1);
    expect(alerts.find((alert) => alert.key === "windows_search")).toMatchObject({ level: "warn" });
  });

  test("a Windows Search sync that works, or a Windows Search that is off, is no problem (#942)", async () => {
    for (const result of [
      { kind: "synced", added: 2, removed: 0 },
      { kind: "unavailable", reason: "The service is off." },
    ] as const) {
      const instance = start(new FakeEngine(), {}, { searchIndex: () => Promise.resolve(result) });
      instance.reportStartMigrations({
        machine: { kind: "done", applied: [], later: [] },
        vault: { kind: "done", applied: [], later: [] },
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(instance.status().problemDetails.some((problem) => problem.key === "windows_search")).toBe(false);
    }
  });

  test("a failed migration at start sends an alert with its id and the error", () => {
    const instance = start(new FakeEngine(), { machineName: "example-pc" });
    const alerts = collectAlerts(instance);
    instance.reportStartMigrations({
      machine: { kind: "failed", applied: [], id: "2026-10-20-example", reason: "disk is full" },
      vault: { kind: "done", applied: [], later: [] },
    });
    expect(alerts.map((alert) => [alert.key, alert.level])).toEqual([["migration_failed:machine", "error"]]);
    expect(alerts[0]?.message).toContain("2026-10-20-example");
    expect(alerts[0]?.message).toContain("disk is full");
  });

  test("after the vault migrations, the hub brings the template parts up to date", () => {
    const instance = start(new FakeEngine(), { machineName: "example-pc" });
    const alerts = collectAlerts(instance);
    instance.reportStartMigrations({
      machine: { kind: "done", applied: [], later: [] },
      vault: { kind: "done", applied: [], later: [] },
    });
    expect(existsSync(join(vault, ".eva", "settings", "text-actions", "Polish.md"))).toBe(true);
    expect(instance.templateParts.list()?.parts.map((part) => [part.name, part.state])).toEqual([
      [".eva", "current"],
      ["Summary", "current"],
      ["Polish", "current"],
    ]);
    expect(instance.templateParts.list()?.canChoose).toBe(true);
    expect(alerts).toEqual([]);
  });

  test("a template part that the person changed waits for their choice, with an alert", () => {
    sandbox.write(vault, ".eva/settings/text-actions/Polish.md", "# My own text action\n");
    const instance = start(new FakeEngine(), { machineName: "example-pc" });
    const alerts = collectAlerts(instance);
    instance.reportStartMigrations({
      machine: { kind: "done", applied: [], later: [] },
      vault: { kind: "done", applied: [], later: [] },
    });
    expect(alerts.map((alert) => [alert.key, alert.level])).toEqual([["template_alignment", "warn"]]);
    expect(readFileSync(join(vault, ".eva", "settings", "text-actions", "Polish.md"), "utf-8")).toBe(
      "# My own text action\n",
    );
    const parts = instance.templateParts.choose(".eva/settings/text-actions/Polish.md", "mine");
    expect(parts.find((part) => part.name === "Polish")?.state).toBe("kept");
    expect(alerts.map((alert) => alert.level)).toEqual(["warn", "resolved"]);
  });

  test("a satellite leaves the template parts alone", () => {
    const instance = start(new FakeEngine());
    instance.reportStartMigrations({ machine: { kind: "done", applied: [], later: [] }, vault: null });
    expect(existsSync(join(vault, ".eva", "settings", "text-actions", "Polish.md"))).toBe(false);
  });

  test("a satellite shows the template parts but leaves the choice to the hub", () => {
    sandbox.write(vault, ".eva/hub.json", JSON.stringify({ machine: "other-pc", since: "" }));
    sandbox.write(vault, ".eva/settings/text-actions/Polish.md", "# My own text action\n");
    const instance = start(new FakeEngine(), { machineName: "example-pc" });
    expect(instance.templateParts.list()?.canChoose).toBe(false);
    expect(() => instance.templateParts.choose(".eva/settings/text-actions/Polish.md", "new")).toThrow("hub");
  });

  test("the alert of a part clears after a sync that brings the person's fix", async () => {
    sandbox.write(vault, ".eva/settings/text-actions/Polish.md", "# My own text action\n");
    const instance = start(new FakeEngine(), { machineName: "example-pc" });
    const alerts = collectAlerts(instance);
    instance.reportStartMigrations({
      machine: { kind: "done", applied: [], later: [] },
      vault: { kind: "done", applied: [], later: [] },
    });
    expect(alerts.map((alert) => alert.level)).toEqual(["warn"]);
    sandbox.write(
      vault,
      ".eva/settings/text-actions/Polish.md",
      templateParts[".eva/settings/text-actions/Polish.md"] ?? "",
    );
    await instance.vault.syncNow();
    expect(alerts.map((alert) => alert.level)).toEqual(["warn", "resolved"]);
  });

  test("only the hub sends the alerts to the devices, as only the hub runs Telegram", async () => {
    const pushed: string[] = [];
    const pushSender = (request: { endpoint: string }): Promise<number> => {
      pushed.push(request.endpoint);
      return Promise.resolve(201);
    };
    const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/a", keys: { p256dh: "k", auth: "a" } };
    const hub = start(new FakeEngine(), { machineName: "example-pc" }, { pushSender });
    hub.push.subscribe(subscription, "Phone", null);
    hub.problems.report("example", { level: "warn", message: "Broke.", resolvedMessage: "Fixed." });
    await Bun.sleep(10);
    expect(pushed).toHaveLength(1);

    sandbox.write(vault, ".eva/hub.json", JSON.stringify({ machine: "other-pc", since: "" }));
    const satellite = start(new FakeEngine(), { machineName: "example-pc" }, { pushSender });
    satellite.problems.report("other", { level: "warn", message: "Broke.", resolvedMessage: "Fixed." });
    await Bun.sleep(10);
    expect(pushed).toHaveLength(1);
    expect(satellite.push.key().isHub).toBe(false);
  });

  test("a finished turn goes to each device that picked replies and shows no page of the chat, also on a satellite", async () => {
    const pushed: string[] = [];
    const pushSender = (request: { endpoint: string }): Promise<number> => {
      pushed.push(request.endpoint);
      return Promise.resolve(201);
    };
    const phone = { endpoint: "https://fcm.googleapis.com/fcm/send/phone", keys: { p256dh: "k", auth: "a" } };
    const laptop = { endpoint: "https://fcm.googleapis.com/fcm/send/laptop", keys: { p256dh: "k", auth: "a" } };
    const desk = { endpoint: "https://fcm.googleapis.com/fcm/send/desk", keys: { p256dh: "k", auth: "a" } };
    const tablet = { endpoint: "https://fcm.googleapis.com/fcm/send/tablet", keys: { p256dh: "k", auth: "a" } };
    sandbox.write(vault, ".eva/hub.json", JSON.stringify({ machine: "other-pc", since: "" }));
    const instance = start(
      new FakeEngine((request) => FakeEngine.answer(request, "The report is ready.")),
      { machineName: "example-pc", sync: syncOff },
      { pushSender },
    );
    instance.push.subscribe(phone, "Phone", null);
    instance.push.subscribe(laptop, "Laptop", null);
    instance.push.subscribe(desk, "Desk", null);
    instance.push.subscribe(tablet, "Tablet", null);
    instance.push.setKinds(laptop.endpoint, ["alerts"]);
    const session = instance.chats.createAssistant({ source: "web", title: "Weekly report" });
    instance.push.markInView(desk.endpoint, "desk-tab", true, [session.id]);
    // A page in view on another chat still gets the answer of this one (#614).
    instance.push.markInView(tablet.endpoint, "tablet-tab", true, ["other-chat"]);
    await instance.sessions.send(session.id, "Write the report.", "api");
    await Bun.sleep(10);
    expect(pushed).toEqual([phone.endpoint, tablet.endpoint]);
    expect(instance.push.recent(laptop.endpoint)).toEqual([]);
    expect(instance.push.recent(phone.endpoint)).toMatchObject([
      {
        key: `chat:${session.id}`,
        title: "Weekly report",
        message: "The report is ready.",
        url: `/#/chat/${session.id}`,
      },
    ]);
  });

  test("a finished turn goes to no device while the person reads its chat on any device (#1136)", async () => {
    const pushed: string[] = [];
    const pushSender = (request: { endpoint: string }): Promise<number> => {
      pushed.push(request.endpoint);
      return Promise.resolve(201);
    };
    const phone = { endpoint: "https://fcm.googleapis.com/fcm/send/phone", keys: { p256dh: "k", auth: "a" } };
    const instance = start(
      new FakeEngine((request) => FakeEngine.answer(request, "The report is ready.")),
      { machineName: "example-pc", sync: syncOff },
      { pushSender },
    );
    instance.push.subscribe(phone, "Phone", null);
    const session = instance.chats.createAssistant({ source: "web", title: "Weekly report" });
    // The computer gets no notifications, so its page claims with no push address.
    instance.push.markInView(null, "desk-tab", true, [session.id], true);
    await instance.sessions.send(session.id, "Write the report.", "api");
    await Bun.sleep(10);
    expect(pushed).toEqual([]);
    // The person left the computer: the page is still in front, but nobody reads it.
    instance.push.markInView(null, "desk-tab", true, [session.id], false);
    await instance.sessions.send(session.id, "Write it again.", "api");
    await Bun.sleep(10);
    expect(pushed).toEqual([phone.endpoint]);
  });

  test("a removed device login loses its notifications", () => {
    const instance = start(new FakeEngine());
    instance.deviceLogins.attachApprover({ name: "Test", canApprove: () => true, ask: () => undefined });
    const request = instance.deviceLogins.request("owner", "Phone");
    instance.deviceLogins.answer(request.id, "allow");
    const state = instance.deviceLogins.check(request.id, "owner");
    const token = state.state === "allowed" ? state.token : "";
    instance.push.subscribe(
      { endpoint: "https://fcm.googleapis.com/fcm/send/a", keys: { p256dh: "k", auth: "a" } },
      "Phone",
      token,
    );
    instance.deviceLogins.forget(token);
    expect(instance.push.devices()).toEqual([]);
  });

  test("a machine record from a newer Eva sends an alert, and a satellite reports no vault run", () => {
    const instance = start(new FakeEngine());
    const alerts = collectAlerts(instance);
    instance.reportStartMigrations({
      machine: { kind: "ahead", unknown: ["2099-01-01-from-the-future"] },
      vault: null,
    });
    expect(alerts.map((alert) => [alert.key, alert.level])).toEqual([["machine_ahead", "warn"]]);
  });

  test("a vault that a newer Eva migrated raises one alert with the computer and the versions, until it clears", async () => {
    sandbox.write(vault, ".eva/migrations.json", futureRecord);
    const instance = start(new FakeEngine(), { machineName: "example-pc" });
    const alerts = collectAlerts(instance);
    instance.reportStartMigrations({
      machine: { kind: "done", applied: [], later: [] },
      vault: { kind: "ahead", unknown: ["2099-01-01-from-the-future"] },
    });
    expect(alerts.map((alert) => [alert.key, alert.level])).toEqual([["vault_ahead", "warn"]]);
    expect(alerts[0]?.message).toContain("example-pc");
    expect(alerts[0]?.message).toContain("9.0.0");
    expect(instance.status().problems).toEqual([alerts[0]?.message ?? ""]);
    await instance.vault.syncNow();
    expect(alerts).toHaveLength(1);
    rmSync(join(vault, ".eva", "migrations.json"));
    await instance.vault.syncNow();
    expect(alerts.map((alert) => alert.level)).toEqual(["warn", "resolved"]);
  });

  test("a machine that becomes the hub runs the vault migrations", async () => {
    sandbox.write(vault, ".eva/hub.json", JSON.stringify({ machine: "other-pc", since: "" }));
    sandbox.write(
      vault,
      ".eva/settings.json",
      JSON.stringify({ trust: { trustedRepositoryOwners: ["example-owner"] } }),
    );
    const instance = start(new FakeEngine(), { machineName: "example-pc" });
    expect(instance.hub.role()).toBe("satellite");
    await instance.becomeHub();
    expect(instance.hub.role()).toBe("hub");
    expect(JSON.parse(readFileSync(join(vault, ".eva", "settings", "settings.json"), "utf-8"))).toEqual({});
    expect(existsSync(join(vault, ".eva", "settings.json"))).toBe(false);
    expect(existsSync(join(vault, ".eva", "migrations.json"))).toBe(true);
    expect(existsSync(join(vault, ".eva", "settings", "text-actions", "Polish.md"))).toBe(true);
  });

  test("a machine that is behind the vault cannot become the hub", async () => {
    sandbox.write(vault, ".eva/hub.json", JSON.stringify({ machine: "other-pc", since: "" }));
    sandbox.write(vault, ".eva/migrations.json", futureRecord);
    const instance = start(new FakeEngine(), { machineName: "example-pc" });
    let caught: unknown = null;
    try {
      await instance.becomeHub();
    } catch (error) {
      caught = error;
    }
    expect((caught as Error).message).toContain("9.0.0");
    expect(instance.hub.role()).toBe("satellite");
  });
});

describe("the vault's secret files at start (#707)", () => {
  test("a secret file that a commit holds in plain text is encrypted at start, such as after an update", async () => {
    sandbox.write(vault, "deploy/id.key", "PRIVATE\n");
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "before the update");
    const instance = start(new FakeEngine());
    instance.reportStartMigrations({
      machine: { kind: "done", applied: [], later: [] },
      vault: { kind: "done", applied: [], later: [] },
    });
    await waitFor(() => readFileSync(join(vault, "deploy/id.key"), "utf8").startsWith("Encrypted by Eva."));
  });
});

describe("vault places (#1183)", () => {
  const startMigrations: StartMigrations = { machine: { kind: "done", applied: [], later: [] }, vault: null };
  const placesWarnings = (instance: Eva): { message: string }[] =>
    instance.status().problemDetails.filter((problem) => problem.key === "vault_places");
  /** A complete vault of the newest structure, as setup makes it. */
  const completeVault = useNewestStructure;

  test("a complete vault shows no warning and no chat line", async () => {
    completeVault();
    const engine = new FakeEngine();
    const instance = start(engine);
    instance.reportStartMigrations(startMigrations);
    expect(placesWarnings(instance)).toEqual([]);
    const chat = instance.chats.createAssistant({ source: "web" });
    await instance.sessions.send(chat.id, "Hello");
    expect(engine.requests[0]?.appendSystemPrompt).not.toContain("[Vault places missing");
  });

  test("a vault that lacks places warns at start, tells each new chat, and Create them fixes it", async () => {
    completeVault();
    rmSync(join(vault, "Projects"), { recursive: true });
    rmSync(join(vault, "Life", "Cases"), { recursive: true });
    const engine = new FakeEngine();
    const instance = start(engine);
    const alerts: Alert[] = [];
    instance.problems.onAlert((alert) => {
      alerts.push(alert);
    });
    instance.reportStartMigrations(startMigrations);
    expect(placesWarnings(instance)).toHaveLength(1);
    expect(placesWarnings(instance)[0]?.message).toContain("Projects/, Life/Cases/");
    expect(alerts.filter((alert) => alert.key === "vault_places").map((alert) => alert.level)).toEqual(["warn"]);
    const first = instance.chats.createAssistant({ source: "web" });
    await instance.sessions.send(first.id, "Hello");
    const second = instance.chats.createAssistant({ source: "web" });
    await instance.sessions.send(second.id, "Hello again");
    const line = "[Vault places missing: Projects/, Life/Cases/.";
    expect(engine.requests.filter((request) => (request.appendSystemPrompt ?? "").includes(line))).toHaveLength(2);

    const result = await instance.vaultPlaces.create();
    expect(result.created).toEqual(["Projects/AGENTS.md", "Life/Cases/AGENTS.md"]);
    expect(result.missing).toEqual([]);
    expect(existsSync(join(vault, "Life", "Cases", "AGENTS.md"))).toBe(true);
    expect(placesWarnings(instance)).toEqual([]);
    expect(alerts.filter((alert) => alert.key === "vault_places").map((alert) => alert.level)).toEqual([
      "warn",
      "resolved",
    ]);
  });

  test("another location for a missing place clears the warning", () => {
    completeVault();
    rmSync(join(vault, "Life", "Cases"), { recursive: true });
    sandbox.write(vault, "Admin/Cases/AGENTS.md", "# Cases\n");
    const instance = start(new FakeEngine());
    instance.reportStartMigrations(startMigrations);
    expect(placesWarnings(instance)).toHaveLength(1);
    instance.settings.update({ lifePlaces: { cases: "Admin/Cases" } });
    expect(placesWarnings(instance)).toEqual([]);
  });

  test("a satellite warns on its own pages, and its report leaves the warning out", async () => {
    completeVault();
    rmSync(join(vault, "Projects"), { recursive: true });
    sandbox.write(vault, ".eva/hub.json", JSON.stringify({ machine: "other-pc", since: "" }));
    const instance = start(new FakeEngine(), { machineName: "example-pc" });
    instance.reportStartMigrations(startMigrations);
    expect(placesWarnings(instance)).toHaveLength(1);
    await instance.vault.syncNow();
    const report = JSON.parse(readFileSync(join(vault, ".eva", "machines", "example-pc.json"), "utf-8")) as {
      problems: { key: string }[];
    };
    expect(report.problems.map((problem) => problem.key)).not.toContain("vault_places");
  });

  test("Create them commits the new places, on a satellite too", async () => {
    completeVault();
    rmSync(join(vault, "Projects"), { recursive: true });
    sandbox.write(vault, ".eva/hub.json", JSON.stringify({ machine: "other-pc", since: "" }));
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "a satellite vault");
    // With sync off, the person commits by hand, as with every other change of Eva.
    const instance = start(new FakeEngine(), { machineName: "example-pc", sync: syncOn });
    instance.reportStartMigrations(startMigrations);
    const result = await instance.vaultPlaces.create();
    expect(result.created).toEqual(["Projects/AGENTS.md"]);
    expect(sandbox.git(vault, "status", "--porcelain", "--", "Projects")).toBe("");
    expect(sandbox.git(vault, "log", "--name-only", "--format=", "-1", "--", "Projects")).toContain(
      "Projects/AGENTS.md",
    );
  });

  test("each sync checks the vault again: a place that another computer removed shows up", async () => {
    completeVault();
    const instance = start(new FakeEngine(), { sync: syncOn });
    instance.reportStartMigrations(startMigrations);
    expect(placesWarnings(instance)).toEqual([]);
    sandbox.git(vault, "rm", "-q", "-r", "Projects");
    sandbox.git(vault, "commit", "-q", "-m", "another computer removed Projects");
    await instance.vault.syncNow();
    expect(placesWarnings(instance)[0]?.message).toContain("Projects/");
  });

  test("Create them in a chat writes inside the turn, and the turn's end commits it", async () => {
    completeVault();
    rmSync(join(vault, "Projects"), { recursive: true });
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "a vault without Projects");
    let created: readonly string[] = [];
    // The chat runs `eva vault-places create` while its own turn holds the vault.
    const engine = new FakeEngine(async function* (request) {
      created = (await instance.vaultPlaces.create()).created;
      yield* FakeEngine.answer(request, "Created them.");
    });
    const instance = start(engine, { sync: syncOn });
    instance.reportStartMigrations(startMigrations);
    const chat = instance.chats.createAssistant({ source: "web" });
    await instance.sessions.send(chat.id, "Create the missing places");
    await waitFor(() => sandbox.git(vault, "status", "--porcelain", "--", "Projects") === "");
    expect(created).toEqual(["Projects/AGENTS.md"]);
    expect(sandbox.git(vault, "log", "--name-only", "--format=", "-1", "--", "Projects")).toContain(
      "Projects/AGENTS.md",
    );
    expect(placesWarnings(instance)).toEqual([]);
  });

  test("a vault folder without git gets the same check", () => {
    completeVault();
    rmSync(join(vault, "Projects"), { recursive: true });
    rmSync(join(vault, ".git"), { recursive: true, force: true });
    const instance = start(new FakeEngine());
    instance.reportStartMigrations(startMigrations);
    expect(placesWarnings(instance)[0]?.message).toContain("Projects/");
  });

  test("Create them waits while a vault upgrade is open", async () => {
    completeVault();
    rmSync(join(vault, "Projects"), { recursive: true });
    const instance = start(new FakeEngine());
    instance.reportStartMigrations(startMigrations);
    sandbox.git(vault, "checkout", "-q", "-b", "upgrade-v99");
    // The upgrade owns the vault: its own steps report the places after it ends.
    expect(instance.vaultPlaces.missing()).toBeNull();
    let code: unknown;
    await instance.vaultPlaces.create().catch((error: unknown) => {
      code = (error as { code?: unknown }).code;
    });
    expect(code).toBe("vault_upgrade_refused");
    expect(existsSync(join(vault, "Projects"))).toBe(false);
  });
});
