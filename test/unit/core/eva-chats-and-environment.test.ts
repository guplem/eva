/** Tests of Eva: chats, Eva's work, projects and the engine environment. The shared setup is in `test/support/eva-testbed.ts` (#1043). */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Eva } from "../../../src/core/eva.ts";
import type { EvaWorkEvent } from "../../../src/core/things/eva-work-runner.ts";
import { defaultConfig, homePaths } from "../../../src/core/settings/home.ts";
import { FakeEngine } from "../../support/fake-engine.ts";
import { gitEnvironment } from "../../support/git-sandbox.ts";
import {
  useEvaTestbed,
  clock,
  config,
  home,
  sandbox,
  setClock,
  setEva,
  start,
  syncOff,
  syncOn,
  vault,
  waitFor,
} from "../../support/eva-testbed.ts";

useEvaTestbed();

describe("Eva", () => {
  test("a Thing of Eva runs in a fresh Assistant chat named after it, and starts with the background work", async () => {
    const engine = new FakeEngine();
    sandbox.write(vault, ".eva/Things/Lunch.thing.md", "---\nid: lunch\n---\n\nLunch ideas?\n");
    const instance = start(engine);
    const events: EvaWorkEvent[] = [];
    instance.evaWork.onRun((event) => {
      events.push(event);
    });
    instance.startBackgroundWork();
    instance.startBackgroundWork();
    await waitFor(() => events.some((event) => event.kind === "eva_work_answered"));
    await instance.idle();
    const [session] = instance.sessions.list();
    if (session === undefined) throw new Error("The run made no chat.");
    expect(session).toMatchObject({ title: "Lunch", source: "schedule", mode: "assistant" });
    expect(engine.requests.length).toBe(1);
    expect(engine.requests[0]?.prompt).toContain("\n\nLunch ideas?\n\n[A run of Eva's own work.");
    expect(events.map((event) => [event.kind, event.thingId, event.sessionId])).toEqual([
      ["eva_work_fired", "lunch", session.id],
      ["eva_work_answered", "lunch", session.id],
    ]);
  });

  test("a run uses the model of its Thing, and the person's reply the default chat model (#1260)", async () => {
    const engine = new FakeEngine();
    sandbox.write(vault, ".eva/Things/Mail.thing.md", "---\nid: mail\nmodel: haiku\n---\n\nAny mail?\n");
    const instance = start(engine);
    instance.startBackgroundWork();
    await waitFor(() => engine.requests.length === 1);
    await instance.idle();
    const [session] = instance.sessions.list();
    if (session === undefined) throw new Error("The run made no chat.");
    await waitFor(() => instance.sessions.get(session.id).modelAlias === "opus");
    expect(instance.sessions.get(session.id)).toMatchObject({ modelAlias: "opus", effort: "medium" });
    await instance.sessions.send(session.id, "Yes, draft the reminder.");
    expect(engine.requests.map((request) => request.model)).toEqual(["haiku", "opus"]);
  });

  test("a quiet run deletes its chat and tells no front end (#687)", async () => {
    const engine = new FakeEngine((request) => FakeEngine.answer(request, "[[quiet]]"));
    sandbox.write(vault, ".eva/Things/Reply.thing.md", "---\nid: reply\n---\n\nAny reply?\n");
    const instance = start(engine);
    const kinds: string[] = [];
    instance.evaWork.onRun((event) => {
      kinds.push(event.kind);
    });
    instance.startBackgroundWork();
    await waitFor(() => readFileSync(join(vault, ".eva/Things/Reply.thing.md"), "utf-8").includes("completionDates"));
    await instance.idle();
    await waitFor(() => instance.sessions.list().length === 0);
    expect(kinds).toEqual(["eva_work_fired"]);
  });

  test("a run that an expired login fails leaves its alert and no chat (#1551)", async () => {
    const engine = new FakeEngine(() => [{ kind: "turn_failed", reason: "The login expired.", loginExpired: true }]);
    sandbox.write(vault, ".eva/Things/Reply.thing.md", "---\nid: reply\n---\n\nAny reply?\n");
    const instance = start(engine);
    const kinds: string[] = [];
    instance.evaWork.onRun((event) => {
      kinds.push(event.kind);
    });
    instance.startBackgroundWork();
    await waitFor(() => instance.problems.history().entries.some(({ key }) => key === "eva_work:reply"));
    await instance.idle();
    expect(instance.sessions.list()).toEqual([]);
    expect(kinds).toEqual(["eva_work_fired"]);
  });

  test("with no vault, Eva's work hears nothing", () => {
    const instance = start(new FakeEngine(), { vaultPath: null });
    const stop = instance.evaWork.onRun(() => undefined);
    stop();
    expect(() => instance.things.list(".eva/Things", false, "eva")).toThrow();
  });

  test("an Assistant chat runs at the vault root and saves what the turn wrote", async () => {
    const engine = new FakeEngine((request) => {
      writeFileSync(join(request.startFolder, "Methods", "New.md"), "A new note.\n");
      return FakeEngine.answer(request, "Stored it.");
    });
    mkdirSync(join(vault, "Methods"));
    const instance = start(engine, { sync: syncOn });
    const session = instance.chats.createAssistant({ source: "cli" });
    await instance.sessions.send(session.id, "Store a note.");

    expect(engine.requests[0]?.startFolder).toBe(vault);
    expect(engine.requests[0]?.prompt).toBe("[Local time: 2026-10-14 12:30, Europe/Madrid]\n\nStore a note.");
    expect(sandbox.git(sandbox.remote, "ls-tree", "-r", "--name-only", "main")).toContain("Methods/New.md");
    expect(instance.status().vaultSync.status).toBe("ok");
    expect(instance.status().vaultAutoSync).toBe(true);
  });

  test("an Assistant chat knows the projects that the person develops and uses, also in an extra root (#690)", async () => {
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-recipes/AGENTS.md",
      "---\ncreated: 2025-03-02T10:15\nstatus: in-use\n---\n# Recipes\n\nThe menus of each week.\n",
    );
    const extraRoot = join(sandbox.root, "extra-projects");
    mkdirSync(join(extraRoot, "2025-04-01-0900-website"), { recursive: true });
    writeFileSync(
      join(extraRoot, "2025-04-01-0900-website", "AGENTS.md"),
      "---\ncreated: 2025-04-01T09:00\nstatus: active\n---\n# Website\n",
    );
    const engine = new FakeEngine();
    const instance = start(engine, { projectRoots: [extraRoot] });
    const session = instance.chats.createAssistant({ source: "cli" });
    await instance.sessions.send(session.id, "What should I cook?");
    const prompt = engine.requests[0]?.appendSystemPrompt ?? "";
    expect(prompt).toContain(
      "- Recipes, `Projects/2025-03-02-1015-recipes/AGENTS.md` (project, closed, in use): The menus of each week.",
    );
    expect(prompt).toContain(
      `- Website, \`${join(extraRoot, "2025-04-01-0900-website", "AGENTS.md")}\` (project, active)`,
    );
  });

  test("a retry with undo restores the files of the retried answers and pushes the undo (#525)", async () => {
    // Only the first two answers write: the new answer of the retry writes nothing.
    const engine = new FakeEngine((request, turnNumber) => {
      if (turnNumber <= 2) writeFileSync(join(request.startFolder, "Plan.md"), `Plan ${String(turnNumber)}.\n`);
      return FakeEngine.answer(request, "Done.");
    });
    const instance = start(engine, { sync: syncOn });
    const session = instance.chats.createAssistant({ source: "web" });
    await instance.sessions.send(session.id, "Write a plan.");
    await instance.sessions.send(session.id, "Change the plan.");

    expect(await instance.chats.undoPreview(session.id, 1)).toEqual({
      restore: ["Plan.md"],
      changed: [],
      notKept: [],
      answers: 1,
    });
    expect(await instance.chats.undoPreview(session.id, 0)).toEqual({
      restore: ["Plan.md"],
      changed: [],
      notKept: [],
      answers: 2,
    });

    const branch = await instance.chats.retryTurn(session.id, 0, true);
    await instance.idle();
    expect(existsSync(join(vault, "Plan.md"))).toBe(false);
    expect(sandbox.git(sandbox.remote, "ls-tree", "-r", "--name-only", "main")).not.toContain("Plan.md");
    expect(instance.sessions.get(branch.id).turns).toHaveLength(1);

    // A delete of the chats takes their snapshots with them.
    instance.sessions.delete(branch.id);
    instance.sessions.delete(session.id);
    await waitFor(() => sandbox.git(vault, "for-each-ref", "refs/eva") === "");
  });

  test("a retry without undo keeps the files (#525)", async () => {
    const engine = new FakeEngine((request, turnNumber) => {
      if (turnNumber <= 1) writeFileSync(join(request.startFolder, "Plan.md"), "Plan.\n");
      return FakeEngine.answer(request, "Done.");
    });
    const instance = start(engine, { sync: syncOn });
    const session = instance.chats.createAssistant({ source: "web" });
    await instance.sessions.send(session.id, "Write a plan.");
    await instance.chats.retryTurn(session.id, 0, false);
    await instance.idle();
    expect(readFileSync(join(vault, "Plan.md"), "utf-8")).toBe("Plan.\n");
  });

  test("with sync off, an Assistant turn neither pulls nor pushes the vault, but Sync now still works", async () => {
    const engine = new FakeEngine((request) => {
      writeFileSync(join(request.startFolder, "Methods", "New.md"), "A new note.\n");
      return FakeEngine.answer(request, "Stored it.");
    });
    mkdirSync(join(vault, "Methods"));
    const other = sandbox.clone("other");
    sandbox.write(other, "Remote.md", "From another machine.\n");
    sandbox.git(other, "add", "-A");
    sandbox.git(other, "commit", "-q", "-m", "remote note");
    sandbox.git(other, "push", "-q", "origin", "main");
    const instance = start(engine, { sync: syncOff });
    const session = instance.chats.createAssistant({ source: "cli" });
    await instance.sessions.send(session.id, "Store a note.");

    expect(sandbox.git(sandbox.remote, "ls-tree", "-r", "--name-only", "main")).not.toContain("Methods/New.md");
    expect(existsSync(join(vault, "Remote.md"))).toBe(false);
    // The old "ok" of the pull at start is not the whole truth, so the status says that sync is off (#215).
    expect(instance.status().vaultAutoSync).toBe(false);
    // A request from the person still syncs: the setting stops only the automatic steps.
    expect((await instance.vault.syncNow()).status).toBe("ok");
    expect(sandbox.git(sandbox.remote, "ls-tree", "-r", "--name-only", "main")).toContain("Methods/New.md");
    expect(existsSync(join(vault, "Remote.md"))).toBe(true);
  });

  test("a saved change of sync.enabled waits for a restart", async () => {
    const engine = new FakeEngine((request) => {
      writeFileSync(join(request.startFolder, "Methods", "New.md"), "A new note.\n");
      return FakeEngine.answer(request, "Stored it.");
    });
    mkdirSync(join(vault, "Methods"));
    const instance = start(engine, { sync: syncOn });
    expect(instance.settings.update({ sync: { enabled: false } }).restartNeeded).toBe(true);
    const session = instance.chats.createAssistant({ source: "cli" });
    await instance.sessions.send(session.id, "Store a note.");
    expect(sandbox.git(sandbox.remote, "ls-tree", "-r", "--name-only", "main")).toContain("Methods/New.md");
  });

  test("a saved change of sync.enabled does not start the timed pull before a restart", async () => {
    const other = sandbox.clone("other");
    sandbox.write(other, "Remote.md", "From another machine.\n");
    sandbox.git(other, "add", "-A");
    sandbox.git(other, "commit", "-q", "-m", "remote note");
    sandbox.git(other, "push", "-q", "origin", "main");
    const instance = start(new FakeEngine(), { sync: syncOff });
    instance.settings.update({ sync: { enabled: true } });
    setClock(new Date(clock.getTime() + 60 * 60_000));
    await instance.backgroundTick();
    expect(existsSync(join(vault, "Remote.md"))).toBe(false);
  });

  test("the engine gets an allowlisted environment with the Claude token, and no other secret (lesson 96)", async () => {
    const engine = new FakeEngine();
    const instance = start(engine);
    const session = instance.chats.createAssistant({ source: "cli" });
    await instance.sessions.send(session.id, "hi");
    const environment = engine.requests[0]?.environment ?? {};
    expect(environment["CLAUDE_CODE_OAUTH_TOKEN"]).toBe("oauth-token-value-for-tests");
    expect(Object.keys(environment).some((name) => name.startsWith("GIT_AUTHOR"))).toBe(false);
  });

  test("with a provider and its key, the engine gets the provider instead of the Claude token (#1215)", async () => {
    const engine = new FakeEngine();
    const provider = {
      baseUrl: "https://api.example.com/anthropic",
      models: { opus: "example-large", sonnet: "example-medium", haiku: "example-small" },
    };
    const instance = start(
      engine,
      { engines: { ...defaultConfig.engines, claudeCode: { ...defaultConfig.engines.claudeCode, provider } } },
      { secrets: { claudeOauthToken: "oauth-token-value-for-tests", claudeProviderKey: "provider-key-for-tests" } },
    );
    await instance.sessions.send(instance.chats.createAssistant({ source: "cli" }).id, "hi");
    const environment = engine.requests[0]?.environment ?? {};
    expect(environment["ANTHROPIC_AUTH_TOKEN"]).toBe("provider-key-for-tests");
    expect(environment["CLAUDE_CODE_OAUTH_TOKEN"]).toBeUndefined();
  });

  test("each instance gets its own Claude, pi and gh config folders (lesson 111)", async () => {
    const engine = new FakeEngine();
    const instance = start(engine);
    await instance.sessions.send(instance.chats.createAssistant({ source: "cli" }).id, "hi");
    expect(engine.requests[0]?.environment["CLAUDE_CONFIG_DIR"]).toBe(join(home, "engines", "claude"));
    expect(engine.requests[0]?.environment["PI_CODING_AGENT_DIR"]).toBe(join(home, "engines", "pi-agent"));
    expect(engine.requests[0]?.environment["GH_CONFIG_DIR"]).toBe(join(home, "engines", "gh"));
  });

  test("the agent's git gets the instance's own global config, so a push uses the instance's gh login", async () => {
    const engine = new FakeEngine();
    const instance = start(engine);
    await instance.sessions.send(instance.chats.createAssistant({ source: "cli" }).id, "hi");
    const gitConfig = join(home, "engines", "git", "gitconfig");
    expect(engine.requests[0]?.environment["GIT_CONFIG_GLOBAL"]).toBe(gitConfig);
    expect(readFileSync(gitConfig, "utf-8")).toContain("helper = !gh auth git-credential");
  });

  test("Eva's own gh calls use the instance's gh folder, not another person's login", async () => {
    const ghEnvironments: Record<string, string>[] = [];
    const eva = setEva(
      new Eva({
        paths: homePaths(home),
        config: config(),
        secrets: {},
        engines: [new FakeEngine()],
        runner: {
          run: (command, options) => {
            if (command[0] === "gh") ghEnvironments.push({ ...options.environment });
            return Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
          },
        },
        processEnvironment: gitEnvironment,
        now: () => clock,
        basePrompt: "Base.",
      }),
    );
    await eva.checks.run("github");
    expect(ghEnvironments[0]?.["GH_CONFIG_DIR"]).toBe(join(home, "engines", "gh"));
    // Only gh needs its folder; git and the Google tools get no engine folder.
    expect(ghEnvironments[0]?.["CLAUDE_CONFIG_DIR"]).toBeUndefined();
  });
});
