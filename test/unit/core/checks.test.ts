import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCheck, type CheckInputs } from "../../../src/core/checks.ts";
import { defaultConfig } from "../../../src/core/settings/home.ts";
import { systemProcessRunner } from "../../../src/shared/process-runner.ts";
import type { ProcessRunner } from "../../../src/shared/process-runner.ts";
import type { EnginePort } from "../../../src/shared/engine-port.ts";
import { FakeEngine } from "../../support/fake-engine.ts";
import { FakeTelegram } from "../../support/fake-telegram.ts";
import { fakeGoogle } from "../../support/fake-google.ts";
import { googleScopes } from "../../../src/core/google/google-scopes.ts";
import { gitEnvironment } from "../../support/git-sandbox.ts";
import { sandbox, vault, home, useEvaWithExampleProject } from "../../support/eva-example-project.ts";

useEvaWithExampleProject();

describe("runCheck", () => {
  const okCommands: (readonly string[])[] = [];
  const okRunner: ProcessRunner = {
    run: (command) => {
      okCommands.push(command);
      return Promise.resolve({ exitCode: 0, stdout: "Logged in to github.com\n", stderr: "" });
    },
  };
  const failingRunner: ProcessRunner = {
    run: () => Promise.resolve({ exitCode: 1, stdout: "", stderr: "not logged in" }),
  };
  /** A gh of this version that has no login. */
  function ghLoggedOut(version: string): ProcessRunner {
    return {
      run: (command) =>
        Promise.resolve(
          command[1] === "--version"
            ? { exitCode: 0, stdout: `gh version ${version} (2024-01-01)\n`, stderr: "" }
            : { exitCode: 1, stdout: "", stderr: "not logged in" },
        ),
    };
  }

  function inputs(overrides: Partial<CheckInputs> = {}): CheckInputs {
    return {
      vaultPath: null,
      runner: okRunner,
      environment: {},
      engines: [],
      engineEnvironment: {},
      model: "opus",
      redact: (text) => text.replaceAll("secret-value", "[redacted]"),
      telegramToken: null,
      githubToken: null,
      google: { config: defaultConfig.google, client: null, credentialsFolder: home, readServices: true },
      ...overrides,
    };
  }

  test("the Google check asks for uv, which runs the Google tools in chats", async () => {
    const google = fakeGoogle();
    try {
      const folder = join(home, "engines", "google");
      mkdirSync(folder, { recursive: true });
      writeFileSync(
        join(folder, "person@example.com.json"),
        JSON.stringify({
          refresh_token: "r",
          client_id: "123456789012-clientid.apps.googleusercontent.com",
          client_secret: "s",
          scopes: googleScopes(defaultConfig.google),
        }),
      );
      const googleInputs = {
        config: { ...defaultConfig.google, email: "person@example.com" },
        client: { clientId: "123456789012-clientid.apps.googleusercontent.com", clientSecret: "s" },
        credentialsFolder: folder,
        baseUrl: google.url,
        readServices: false,
      };
      expect(await runCheck("google", inputs({ google: googleInputs }))).toEqual({
        ok: true,
        detail: "The Google login of person@example.com works.",
      });
      const withoutUv = await runCheck("google", inputs({ google: googleInputs, runner: failingRunner }));
      expect(withoutUv.ok).toBe(false);
      expect(withoutUv.detail).toContain("no uv");
    } finally {
      google.stop();
    }
  });

  test("the Google check names the missing step, redacted", async () => {
    const google = {
      config: { ...defaultConfig.google, email: "secret-value@example.com" },
      client: { clientId: "123456789012-clientid.apps.googleusercontent.com", clientSecret: "secret" },
      credentialsFolder: home,
      readServices: true,
    };
    expect(await runCheck("google", inputs({ google }))).toEqual({
      ok: false,
      detail: "No Google login for [redacted]@example.com on this machine. Log in to Google (step 4).",
    });
  });

  test("the vault check proves push access, and pushes nothing (lesson 98)", async () => {
    expect(
      await runCheck("vault", inputs({ vaultPath: vault, runner: systemProcessRunner, environment: gitEnvironment })),
    ).toEqual({ ok: true, detail: "Eva can push to the vault's remote." });
    expect(sandbox.git(sandbox.remote, "branch", "--list", "eva-access-check")).toBe("");
    expect(await runCheck("vault", inputs())).toMatchObject({ ok: false });
  });

  test("a vault check that fails with no error output still gives a reason (#430)", async () => {
    const silent: ProcessRunner = { run: () => Promise.resolve({ exitCode: 128, stdout: "", stderr: "" }) };
    expect(await runCheck("vault", inputs({ vaultPath: vault, runner: silent }))).toEqual({
      ok: false,
      detail: "git ended with exit code 128 and wrote no error.",
    });
  });

  test("without a saved GitHub token, the GitHub check runs gh", async () => {
    expect(await runCheck("github", inputs({ runner: failingRunner }))).toEqual({ ok: false, detail: "not logged in" });
    expect(await runCheck("github", inputs())).toEqual({ ok: true, detail: "gh is logged in." });
    expect(okCommands.at(-1)).toEqual(["gh", "auth", "status", "--hostname", "github.com"]);
  });

  test("with a saved GitHub token, the GitHub check asks GitHub whose token it is", async () => {
    const github = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) =>
        request.headers.get("authorization") === "Bearer good-token" && new URL(request.url).pathname === "/user"
          ? Response.json({ login: "example-owner" })
          : Response.json({ message: "Bad credentials" }, { status: 401 }),
    });
    const githubBaseUrl = `http://127.0.0.1:${String(github.port)}`;
    try {
      expect(await runCheck("github", inputs({ githubToken: "good-token", githubBaseUrl }))).toEqual({
        ok: true,
        detail: "The token belongs to @example-owner. Your agents use the same login.",
      });
      // The agents push with the instance's gh, so a good token is not enough (#244).
      expect(
        await runCheck("github", inputs({ githubToken: "good-token", githubBaseUrl, runner: ghLoggedOut("2.62.0") })),
      ).toEqual({
        ok: false,
        detail:
          "The token belongs to @example-owner, but your agents cannot push their work yet. Press Log in with GitHub again.",
      });
      expect(await runCheck("github", inputs({ githubToken: "bad-token", githubBaseUrl }))).toEqual({
        ok: false,
        detail: "GitHub refused the token.",
      });
    } finally {
      await github.stop(true);
    }
    const offline = await runCheck("github", inputs({ githubToken: "bad-token", githubBaseUrl: "http://127.0.0.1:1" }));
    expect(offline).toEqual({ ok: false, detail: "GitHub could not be reached." });
  });

  // A new login cannot fix a missing or old gh, so the check names gh instead of the login.
  test("with a saved GitHub token, the GitHub check says when gh is missing or too old", async () => {
    const github = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => Response.json({ login: "example-owner" }),
    });
    const githubBaseUrl = `http://127.0.0.1:${String(github.port)}`;
    try {
      expect(
        await runCheck("github", inputs({ githubToken: "good-token", githubBaseUrl, runner: failingRunner })),
      ).toEqual({
        ok: false,
        detail:
          "The token belongs to @example-owner, but this machine has no gh, so your agents cannot push their work. Press Log in with GitHub again: Eva installs gh first. Or press Install next to gh on the Updates page.",
      });
      expect(
        await runCheck("github", inputs({ githubToken: "good-token", githubBaseUrl, runner: ghLoggedOut("2.39.2") })),
      ).toEqual({
        ok: false,
        detail:
          "The token belongs to @example-owner, but gh 2.39.2 on this machine is too old for Eva's login. Press Log in with GitHub again: Eva installs a new gh first. Or press Update next to gh on the Updates page.",
      });
    } finally {
      await github.stop(true);
    }
  });

  test("an engine check runs one tiny model call in an empty folder, with no tools", async () => {
    let folder = "";
    let folderWasEmpty = false;
    const engine = new FakeEngine((request) => {
      folder = request.startFolder;
      folderWasEmpty = readdirSync(folder).length === 0;
      return FakeEngine.answer(request, "OK\nmore text");
    });
    const result = await runCheck(
      "claude-code",
      inputs({ engines: [engine], engineEnvironment: { HOME: "/h" }, model: "sonnet" }),
    );
    expect(result).toEqual({ ok: true, detail: "Claude Code answered: OK" });
    const request = engine.requests[0];
    expect(request).toMatchObject({
      mode: "model-call",
      trusted: false,
      // The person's own model, so the check proves the model that chats use.
      model: "sonnet",
      prompt: "Reply with the single word OK.",
      pluginFolders: [],
      mcpServers: {},
      environment: { HOME: "/h" },
    });
    expect(request?.history.kind).toBe("new");
    expect(await request?.requestApproval({ requestId: "r", toolName: "Bash", summary: "ls" })).toBe("deny");
    expect(folderWasEmpty).toBe(true);
    expect(existsSync(folder)).toBe(false);
  });

  test("an engine check names a failed turn, a missing engine and a turn that never ends", async () => {
    const failing = new FakeEngine(() => [{ kind: "turn_failed", reason: "Not logged in: secret-value" }]);
    expect(await runCheck("claude-code", inputs({ engines: [failing] }))).toEqual({
      ok: false,
      detail: "Not logged in: [redacted]",
    });
    expect(await runCheck("pi", inputs({ engines: [failing] }))).toEqual({
      ok: false,
      detail: "Eva did not find pi on this machine.",
    });
    const silent: EnginePort = {
      name: "pi",
      async *runTurn(request) {
        await new Promise((resolve) => request.signal.addEventListener("abort", resolve));
        yield { kind: "turn_failed", reason: "aborted" };
      },
    };
    expect(await runCheck("pi", inputs({ engines: [silent], engineTimeoutMs: 20 }))).toEqual({
      ok: false,
      detail: "pi gave no answer in time.",
    });
    // pi answers an abort only over its RPC channel, so a stuck pi may never end the stream.
    const deaf: EnginePort = {
      name: "pi",
      async *runTurn() {
        await new Promise(() => undefined);
        yield { kind: "turn_failed", reason: "never" };
      },
    };
    expect(await runCheck("pi", inputs({ engines: [deaf], engineTimeoutMs: 20 }))).toEqual({
      ok: false,
      detail: "pi gave no answer in time.",
    });
    const broken: EnginePort = {
      name: "pi",
      runTurn() {
        throw new Error("spawn failed: secret-value");
      },
    };
    expect(await runCheck("pi", inputs({ engines: [broken] }))).toEqual({
      ok: false,
      detail: "spawn failed: [redacted]",
    });
  });

  test("the engine check runs its turn with the engine environment, never the git one (lesson 96)", async () => {
    const engine = new FakeEngine();
    await runCheck(
      "claude-code",
      inputs({
        engines: [engine],
        environment: { GITHUB_TOKEN: "github-token-value" },
        engineEnvironment: { CLAUDE_CONFIG_DIR: "/engines/claude" },
      }),
    );
    expect(engine.requests[0]?.environment).toEqual({ CLAUDE_CONFIG_DIR: "/engines/claude" });
  });

  test("the Telegram check asks Telegram who the bot is, and never shows the token", async () => {
    const telegram = new FakeTelegram();
    try {
      const result = await runCheck(
        "telegram",
        inputs({ telegramToken: telegram.token, telegramBaseUrl: telegram.baseUrl }),
      );
      expect(result).toEqual({ ok: true, detail: "@eva_test_bot" });
      telegram.failNext("getMe", 401, "Unauthorized");
      const refused = await runCheck(
        "telegram",
        inputs({ telegramToken: telegram.token, telegramBaseUrl: telegram.baseUrl }),
      );
      expect(refused).toEqual({ ok: false, detail: "Telegram refused the token." });
    } finally {
      telegram.stop();
    }
    const offline = await runCheck(
      "telegram",
      inputs({ telegramToken: "123:abc", telegramBaseUrl: "http://127.0.0.1:1" }),
    );
    expect(offline.ok).toBe(false);
    expect(offline.detail).not.toContain("123:abc");
    expect((await runCheck("telegram", inputs())).ok).toBe(false);
  });
});
