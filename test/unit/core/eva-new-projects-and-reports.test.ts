/** Tests of Eva: chats, Eva's work, projects and the engine environment. The shared setup is in `test/support/eva-testbed.ts` (#1043). */
import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { Eva } from "../../../src/core/eva.ts";
import { defaultConfig, homePaths } from "../../../src/core/settings/home.ts";
import { type ProcessRunner, systemProcessRunner } from "../../../src/shared/process-runner.ts";
import { FakeEngine } from "../../support/fake-engine.ts";
import { fakeGh } from "../../support/fake-gh.ts";
import { fakeGithub, fakeGithubWrite } from "../../support/fake-github.ts";
import { widgetTemplate } from "../../../src/core/widgets/widget-template.ts";
import { gitEnvironment } from "../../support/git-sandbox.ts";
import {
  useEvaTestbed,
  clock,
  config,
  home,
  sandbox,
  setEva,
  start,
  vault,
  waitFor,
} from "../../support/eva-testbed.ts";

useEvaTestbed();

describe("Eva", () => {
  test("the person changes a project's details and its whole file, and the sweep commits them", async () => {
    const projectId = "2025-03-02-1015-example-app";
    sandbox.write(
      vault,
      `Projects/${projectId}/AGENTS.md`,
      "---\ncreated: 2025-03-02T10:15\nstatus: active\n---\n# Example app\n",
    );
    const instance = start(new FakeEngine());
    const read = instance.projectWork.projectFile(projectId);
    expect(read.text).toBe("---\ncreated: 2025-03-02T10:15\nstatus: active\n---\n# Example app\n");

    const saved = instance.projectWork.saveProjectDetails(projectId, read.version, {
      title: "Better app",
      status: "paused",
      tags: ["work"],
      repos: [],
    });
    expect(saved.text).toBe("---\ncreated: 2025-03-02T10:15\nstatus: paused\ntags:\n  - work\n---\n# Better app\n");
    expect(instance.projects.list()[0]).toMatchObject({ title: "Better app", frontMatter: { status: "paused" } });

    const written = instance.projectWork.saveProjectFile(projectId, saved.version, `${saved.text}\nMore notes.\n`);
    expect(readFileSync(join(vault, "Projects", projectId, "AGENTS.md"), "utf-8")).toEndWith("More notes.\n");
    expect(written.version).not.toBe(saved.version);

    await instance.vault.sweep();
    expect(sandbox.git(sandbox.remote, "show", `main:Projects/${projectId}/AGENTS.md`)).toContain("More notes.");
  });

  test("the person creates a project, named after the time of the configured time zone, with a public standard repository", async () => {
    const created: unknown[] = [];
    const writes: string[] = [];
    const github = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        created.push(await request.json());
        return Response.json({ full_name: "you/example-app", clone_url: "https://github.com/you/example-app.git" });
      },
    });
    try {
      const instance = start(
        new FakeEngine(),
        {},
        {
          secrets: { claudeOauthToken: "oauth-token-value-for-tests", githubToken: "github-token-value" },
          githubApiBaseUrl: `http://127.0.0.1:${String(github.port)}`,
          githubRequest: fakeGithub({
            "you/example-app": {
              files: { "README.md": "# Example App\n" },
              labels: ["bug"],
              security: { hasVulnerabilityAlertsEnabled: false, isSecurityPolicyEnabled: false },
            },
          }),
          githubWrite: (method, path) => {
            writes.push(`${method} ${path}`);
            return Promise.resolve({ status: 204, body: "" });
          },
        },
      );

      const result = await instance.projects.create({
        name: "Example App",
        description: "A small app.",
        status: "paused",
        tags: [],
        repository: { type: "standard", visibility: "public" },
        drive: true,
        type: "software",
      });

      // 10:30 UTC is 12:30 in Madrid.
      expect(result.projectId).toBe("2026-10-14-1230-example-app");
      expect(result.github).toEqual({ url: "https://github.com/you/example-app" });
      expect(result.drive).toEqual({ problem: expect.stringContaining("Read and change") as string });
      expect(created).toEqual([{ name: "example-app", description: "A small app.", private: false, auto_init: true }]);
      expect(instance.projects.list()[0]).toMatchObject({
        id: "2026-10-14-1230-example-app",
        frontMatter: {
          created: "2026-10-14T12:30+02:00",
          status: "paused",
          repos: ["https://github.com/you/example-app"],
          repoTypes: { "https://github.com/you/example-app": "standard" },
        },
      });
      // Each basic item that GitHub offers is on, so nothing needs a chat.
      expect(writes).toEqual(["PUT repos/you/example-app/vulnerability-alerts"]);
      expect(result.setup).toEqual({ sessionId: null, problems: [] });
    } finally {
      await github.stop(true);
    }
  });

  test("a new project's GitHub step without a GitHub login says how to fix it", async () => {
    const instance = start(new FakeEngine());

    const result = await instance.projects.create({
      name: "Example App",
      description: "",
      status: "active",
      tags: [],
      repository: { type: "standard", visibility: "private" },
      drive: false,
      type: "software",
    });

    expect(result.github).toEqual({ problem: expect.stringContaining("Log in to GitHub") as string });
    expect(result.drive).toBeNull();
  });

  test("a new vibe-coded repository gets the direct fixes, then a Project chat for the rest", async () => {
    const url = "https://github.com/you/example-app";
    const github = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => Response.json({ full_name: "you/example-app", clone_url: `${url}.git` }),
    });
    const writes: string[] = [];
    // The new repository is a local remote here, so the chat's clone never reaches GitHub.
    const runner: ProcessRunner = {
      run: (command, options) =>
        fakeGh(systemProcessRunner).run(
          command.map((part) => (part === url ? sandbox.remote : part)),
          options,
        ),
    };
    try {
      const engine = new FakeEngine();
      const instance = start(
        engine,
        {},
        {
          runner,
          secrets: { claudeOauthToken: "oauth-token-value-for-tests", githubToken: "github-token-value" },
          githubApiBaseUrl: `http://127.0.0.1:${String(github.port)}`,
          githubRequest: fakeGithub({
            "guplem/eva": {
              files: { "AGENTS.md": "# Rules\n", ".claude/settings.json": '{"permissions":{"allow":["Read"]}}' },
              labels: ["auto-developing"],
            },
            "you/example-app": { files: { "README.md": "# Example App\n" }, labels: ["bug"] },
          }),
          githubWrite: (method, path) => {
            writes.push(`${method} ${path}`);
            return Promise.resolve({ status: 200, body: "[]" });
          },
        },
      );

      const result = await instance.projects.create({
        name: "Example App",
        description: "",
        status: "active",
        tags: [],
        repository: { type: "vibe-coded", visibility: "private" },
        drive: false,
        type: "software",
      });

      expect(result.setup?.problems).toEqual([]);
      expect(writes).toContain("POST repos/you/example-app/labels");
      expect(writes).toContain("DELETE repos/you/example-app/labels/bug");
      const sessionId = result.setup?.sessionId ?? "";
      expect(instance.sessions.get(sessionId)).toMatchObject({ mode: "project", projectId: result.projectId });
      // The first turn of a Project chat syncs the vault with git first, which takes seconds on a Windows runner.
      await waitFor(() => engine.requests.length > 0, 20_000);
      const request = JSON.stringify(engine.requests[0]);
      expect(request).toContain("AGENTS.md");
      expect(request).toContain("Turn on auto-merge for the pull request");
      expect(request).not.toContain("gh label clone");
    } finally {
      await github.stop(true);
    }
  });

  test("a new widget gets the template, Pages and its first deploy, then the chat where the person describes it", async () => {
    const url = "https://github.com/you/example-widget";
    const created: unknown[] = [];
    const github = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        created.push(await request.json());
        return Response.json({ full_name: "you/example-widget", clone_url: `${url}.git` });
      },
    });
    const writes: string[] = [];
    const takeEveryFix = fakeGithubWrite();
    const runner: ProcessRunner = {
      run: (command, options) =>
        fakeGh(systemProcessRunner).run(
          command.map((part) => (part === url ? sandbox.remote : part)),
          options,
        ),
    };
    try {
      const engine = new FakeEngine();
      const instance = start(
        engine,
        {},
        {
          runner,
          secrets: { claudeOauthToken: "oauth-token-value-for-tests", githubToken: "github-token-value" },
          githubApiBaseUrl: `http://127.0.0.1:${String(github.port)}`,
          githubRequest: fakeGithub({
            "guplem/eva": {
              files: { "AGENTS.md": "# Rules\n", ".claude/settings.json": '{"permissions":{"allow":["Read"]}}' },
              labels: [],
            },
            // GitHub shows the files of the template once Eva pushed them.
            "you/example-widget": {
              files: widgetTemplate({ owner: "you", repository: "example-widget", title: "Example Widget" }),
              labels: [],
            },
          }),
          githubWrite: (method, path, body) => {
            writes.push(`${method} ${path}`);
            return takeEveryFix(method, path, body);
          },
        },
      );

      const result = await instance.projects.create({
        name: "Example Widget",
        description: "",
        status: "active",
        tags: [],
        repository: { type: "widget", visibility: "public" },
        drive: false,
        type: "software",
      });

      expect(created).toEqual([{ name: "example-widget", private: false, auto_init: true }]);
      expect(result.setup?.problems).toEqual([]);
      const tree = writes.indexOf("POST repos/you/example-widget/git/trees");
      const pages = writes.indexOf("POST repos/you/example-widget/pages");
      const deploy = writes.indexOf("POST repos/you/example-widget/actions/workflows/pages.yml/dispatches");
      expect(tree).toBeGreaterThanOrEqual(0);
      expect(pages).toBeGreaterThan(tree);
      expect(deploy).toBeGreaterThan(pages);
      expect(readFileSync(join(vault, "Projects", result.projectId, "AGENTS.md"), "utf-8")).toContain(
        "read `example-widget/AGENTS.md` in the clone",
      );
      const sessionId = result.setup?.sessionId ?? "";
      expect(instance.sessions.get(sessionId)).toMatchObject({ mode: "project", projectId: result.projectId });
      await waitFor(() => engine.requests.length > 0, 20_000);
      const request = JSON.stringify(engine.requests[0]);
      expect(request).toContain("ask the person what the widget must do");
      expect(request).not.toContain("The setup also left these items");
    } finally {
      await github.stop(true);
    }
  });

  test("a project save refuses a stale version, a bad file and an unknown project", () => {
    const projectId = "2025-03-02-1015-example-app";
    const path = join(vault, "Projects", projectId, "AGENTS.md");
    sandbox.write(vault, `Projects/${projectId}/AGENTS.md`, "---\nstatus: active\n---\n# Example app\n");
    const instance = start(new FakeEngine());
    const { version } = instance.projectWork.projectFile(projectId);
    writeFileSync(path, "---\nstatus: idea\n---\n# Changed elsewhere\n");
    const details = { title: "Mine", status: "closed" as const, tags: [], repos: [] };

    const codeOf = (action: () => unknown): string | undefined => {
      try {
        action();
        return undefined;
      } catch (error) {
        return (error as { code?: string }).code;
      }
    };
    expect(codeOf(() => instance.projectWork.saveProjectDetails(projectId, version, details))).toBe("project_changed");
    expect(codeOf(() => instance.projectWork.saveProjectFile(projectId, version, "---\nstatus: idea\n---\n"))).toBe(
      "project_changed",
    );
    const fresh = instance.projectWork.projectFile(projectId).version;
    expect(codeOf(() => instance.projectWork.saveProjectFile(projectId, fresh, "no front matter\n"))).toBe(
      "project_invalid",
    );
    expect(readFileSync(path, "utf-8")).toBe("---\nstatus: idea\n---\n# Changed elsewhere\n");
    expect(codeOf(() => instance.projectWork.projectFile("2025-01-01-0000-missing"))).toBe("project_not_found");
  });

  test("a whole-file save from a browser keeps the file's Windows line endings", () => {
    const projectId = "2025-03-02-1015-example-app";
    const path = join(vault, "Projects", projectId, "AGENTS.md");
    sandbox.write(vault, `Projects/${projectId}/AGENTS.md`, "---\r\nstatus: active\r\n---\r\n# Example app\r\n");
    const instance = start(new FakeEngine());
    const { version } = instance.projectWork.projectFile(projectId);
    instance.projectWork.saveProjectFile(projectId, version, "---\nstatus: idea\n---\n# Example app\n");
    expect(readFileSync(path, "utf-8")).toBe("---\r\nstatus: idea\r\n---\r\n# Example app\r\n");
  });

  test("the report names the clone's branch and pull request, and keeps only the end of a long answer", async () => {
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n# Example app\n`,
    );
    const longAnswer = `START${"x".repeat(5_000)}END`;
    const engine = new FakeEngine((request) =>
      FakeEngine.answer(request, request.mode === "project" ? longAnswer : "Noted."),
    );
    const eva = setEva(
      new Eva({
        paths: homePaths(home),
        config: config(),
        secrets: {},
        engines: [engine],
        // gh is faked: the test remote is not on GitHub.
        runner: {
          run: (command, options) =>
            command[0] === "gh"
              ? Promise.resolve({ exitCode: 0, stdout: "42\n", stderr: "" })
              : systemProcessRunner.run(command, options),
        },
        processEnvironment: gitEnvironment,
        now: () => clock,
        basePrompt: "Base.",
        gatherMs: 5,
      }),
    );
    const instance = eva;
    instance.sessions.subscribe((event) => {
      if (event.kind === "approval_needed") instance.sessions.answerApproval(event.requestId, "deny");
    });
    const assistantChat = instance.chats.createAssistant({ source: "telegram" });
    await instance.projectWork.start({
      projectId: "2025-03-02-1015-example-app",
      request: "Fix it.",
      reportToSessionId: assistantChat.id,
    });
    await waitFor(() => engine.requests.length === 2, 20_000);
    await instance.idle();
    const report = engine.requests[1]?.prompt ?? "";
    expect(report).toContain("clone clone-0; remote on branch main with pull request #42");
    expect(report).toContain("The full answer is in the project chat.");
    expect(report).toEndWith("END");
    expect(report).not.toContain("START");
  });

  test("a failed project turn is reported as a failure", async () => {
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n# Example app\n`,
    );
    const engine = new FakeEngine((request) =>
      request.mode === "project" ? [{ kind: "turn_failed", reason: "no login" }] : FakeEngine.answer(request, "ok"),
    );
    const instance = start(engine);
    const assistantChat = instance.chats.createAssistant({ source: "cli" });
    await instance.projectWork.start({
      projectId: "2025-03-02-1015-example-app",
      request: "Fix it.",
      reportToSessionId: assistantChat.id,
    });
    await waitFor(() => engine.requests.length === 2, 20_000);
    await instance.idle();
    expect(engine.requests[1]?.prompt).toContain("It failed: no login");
  });

  test("Eva's own git commands get the GitHub token, and an agent never does (lesson 96)", async () => {
    const environments: Record<string, string>[] = [];
    const engine = new FakeEngine();
    const eva = setEva(
      new Eva({
        paths: homePaths(home),
        config: config(),
        secrets: { githubToken: "github-token-for-tests" },
        engines: [engine],
        runner: {
          run: (command, options) => {
            environments.push({ ...options.environment });
            return systemProcessRunner.run(command, options);
          },
        },
        processEnvironment: gitEnvironment,
        now: () => clock,
        basePrompt: "Base.",
        gatherMs: 5,
      }),
    );
    await eva.vault.sweep();
    expect(environments.some((environment) => environment["EVA_GITHUB_TOKEN"] === "github-token-for-tests")).toBe(true);
    const session = eva.chats.createAssistant({ source: "cli" });
    await eva.sessions.send(session.id, "hi");
    expect(engine.requests[0]?.environment["EVA_GITHUB_TOKEN"]).toBeUndefined();
  });

  test("the Google MCP server never gets the GitHub token (lesson 96)", async () => {
    const engine = new FakeEngine();
    const eva = setEva(
      new Eva({
        paths: homePaths(home),
        config: config({ google: { ...defaultConfig.google, email: "person@example.com", services: ["calendar"] } }),
        secrets: {
          githubToken: "github-token-for-tests",
          googleOauthClientId: "123456789012-clientid.apps.googleusercontent.com",
          googleOauthClientSecret: "google-client-secret-for-tests",
        },
        engines: [engine],
        runner: systemProcessRunner,
        processEnvironment: gitEnvironment,
        now: () => clock,
        basePrompt: "Base.",
        gatherMs: 5,
      }),
    );
    const session = eva.chats.createAssistant({ source: "cli" });
    await eva.sessions.send(session.id, "hi");
    const google = engine.requests[0]?.mcpServers["google"];
    expect(google?.environment["GOOGLE_OAUTH_CLIENT_ID"]).toBe("123456789012-clientid.apps.googleusercontent.com");
    expect(google?.environment["EVA_GITHUB_TOKEN"]).toBeUndefined();
    expect(Object.values(google?.environment ?? {})).not.toContain("github-token-for-tests");
  });

  test("an agent finds an `eva` command for this instance, and the chat id of its turn", async () => {
    const engine = new FakeEngine();
    const eva = setEva(
      new Eva({
        paths: homePaths(home),
        config: config(),
        secrets: {},
        engines: [engine],
        runner: systemProcessRunner,
        processEnvironment: { ...gitEnvironment, PATH: "/usr/bin" },
        now: () => clock,
        basePrompt: "Base.",
        gatherMs: 5,
        evaCommand: ["/opt/bun", "/opt/eva/src/main.ts"],
      }),
    );
    const session = eva.chats.createAssistant({ source: "cli" });
    await eva.sessions.send(session.id, "hi");
    const environment = engine.requests[0]?.environment ?? {};
    expect(environment["EVA_HOME"]).toBe(home);
    expect(environment["EVA_INSTANCE"]).toBe(basename(home).slice("eva-".length));
    expect(environment["EVA_SESSION_ID"]).toBe(session.id);
    expect(environment["PATH"]?.startsWith(join(home, "bin"))).toBe(true);
    expect(readFileSync(join(home, "bin", "eva"), "utf8")).toBe(
      "#!/bin/sh\nexec '/opt/bun' '/opt/eva/src/main.ts' \"$@\"\n",
    );
    expect(readFileSync(join(home, "bin", "eva.cmd"), "utf8")).toBe('@"/opt/bun" "/opt/eva/src/main.ts" %*\r\n');
  });

  test("an unknown project is an EvaError", async () => {
    const instance = start(new FakeEngine());
    const error: unknown = await instance.projectWork
      .createSession({ projectId: "2020-01-01-0000-missing", source: "cli" })
      .catch((caught: unknown) => caught);
    expect((error as Error).message).toContain("2020-01-01-0000-missing");
  });

  test("lists and searches the vault's projects", () => {
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      "---\ncreated: 2025-03-02T10:15\nstatus: active\n---\n# Example app\n",
    );
    const instance = start(new FakeEngine());
    expect(instance.projects.list({ text: "example" }).map((project) => project.id)).toEqual([
      "2025-03-02-1015-example-app",
    ]);
  });
});
