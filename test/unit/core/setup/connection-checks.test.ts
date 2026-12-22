import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveGitHubAccount } from "../../../../src/core/instance/commit-identity.ts";
import { defaultConfig, homePaths, type EvaSecrets } from "../../../../src/core/settings/home.ts";
import { LiveSettings } from "../../../../src/core/settings/live-settings.ts";
import { ConnectionChecks } from "../../../../src/core/setup/connection-checks.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";
import { fakeGh } from "../../../support/fake-gh.ts";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-connection-checks-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

function make(secrets: EvaSecrets = {}): { checks: ConnectionChecks; refreshed: string[] } {
  const paths = homePaths(home);
  const refreshed: string[] = [];
  const checks = new ConnectionChecks({
    vaultPath: null,
    facts: { paths, processEnvironment: {} },
    engines: [],
    runner: fakeGh({ run: () => Promise.reject(new Error("no program")) }),
    live: new LiveSettings({
      paths,
      config: defaultConfig,
      secrets,
      redactor: new Redactor(),
      readVaultRemote: () => Promise.resolve(null),
      engines: [],
    }),
    paths,
    redact: (text) => text,
    now: () => new Date("2026-10-14T10:30:00Z"),
    googleInputs: () => ({ config: defaultConfig.google, client: null, credentialsFolder: home }),
    googleRestartNeeded: () => true,
    refreshGitHubAccount: (token) => {
      refreshed.push(token);
      return Promise.resolve(true);
    },
    // Nothing listens here, so the check fails at once.
    githubApiBaseUrl: "http://127.0.0.1:9",
  });
  return { checks, refreshed };
}

describe("ConnectionChecks", () => {
  test("keeps the last result of each Test with its time", async () => {
    const { checks } = make();
    expect(checks.results().size).toBe(0);
    const result = await checks.run("vault");
    expect(result).toEqual({ ok: false, detail: "No vault is configured." });
    expect([...checks.results()]).toEqual([["vault", { ...result, at: "2026-10-14T10:30:00.000Z" }]]);
  });

  test("a failed Google Test does not ask for a restart", async () => {
    const result = await make().checks.run("google");
    expect(result.ok).toBe(false);
    expect(result.detail).not.toContain("Press Restart Eva");
  });

  test("the GitHub Test reads the account only when Eva has no record of it", async () => {
    const { checks, refreshed } = make({ githubToken: "example-token" });
    await checks.run("vault");
    expect(refreshed).toEqual([]);
    await checks.run("github");
    expect(refreshed).toEqual(["example-token"]);
    saveGitHubAccount(homePaths(home), { id: 1, login: "example-user", name: null });
    await checks.run("github");
    expect(refreshed).toHaveLength(1);
  });

  test("the GitHub Test with no token reads no account", async () => {
    const { checks, refreshed } = make();
    await checks.run("github");
    expect(refreshed).toEqual([]);
  });
});
