import { afterAll, afterEach, beforeAll, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Eva } from "../../src/core/eva.ts";
import { defaultConfig, homePaths } from "../../src/core/settings/home.ts";
import { startLocalApi, type LocalApi } from "../../src/frontends/api/local-api.ts";
import { systemProcessRunner } from "../../src/shared/process-runner.ts";
import { idlePiLogin, type PiLogins } from "../../src/shared/pi-login.ts";
import { fakeGh } from "./fake-gh.ts";
import { FakeEngine, type FakeTurnScript } from "./fake-engine.ts";
import { createGitSandbox, gitEnvironment, type GitSandbox, gitHookTimeoutMs } from "./git-sandbox.ts";
import { refuseLeftoverHomes } from "./leftover-homes.ts";

// The tests of the local API share this fixture. They live in several files, so that no file
// breaks the time limit of one test file on a small machine (#1157). A test file calls
// `useLocalApiFixture()` once. Each `let` below is a live binding: a test reads the current value,
// and changes it only through its setter.

export const token = "local-api-token-for-tests";
/** The calls that reach pi's login, which runs no pi here. */
export const piLoginCalls: string[] = [];
const fakePiLogin: PiLogins = {
  providers: () =>
    Promise.resolve([
      { id: "openrouter", name: "OpenRouter", methods: ["api_key"], subscription: false, loggedIn: false },
    ]),
  start: (place, provider, method) => {
    piLoginCalls.push(
      `start ${provider} ${method} ${place.environment["PI_CODING_AGENT_DIR"] === undefined ? "" : "pi-folder"}`,
    );
    return Promise.resolve({
      ...idlePiLogin,
      status: "waiting",
      provider,
      question: { message: "Key", kind: "secret", placeholder: "", choices: [] },
    });
  },
  answer: (text) => {
    piLoginCalls.push(`answer ${text}`);
    // A provider's error can repeat the key that it refused.
    if (text.startsWith("sk-")) return Promise.resolve({ ...idlePiLogin, status: "failed", error: `Bad key ${text}` });
    return Promise.resolve({ ...idlePiLogin, status: "done", provider: "openrouter" });
  },
  state: () => idlePiLogin,
  stop: () => {
    piLoginCalls.push("stop");
  },
  models: () => Promise.resolve([{ id: "openrouter/z/model", name: "Z Model", provider: "openrouter" }]),
  logout: (_place, provider) => {
    piLoginCalls.push(`logout ${provider}`);
    return Promise.resolve();
  },
};
export let sandbox: GitSandbox;
export let home: string;
export let eva: Eva;
/** The push addresses that Eva sent to. */
export let pushed: string[] = [];
export let api: LocalApi;
export let engine: FakeEngine;
/** The fixture engine runs this script; a test may replace it before its first turn. */
let turnScript: FakeTurnScript | null;
/** Each `git clone` waits this long first, as for a large repository. */
let cloneDelayMs = 0;
/**
 * A GitHub API that refuses every token, so a saved GitHub token never reaches github.com. It
 * lists two releases for the changelog, and counts how often Eva reads them.
 */
let githubApi: ReturnType<typeof Bun.serve>;
export let releaseReads = 0;

export function setApi(value: LocalApi): void {
  api = value;
}

export function setEngine(value: FakeEngine): void {
  engine = value;
}

export function setTurnScript(value: FakeTurnScript | null): void {
  turnScript = value;
}

export function setCloneDelayMs(value: number): void {
  cloneDelayMs = value;
}

export function headers(extra: Record<string, string> = {}): Record<string, string> {
  return { authorization: `Bearer ${token}`, "content-type": "application/json", ...extra };
}

export async function call(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<Response> {
  return fetch(`${api.url}${path}`, {
    method: init.method ?? "GET",
    headers: init.headers ?? headers(),
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

export async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

/** Starts a new Eva and her local API before each test of the calling file, and stops them after it. */
export function useLocalApiFixture(): void {
  const homes: string[] = [];
  beforeAll(() => {
    githubApi = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) =>
        new URL(request.url).pathname === "/repos/guplem/eva/releases"
          ? (releaseReads++,
            Response.json([
              {
                tag_name: "v9.1.0",
                body: "## New features\n\n- feat: voice notes (#7)\n",
                published_at: null,
                assets: [],
              },
              { tag_name: "v9.0.1", body: "", draft: true, assets: [] },
            ]))
          : Response.json({ message: "Bad credentials" }, { status: 401 }),
    });
  });
  afterAll(async () => {
    await githubApi.stop(true);
    refuseLeftoverHomes(homes);
  });

  beforeEach(() => {
    pushed = [];
    sandbox = createGitSandbox();
    const vault = sandbox.clone("vault");
    sandbox.write(vault, ".eva/assistant.md", "# You are Eva\n");
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      "---\ncreated: 2025-03-02T10:15\nstatus: active\ntype: software\n---\n# Example app\n",
    );
    sandbox.git(vault, "add", "-A");
    sandbox.git(vault, "commit", "-q", "-m", "files");
    sandbox.git(vault, "push", "-q", "origin", "main");
    home = mkdtempSync(join(tmpdir(), "eva-api-"));
    homes.push(home);
    turnScript = null;
    cloneDelayMs = 0;
    engine = new FakeEngine((request, turnNumber) =>
      turnScript === null
        ? FakeEngine.answer(request, `answer ${String(turnNumber)}`)
        : turnScript(request, turnNumber),
    );
    eva = new Eva({
      paths: homePaths(home),
      // The turn sync runs git many times, and git is slow on Windows (#203).
      // The sync tests of the API use its sync route, which runs with the setting off too.
      config: {
        ...defaultConfig,
        vaultPath: vault,
        timeZone: "UTC",
        sync: { ...defaultConfig.sync, enabled: false },
        // A chat name is one more model call after a turn, which the route tests would see (#1288).
        chatNames: { ...defaultConfig.chatNames, enabled: false },
      },
      secrets: {},
      engines: [engine],
      runner: fakeGh({
        run: async (command, options) => {
          if (command[0] === "git" && command.includes("clone")) await Bun.sleep(cloneDelayMs);
          return systemProcessRunner.run(command, options);
        },
      }),
      processEnvironment: gitEnvironment,
      now: () => new Date("2026-10-14T10:30:00Z"),
      basePrompt: "Base.",
      gatherMs: 5,
      pushSender: (request) => {
        pushed.push(request.endpoint);
        return Promise.resolve(201);
      },
      githubApiBaseUrl: `http://127.0.0.1:${String(githubApi.port)}`,
      // No test reaches the real releases.
      toolInstall: {
        ghReleaseUrl: "http://127.0.0.1:1/latest",
        ffmpegReleaseUrl: "http://127.0.0.1:1/ffmpeg",
        whisperReleaseUrl: "http://127.0.0.1:1/whisper",
        voiceModelSource: "http://127.0.0.1:1/models",
        piperReleaseUrl: "http://127.0.0.1:1/piper",
        speechVoiceSource: "http://127.0.0.1:1/speech",
      },
      toolLatestSources: { npmBaseUrl: "http://127.0.0.1:1", githubApiBaseUrl: "http://127.0.0.1:1" },
      // GitHub gives the token at once: no test waits for a person.
      githubBrowserLogin: (show) => {
        show("ABCD-1234", "https://github.com/login/device");
        return Promise.resolve("gho_example-page-login");
      },
      piLogin: fakePiLogin,
    });
    api = startLocalApi({
      eva,
      port: 0,
      token,
      extraHosts: ["eva.example-tailnet.ts.net"],
      allowedTailscaleIdentities: ["owner@example.com"],
    });
  }, gitHookTimeoutMs);
  afterEach(async () => {
    await eva.idle();
    api.stop();
    eva.stop();
    // The start encrypts the secret files, and an encryption checks the old versions, both in the background. The vault
    // steps run one by one, so this one ends last.
    await eva.vault.exclusive(() => undefined);
    sandbox.dispose();
    rmSync(home, { recursive: true, force: true });
  }, gitHookTimeoutMs);
}
