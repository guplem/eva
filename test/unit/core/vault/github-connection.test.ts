import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadGitHubAccount, saveGitHubAccount } from "../../../../src/core/instance/commit-identity.ts";
import { defaultConfig, engineFolders, homePaths } from "../../../../src/core/settings/home.ts";
import { LiveSettings } from "../../../../src/core/settings/live-settings.ts";
import { GitHubConnection, type GitHubConnectionOptions } from "../../../../src/core/vault/github-connection.ts";
import type { ProcessRunner } from "../../../../src/shared/process-runner.ts";
import { Redactor } from "../../../../src/shared/redaction.ts";
import { fakeGh } from "../../../support/fake-gh.ts";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-github-connection-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

const noProgram: ProcessRunner = { run: () => Promise.reject(new Error("no program")) };

function make(
  runner: ProcessRunner,
  overrides: Partial<GitHubConnectionOptions> = {},
): { github: GitHubConnection; live: LiveSettings; warnings: string[]; saved: string[] } {
  const paths = homePaths(home);
  const live = new LiveSettings({
    paths,
    config: defaultConfig,
    secrets: {},
    redactor: new Redactor(),
    readVaultRemote: () => Promise.resolve(null),
    engines: [],
  });
  const warnings: string[] = [];
  const saved: string[] = [];
  const github = new GitHubConnection({
    paths,
    live,
    runner,
    processEnvironment: {},
    installInputs: () => ({ runner, environment: {}, platform: "linux", arch: "x64", homeFolder: home }),
    saveToken: (token) => Promise.resolve(saved.push(token)),
    // Nothing listens here, so each read of the account fails at once.
    apiBaseUrl: "http://127.0.0.1:9",
    now: () => new Date("2026-10-14T10:30:00Z"),
    redact: (text) => text.replaceAll("example-token", "[redacted]"),
    logger: { log: (_level, message) => warnings.push(message) },
    ...overrides,
  });
  return { github, live, warnings, saved };
}

describe("GitHubConnection", () => {
  test("the browser login saves its token through the callback of a pasted one", async () => {
    const { github, saved } = make(noProgram, {
      // As the device flow does: it shows the code, then waits before each poll.
      browserLogin: async (show, sleep) => {
        show("ABCD-1234", "https://github.com/login/device");
        await sleep(1);
        return "example-token";
      },
    });
    expect(await github.startLogin()).toEqual({ code: "ABCD-1234", url: "https://github.com/login/device" });
    expect(await github.finishLogin()).toEqual({ restartNeeded: true });
    expect(saved).toEqual(["example-token"]);
  });

  test("the default browser login asks GitHub for the code of Eva's OAuth App", async () => {
    // The device flow has no address option here, so the test answers in place of GitHub.
    const asked: string[] = [];
    const fetching = spyOn(globalThis, "fetch").mockImplementation(((url: string | URL | Request) => {
      asked.push(url instanceof Request ? url.url : String(url));
      return Promise.resolve(
        Response.json({ device_code: "example-device", user_code: "ABCD-1234", expires_in: 900, interval: 5 }),
      );
    }) as typeof fetch);
    const { github, saved } = make(noProgram);
    try {
      expect(await github.startLogin()).toEqual({ code: "ABCD-1234", url: "https://github.com/login/device" });
      expect(asked).toEqual(["https://github.com/login/device/code"]);
      expect(saved).toEqual([]);
    } finally {
      github.stop();
      fetching.mockRestore();
    }
  });

  test("a stop ends the login that waits, and saves no token", async () => {
    let confirm: (token: string) => void = () => undefined;
    const { github, saved } = make(noProgram, {
      browserLogin: (show) => {
        show("ABCD-1234", "https://github.com/login/device");
        return new Promise((resolve) => {
          confirm = resolve;
        });
      },
    });
    await github.startLogin();
    const finished = github.finishLogin().then(
      () => "saved",
      () => "stopped",
    );
    github.stop();
    confirm("example-token");
    expect(await finished).toBe("stopped");
    expect(saved).toEqual([]);
  });

  test("a new token whose account cannot be read leaves no old name, and the log says why", async () => {
    const gh = fakeGh(noProgram);
    const { github, live, warnings } = make(gh);
    saveGitHubAccount(homePaths(home), { id: 1, login: "old-user", name: null });
    live.saveSecret("githubToken", "example-token");
    await github.tokenSaved(undefined);
    expect(loadGitHubAccount(homePaths(home))).toBeNull();
    expect(warnings).toEqual(["Eva could not read the GitHub account, so commits keep git's own name."]);
    expect(gh.calls.at(-1)?.command.slice(0, 3)).toEqual(["gh", "auth", "login"]);
  });

  test("the same token again keeps the account while GitHub does not answer", async () => {
    const { github, live } = make(fakeGh(noProgram));
    saveGitHubAccount(homePaths(home), { id: 1, login: "example-user", name: null });
    live.saveSecret("githubToken", "example-token");
    await github.tokenSaved("example-token");
    expect(loadGitHubAccount(homePaths(home))?.login).toBe("example-user");
  });

  test("a login that gh refuses goes to the log without the token", async () => {
    const { github, live, warnings } = make(fakeGh(noProgram, "example-token has no scope"));
    live.saveSecret("githubToken", "example-token");
    await github.tokenSaved("example-token");
    expect(warnings.at(-1)).toStartWith("Eva could not log in the agents' gh.");
    expect(warnings.at(-1)).toContain("[redacted] has no scope");
    expect(warnings.join("\n")).not.toContain("example-token");
  });

  test("a removed token removes the account and logs the agents' gh out", async () => {
    const { github, live } = make(fakeGh(noProgram));
    const hosts = join(engineFolders(homePaths(home)).gh, "hosts.yml");
    live.saveSecret("githubToken", "example-token");
    await github.tokenSaved(undefined);
    expect(await Bun.file(hosts).text()).toContain("github.com");
    saveGitHubAccount(homePaths(home), { id: 1, login: "example-user", name: null });
    live.saveSecret("githubToken", null);
    await github.tokenSaved("example-token");
    expect(loadGitHubAccount(homePaths(home))).toBeNull();
    expect(existsSync(hosts) ? await Bun.file(hosts).text() : "").not.toContain("github.com");
  });
});
