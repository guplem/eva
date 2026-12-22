import { afterAll, afterEach, beforeAll, beforeEach, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { homePaths } from "../../../../src/core/settings/home.ts";
import { runSetup } from "../../../../src/frontends/cli/setup.ts";
import { type SetupOptions, type SetupQuestion } from "../../../../src/frontends/cli/setup-questions.ts";
import { systemProcessRunner, type ProcessRunner } from "../../../../src/shared/process-runner.ts";
import { gitEnvironment, gitHookTimeoutMs } from "../../../support/git-sandbox.ts";
import { okRunner } from "./setup-support.ts";

/** A Google OAuth client id in its real form. */
export const googleId = "123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com";

/** Inside the hook's own limit, `gitHookTimeoutMs`, with time left to remove the folder. */
const lateBodyWaitMs = 20_000;

const removeTries = 10;

const removeRetryDelayMs = 200;

export let root: string;

export let home: string;

export let existingVault: string;

/**
 * The body of the last test. After a timeout, Bun runs the hooks and the next test while the
 * body still runs. A late body then shared the next test's fake GitHub API and held its folder (#1287).
 */
let runningBody: Promise<void> = Promise.resolve();

/** A test of this block: its hooks wait for its body. */
export function setupTest(name: string, body: () => Promise<void> | void): void {
  test(name, () => {
    runningBody = (async () => {
      await body();
    })();
    return runningBody;
  });
}

/** False when the last body still runs after the wait. At the timeout, Bun stops the body's child processes. */
function lastBodyEnded(): Promise<boolean> {
  return Promise.race([
    runningBody.then(
      () => true,
      () => true,
    ),
    Bun.sleep(lateBodyWaitMs).then(() => false),
  ]);
}

/**
 * A fake GitHub API for every setup test, so none reaches github.com. The list holds no
 * repository unless a test says so. A created repository's address is a local bare repository.
 */
export const githubApi: {
  server: ReturnType<typeof Bun.serve> | null;
  list: { status: number; body: unknown };
  user: { status: number; body: unknown };
  create: (name: string) => { status: number; body: unknown };
  created: string[];
} = {
  server: null,
  list: { status: 200, body: [] },
  user: { status: 200, body: {} },
  create: () => ({ status: 500, body: {} }),
  created: [],
};

/** A local bare repository that stands for a new, empty GitHub repository. */
export function emptyRepository(name: string): string {
  const bare = join(home, `${name}.git`);
  mkdirSync(bare);
  Bun.spawnSync(["git", "init", "-q", "--bare", "--initial-branch=main"], { cwd: bare, env: gitEnvironment });
  return bare;
}

/** Real git; every other program, such as an engine or its installer, answers at once and installs nothing. */
export const gitRunner: ProcessRunner = {
  run: (command, options) =>
    command[0] === "git" ? systemProcessRunner.run(command, options) : okRunner.run(command, options),
};

export const vaultPassword = "a long vault password";

export async function setup(
  answers: Partial<Record<SetupQuestion, string | string[]>>,
  extra: {
    interactive?: boolean;
    runner?: ProcessRunner;
    lines?: string[];
    asked?: SetupQuestion[];
    githubLogin?: SetupOptions["githubLogin"];
    piReleasesBaseUrl?: string;
    ghReleaseUrl?: string;
  } = {},
): Promise<void> {
  const queues = Object.fromEntries(
    Object.entries({ vaultPassword: vaultPassword, vaultPasswordAgain: vaultPassword, ...answers }).map(
      ([key, value]) => [key, Array.isArray(value) ? [...value] : [value]],
    ),
  ) as Partial<Record<SetupQuestion, string[]>>;
  await runSetup({
    paths: homePaths(home),
    ask: (key) => {
      extra.asked?.push(key);
      return Promise.resolve(queues[key]?.shift() ?? "");
    },
    write: (line) => extra.lines?.push(line),
    newToken: () => "generated-token",
    interactive: extra.interactive ?? true,
    runner: extra.runner ?? okRunner,
    environment: gitEnvironment,
    githubLogin: extra.githubLogin ?? null,
    githubApiBaseUrl: `http://127.0.0.1:${String(githubApi.server?.port)}`,
    platform: "linux",
    userHome: home,
    installEnvironment: gitEnvironment,
    arch: "x64",
    ...(extra.piReleasesBaseUrl === undefined ? {} : { piReleasesBaseUrl: extra.piReleasesBaseUrl }),
    // No test reaches the real GitHub: a missing gh fails fast here unless a test serves a release.
    ghReleaseUrl: extra.ghReleaseUrl ?? "http://127.0.0.1:1/latest",
  });
}

/** Registers the hooks of the `runSetup` tests. Call it first inside `describe("runSetup")`. */
export function useRunSetupHarness(): void {
  beforeEach(async () => {
    // A body that still runs reads the shared state below, so this test does not start.
    if (!(await lastBodyEnded())) throw new Error("The body of the last test still runs.");
    // The home sits in a folder of its own, as eva-<name>, so its siblings are only this test's other Evas.
    root = mkdtempSync(join(tmpdir(), "eva-setup-"));
    home = join(root, "eva-test");
    mkdirSync(home);
    existingVault = join(home, "existing-vault");
    mkdirSync(existingVault);
    writeFileSync(join(existingVault, "AGENTS.md"), "# Vault\n");
  }, gitHookTimeoutMs);
  afterEach(async () => {
    // A body that still runs keeps its folder. The next beforeEach waits for it again.
    if (!(await lastBodyEnded()))
      throw new Error(`The test body still runs ${String(lateBodyWaitMs)} ms after its end.`);
    // On Windows a git process that just ended can hold the folder for a moment. Bun ignores `maxRetries`.
    for (let attempt = 1; attempt <= removeTries; attempt += 1) {
      try {
        rmSync(root, { recursive: true, force: true });
        return;
      } catch {
        await Bun.sleep(removeRetryDelayMs);
      }
    }
    // A temporary folder left behind is harmless: the operating system empties it later.
  }, gitHookTimeoutMs);
  beforeAll(() => {
    githubApi.server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        if (request.method === "GET" && new URL(request.url).pathname === "/user")
          return Response.json(githubApi.user.body, { status: githubApi.user.status });
        if (request.method === "GET") return Response.json(githubApi.list.body, { status: githubApi.list.status });
        const { name } = (await request.json()) as { name: string };
        githubApi.created.push(name);
        const reply = githubApi.create(name);
        return Response.json(reply.body, { status: reply.status });
      },
    });
  });
  afterAll(async () => {
    await githubApi.server?.stop(true);
  });
  beforeEach(() => {
    githubApi.list = { status: 200, body: [] };
    githubApi.user = { status: 200, body: { id: 1234, login: "example-user", name: "Example User" } };
    githubApi.create = () => ({ status: 500, body: { message: "No create in this test." } });
    githubApi.created = [];
  });
}
