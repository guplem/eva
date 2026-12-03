import { describe, expect, test } from "bun:test";
import { checkNames } from "../../../../src/core/checks.ts";
import type { RemoteAccess } from "../../../../src/core/remote-access/remote-access.ts";
import { chatBlocker, missingSteps, setupProgress, type ProgressInput } from "../../../../src/core/setup/progress.ts";

const ready: RemoteAccess = {
  url: "https://eva.example-tailnet.ts.net",
  problem: null,
  step: "ready",
  link: null,
  account: "owner@example.com",
};

const fresh: ProgressInput = {
  engines: [
    { name: "claude-code", found: true, loggedIn: false },
    { name: "pi", found: true, loggedIn: false },
  ],
  defaultEngine: "claude-code",
  vaultPath: null,
  githubToken: false,
  githubCli: false,
  remoteAccess: { url: null, problem: null, step: "sign_in", link: "https://login.tailscale.com/a/x", account: null },
  devices: 0,
  telegram: { token: false, paired: false, dismissed: false },
  google: false,
  checks: {},
};

function step(input: ProgressInput, key: string): ReturnType<typeof setupProgress>[number] | undefined {
  return setupProgress(input).find((found) => found.key === key);
}

describe("setupProgress", () => {
  test("a new machine misses the engine login, the vault, Tailscale and a device; the rest is optional", () => {
    const steps = setupProgress(fresh);
    // GitHub comes before the vault: its login lists the repositories to pick the vault from.
    // The engine comes after the steps that make Eva reachable (#918).
    expect(steps.map((found) => [found.key, found.state])).toEqual([
      ["github", "optional"],
      ["vault", "missing"],
      ["remoteAccess", "missing"],
      ["device", "missing"],
      ["engine", "missing"],
      ["google", "optional"],
      ["telegram", "optional"],
    ]);
    expect(missingSteps(steps)).toBe(4);
    expect(step(fresh, "engine")?.detail).toContain("Start the login");
    expect(step(fresh, "engine")?.detail).toContain("claude setup-token");
    // A key of another provider has a way with Claude Code too (#1215).
    expect(step(fresh, "engine")?.detail).toContain("Claude Code with another provider");
    expect(step(fresh, "remoteAccess")?.detail).toContain("Sign in to Tailscale");
    expect(step(fresh, "engine")?.detail).not.toContain("eva setup");
    expect(step(fresh, "device")?.detail).toContain("eva devices allow");
    expect(step(fresh, "github")?.detail).toBe(
      "A vault on this computer alone, or a public one, needs no GitHub login.",
    );
  });

  test("everything set up: no step is missing, and each check shows its last result", () => {
    const done: ProgressInput = {
      ...fresh,
      engines: [
        { name: "claude-code", found: true, loggedIn: true },
        { name: "pi", found: true, loggedIn: false },
      ],
      vaultPath: "/vaults/eva",
      githubToken: true,
      githubCli: true,
      remoteAccess: ready,
      devices: 2,
      telegram: { token: true, paired: true, dismissed: false },
      google: true,
      checks: { "claude-code": { ok: true, detail: "Claude Code answered.", at: "2026-10-18T10:00:00.000Z" } },
    };
    const steps = setupProgress(done);
    expect(steps.every((found) => found.state === "done")).toBe(true);
    expect(missingSteps(steps)).toBe(0);
    expect(step(done, "engine")).toMatchObject({ check: "claude-code", lastCheck: { ok: true } });
    expect(step(done, "vault")).toMatchObject({ check: "vault", lastCheck: null });
    expect(step(done, "remoteAccess")?.detail).toContain("https://eva.example-tailnet.ts.net");
  });

  test("a token without the agents' gh login leaves the GitHub step to do (#244)", () => {
    const github = step({ ...fresh, githubToken: true }, "github");
    expect(github?.state).toBe("missing");
    expect(github?.detail).toContain("Log in with GitHub");
    // A hand-made gh login with no token for Eva leaves the step optional: the vault needs the token.
    expect(step({ ...fresh, githubCli: true }, "github")?.state).toBe("optional");
  });

  test("the engine step is done with either engine's login, and tests that engine", () => {
    const piOnly: ProgressInput = {
      ...fresh,
      engines: [
        { name: "claude-code", found: true, loggedIn: false },
        { name: "pi", found: true, loggedIn: true },
      ],
    };
    expect(step(piOnly, "engine")).toMatchObject({ state: "done", check: "pi" });
  });

  test("with no engine program, the step points to the Install button on the page", () => {
    const none: ProgressInput = {
      ...fresh,
      engines: [
        { name: "claude-code", found: false, loggedIn: false },
        { name: "pi", found: false, loggedIn: false },
      ],
    };
    expect(step(none, "engine")?.detail).toContain("Install Claude Code");
    expect(step(none, "engine")?.detail).not.toContain("eva setup");
  });

  test("with pi alone, the step offers the pi login or the Claude Code install, never a missing login", () => {
    const piOnly: ProgressInput = {
      ...fresh,
      engines: [
        { name: "claude-code", found: false, loggedIn: false },
        { name: "pi", found: true, loggedIn: false },
      ],
    };
    expect(step(piOnly, "engine")?.detail).toContain("log in on the pi card");
    expect(step(piOnly, "engine")?.detail).not.toContain("/login");
    expect(step(piOnly, "engine")?.detail).toContain("Install Claude Code");
    expect(step(piOnly, "engine")?.detail).not.toContain("Start the login");
  });

  test("a missing vault leads to this page, not to a terminal", () => {
    expect(step(fresh, "vault")?.detail).toContain("Pick it from your GitHub repositories");
    expect(step(fresh, "vault")?.detail).not.toContain("eva setup");
  });

  test("phone access that is off is optional; a bot with no paired chat says how to pair", () => {
    const input: ProgressInput = {
      ...fresh,
      remoteAccess: null,
      telegram: { token: true, paired: false, dismissed: false },
    };
    expect(step(input, "remoteAccess")?.state).toBe("optional");
    expect(step(input, "telegram")).toMatchObject({
      state: "optional",
      detail: expect.stringContaining("pairing code") as string,
    });
  });

  test("a person who does not use Telegram skips its step; the step stays in the list (#920, #930)", () => {
    const dismissed: ProgressInput = { ...fresh, telegram: { token: false, paired: false, dismissed: true } };
    expect(step(dismissed, "telegram")).toMatchObject({ state: "optional", skipped: true });
    expect(setupProgress(dismissed)).toHaveLength(setupProgress(fresh).length);
    expect(step(fresh, "telegram")?.skipped).toBe(false);
  });

  test("a saved bot token ends the skip: the person uses Telegram after all", () => {
    const withBot: ProgressInput = { ...fresh, telegram: { token: true, paired: false, dismissed: true } };
    expect(step(withBot, "telegram")).toMatchObject({ state: "optional", skipped: false });
  });
});

describe("chatBlocker", () => {
  const engineReady: ProgressInput["engines"] = [
    { name: "claude-code", found: true, loggedIn: true },
    { name: "pi", found: true, loggedIn: false },
  ];

  test("names the vault first, then the engine, the two steps that a chat needs, in the setup order", () => {
    expect(chatBlocker(setupProgress(fresh))).toBe("vault");
    expect(chatBlocker(setupProgress({ ...fresh, vaultPath: "/vaults/eva" }))).toBe("engine");
    expect(chatBlocker(setupProgress({ ...fresh, engines: engineReady }))).toBe("vault");
  });

  test("ignores the optional and the phone steps, even when they are missing", () => {
    const steps = setupProgress({ ...fresh, engines: engineReady, vaultPath: "/vaults/eva" });
    expect(missingSteps(steps)).toBeGreaterThan(0);
    expect(chatBlocker(steps)).toBeNull();
  });
});

describe("the steps and the checks", () => {
  test("every check behind a Test button belongs to a step, so a new check cannot be forgotten", () => {
    const checks = new Set(setupProgress(fresh).map((found) => found.check));
    // The engine step tests one engine at a time: the other one when only it has a login.
    const piFirst = setupProgress({ ...fresh, defaultEngine: "pi" }).map((found) => found.check);
    for (const name of checkNames) expect(checks.has(name) || piFirst.includes(name)).toBe(true);
  });

  test("with phone access off, a device is optional; the count reads well", () => {
    expect(step({ ...fresh, remoteAccess: null }, "device")?.state).toBe("optional");
    expect(step({ ...fresh, devices: 1 }, "device")?.detail).toBe("1 device can open Eva.");
    expect(step({ ...fresh, devices: 2 }, "device")?.detail).toBe("2 devices can open Eva.");
  });
});
