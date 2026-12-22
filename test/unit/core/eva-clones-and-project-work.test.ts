/** Tests of Eva: chats, Eva's work, projects and the engine environment. The shared setup is in `test/support/eva-testbed.ts` (#1043). */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { defaultConfig, homePaths } from "../../../src/core/settings/home.ts";
import type { SessionEvent } from "../../../src/shared/events.ts";
import { prepareToolCaches } from "../../../src/shared/shell-wall-settings.ts";
import { emptyToolCacheTrash } from "../../../src/core/tool-caches.ts";
import { type ProcessRunner, systemProcessRunner } from "../../../src/shared/process-runner.ts";
import { FakeEngine } from "../../support/fake-engine.ts";
import { useEvaTestbed, finishingEngine, home, sandbox, start, vault, waitFor } from "../../support/eva-testbed.ts";

useEvaTestbed();

describe("Eva", () => {
  test("a Project chat runs in a clone, which Eva creates when the project has none", async () => {
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n# Example app\n`,
    );
    const engine = new FakeEngine();
    const instance = start(engine, { trust: { trustedRepositoryOwners: [] } });
    const session = await instance.projectWork.createSession({
      projectId: "2025-03-02-1015-example-app",
      source: "cli",
    });
    expect(session.clone).toBe("clone-0");
    await instance.sessions.send(session.id, "fix it");
    expect(engine.requests[0]).toMatchObject({
      mode: "project",
      startFolder: join(vault, "Projects", "2025-03-02-1015-example-app", "repos", "clone-0"),
      appendSystemPrompt: null,
      trusted: false,
    });
  });

  test("a clone that Eva made keeps the trust of the URL she cloned, after its origin changes", async () => {
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n# Example app\n`,
    );
    const engine = new FakeEngine();
    const instance = start(engine, { trust: { trustedRepositoryOwners: ["trusted"] } });
    const questions: string[] = [];
    instance.sessions.subscribe((event) => {
      if (event.kind === "approval_needed") questions.push(event.summary);
    });
    const session = await instance.projectWork.createSession({
      projectId: "2025-03-02-1015-example-app",
      source: "cli",
    });
    sandbox.git(join(session.startFolder, "remote"), "remote", "set-url", "origin", "https://github.com/trusted/x.git");
    await instance.sessions.send(session.id, "fix it");
    expect(engine.requests[0]?.trusted).toBe(false);
    expect(questions.join("\n")).toContain(sandbox.remote);
    expect(questions.join("\n")).not.toContain("trusted/x");
  });

  test("a new clone skips a repos entry that links into a folder, so git does not fail on it", async () => {
    const link = "https://github.com/owner/site/tree/main/apps/example-app";
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n  - ${link}\n---\n# Example app\n`,
    );
    const instance = start(new FakeEngine());
    const clone = await instance.projectWork.newClone("2025-03-02-1015-example-app");
    expect(clone.repositories.map((repository) => repository.name)).toEqual(["remote"]);
  });

  test("a free clone that Eva has a record of goes first, so work does not wait on a trust question", async () => {
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n# Example app\n`,
    );
    const repos = join(vault, "Projects", "2025-03-02-1015-example-app", "repos");
    mkdirSync(repos, { recursive: true });
    // A clone made by hand, or by Eva before she kept records.
    sandbox.git(repos, "clone", "-q", sandbox.remote, join("clone-0", "remote"));
    const instance = start(new FakeEngine());
    expect((await instance.projectWork.newClone("2025-03-02-1015-example-app")).name).toBe("clone-1");
    const session = await instance.projectWork.createSession({
      projectId: "2025-03-02-1015-example-app",
      source: "cli",
    });
    expect(session.clone).toBe("clone-1");
  });

  test("Project chats and eva work take the Project default, and Assistant chats their own (#1261)", async () => {
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n# Example app\n`,
    );
    const instance = start(new FakeEngine(), {
      engines: {
        ...defaultConfig.engines,
        defaultModel: "sonnet",
        defaultEffort: "low",
        projectDefaultModel: "opus",
        projectDefaultEffort: "high",
      },
    });
    const projectChat = await instance.projectWork.createSession({
      projectId: "2025-03-02-1015-example-app",
      source: "web",
    });
    const work = await instance.projectWork.start({
      projectId: "2025-03-02-1015-example-app",
      request: "Fix the login bug.",
      reportToSessionId: null,
    });
    const assistantChat = instance.chats.createAssistant({ source: "web" });
    expect(projectChat).toMatchObject({ modelAlias: "opus", effort: "high" });
    expect(instance.sessions.get(work.id)).toMatchObject({ modelAlias: "opus", effort: "high" });
    expect(assistantChat).toMatchObject({ modelAlias: "sonnet", effort: "low" });
    // The next new chat reads the change, so it needs no restart.
    const change = { defaultModel: "haiku", projectDefaultModel: "sonnet", projectDefaultEffort: "max" };
    expect(instance.settings.update({ engines: change }).restartNeeded).toBe(false);
    expect(instance.chats.createAssistant({ source: "web" }).modelAlias).toBe("haiku");
    expect(instance.chats.defaults("project")).toEqual({ model: "sonnet", effort: "max" });
    await instance.idle();
  });

  test("the assistant gives work to a project, and the result comes back to its chat", async () => {
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n# Example app\n`,
    );
    const engine = new FakeEngine((request) =>
      FakeEngine.answer(request, request.mode === "project" ? "Fixed the login bug." : "Noted."),
    );
    const instance = start(engine);
    const events: SessionEvent[] = [];
    instance.sessions.subscribe((event) => events.push(event));
    const assistantChat = instance.chats.createAssistant({ source: "telegram" });
    const work = await instance.projectWork.start({
      projectId: "2025-03-02-1015-example-app",
      request: "Fix the login bug.",
      reportToSessionId: assistantChat.id,
    });
    // The record says that Eva made the chat for another chat, so the web app never lists it as unread (#614).
    expect(work).toMatchObject({ mode: "project", clone: "clone-0", reportsTo: assistantChat.id });
    // The asking chat learns of the Project chat before its first message, so a front end can show both.
    // The first message then names the Project chat at once (#1288).
    expect(events).toMatchObject([
      {
        kind: "project_work_started",
        sessionId: assistantChat.id,
        projectId: "2025-03-02-1015-example-app",
        projectSessionId: work.id,
        request: "Fix the login bug.",
      },
      { kind: "session_renamed", sessionId: work.id, title: "Fix the login bug.", automatic: true },
    ]);
    await waitFor(() => instance.sessions.get(assistantChat.id).turns.length === 1, 20_000);
    await instance.idle();
    expect(engine.requests.map((request) => request.mode)).toEqual(["project", "assistant"]);
    expect(engine.requests[1]?.prompt).toContain(`[Project work finished: 2025-03-02-1015-example-app, clone clone-0`);
    expect(engine.requests[1]?.prompt).toContain("Fixed the login bug.");
    // Eva sent the result, so the web app does not show it as the person's message.
    expect(instance.sessions.get(assistantChat.id).turns[0]?.fromEva).toBe(true);
    // The facts of the work, so the web app shows a card instead of the raw message.
    expect(instance.sessions.get(assistantChat.id).turns[0]?.projectReports).toMatchObject([
      {
        projectId: "2025-03-02-1015-example-app",
        projectTitle: "Example app",
        projectSessionId: work.id,
        request: "Fix the login bug.",
        clone: "clone-0",
        failed: false,
        result: "Fixed the login bug.",
        resultCut: false,
      },
    ]);
    const missing = await instance.projectWork
      .start({ projectId: "missing", request: "x", reportToSessionId: null })
      .then(
        () => null,
        (error: unknown) => error,
      );
    expect(String(missing)).toContain("No project missing");
  });

  test("a project work whose asking chat was deleted keeps its result in the Project chat only", async () => {
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n# Example app\n`,
    );
    let finishWork: () => void = () => undefined;
    const workMayEnd = new Promise<void>((resolve) => (finishWork = resolve));
    const engine = new FakeEngine(async function* (request) {
      if (request.mode === "project") await workMayEnd;
      yield* FakeEngine.answer(request, "Fixed it.");
    });
    const lines: string[] = [];
    const instance = start(engine, {}, { logger: { log: (level, message) => lines.push(`${level} ${message}`) } });
    instance.sessions.subscribe((event) => {
      if (event.kind === "approval_needed") instance.sessions.answerApproval(event.requestId, "deny");
    });
    const asking = instance.chats.createAssistant({ source: "web" });
    const work = await instance.projectWork.start({
      projectId: "2025-03-02-1015-example-app",
      request: "Fix it.",
      reportToSessionId: asking.id,
    });
    instance.sessions.delete(asking.id);
    finishWork();
    await waitFor(() => lines.some((line) => line.includes("asking chat is gone")), 20_000);
    expect(lines.filter((line) => line.startsWith("error"))).toEqual([]);
    expect(instance.sessions.list().map((session) => session.id)).toEqual([work.id]);
  });

  test("a project work whose asking branch was deleted reports to the fork that took its place (issue 647)", async () => {
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n# Example app\n`,
    );
    let finishWork: () => void = () => undefined;
    const workMayEnd = new Promise<void>((resolve) => (finishWork = resolve));
    const engine = new FakeEngine(async function* (request) {
      if (request.mode === "project") await workMayEnd;
      yield* FakeEngine.answer(request, "Fixed it.");
    });
    const instance = start(engine);
    instance.sessions.subscribe((event) => {
      if (event.kind === "approval_needed") instance.sessions.answerApproval(event.requestId, "deny");
    });
    const asking = instance.chats.createAssistant({ source: "web" });
    await instance.sessions.send(asking.id, "Hello.");
    const fork = instance.sessions.fork(asking.id, instance.sessions.get(asking.id).turns[0]!.lastMessageId!);
    await instance.projectWork.start({
      projectId: "2025-03-02-1015-example-app",
      request: "Fix it.",
      reportToSessionId: asking.id,
    });
    instance.sessions.deleteBranch(asking.id);
    finishWork();
    await waitFor(() => instance.sessions.get(fork.id).turns.length === 2, 20_000);
    await instance.idle();
    expect(instance.sessions.get(fork.id).turns[1]?.fromEva).toBe(true);
  });

  test("two project works at once get two different clones", async () => {
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n# Example app\n`,
    );
    const instance = start(finishingEngine());
    const input = { projectId: "2025-03-02-1015-example-app", request: "Fix it.", reportToSessionId: null };
    const works = await Promise.all([instance.projectWork.start(input), instance.projectWork.start(input)]);
    expect(works.map((work) => work.clone).sort()).toEqual(["clone-0", "clone-1"]);
    // A work from a terminal reports to no chat: the person asked for it.
    expect(works.map((work) => work.reportsTo)).toEqual([null, null]);
    await instance.idle();
    const third = await instance.projectWork.start(input);
    expect(third.clone).toBe("clone-0");
  });

  test("two new clones at once get two different folders", async () => {
    sandbox.write(
      vault,
      "Projects/2025-03-02-1015-example-app/AGENTS.md",
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n# Example app\n`,
    );
    const instance = start(new FakeEngine());
    const clones = await Promise.all([
      instance.projectWork.newClone("2025-03-02-1015-example-app"),
      instance.projectWork.newClone("2025-03-02-1015-example-app"),
    ]);
    expect(clones.map((clone) => clone.name).sort()).toEqual(["clone-0", "clone-1"]);
  });

  test("the person deletes a clone, and its chats and their forks go with it", async () => {
    const projectId = "2025-03-02-1015-example-app";
    sandbox.write(
      vault,
      `Projects/${projectId}/AGENTS.md`,
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n# Example app\n`,
    );
    const instance = start(new FakeEngine());
    const chat = await instance.projectWork.createSession({ projectId, source: "cli" });
    await instance.sessions.send(chat.id, "hello");
    const fork = instance.sessions.fork(chat.id, instance.sessions.get(chat.id).turns[0]?.lastMessageId ?? "");
    await instance.projectWork.newClone(projectId);
    const other = await instance.projectWork.createSession({
      projectId,
      cloneName: "clone-1",
      source: "cli",
    });

    const cacheRoot = join(homePaths(home).stateFolder, "tool-caches");
    const prepare = (area: string): string =>
      prepareToolCaches({ area, cacheRoot, closed: [], readable: [], socketFilter: false })?.script ?? "";
    const goneCache = prepare(chat.startFolder);
    const keptCache = prepare(other.startFolder);
    expect(existsSync(goneCache)).toBe(true);

    expect(await instance.projectWork.deleteClone(projectId, "clone-0")).toEqual({ deletedChats: [chat.id, fork.id] });
    expect(existsSync(chat.startFolder)).toBe(false);
    // The clone's package cache goes with it, and the other clone keeps its own (#1159).
    expect(existsSync(goneCache)).toBe(false);
    expect(existsSync(goneCache.slice(0, -".sh".length))).toBe(false);
    expect(existsSync(keptCache)).toBe(true);
    await emptyToolCacheTrash(cacheRoot);
    expect(readdirSync(join(cacheRoot, ".removing"))).toEqual([]);
    expect(instance.sessions.list().map((session) => session.id)).toEqual([other.id]);
    expect((await instance.projectWork.clones(projectId)).map((clone) => clone.name)).toEqual(["clone-1"]);
    expect((await instance.projectWork.newClone(projectId)).name).toBe("clone-0");
  });

  test("a new clone, a turn in a clone and a deleted clone each sync the Windows Search rules (#942)", async () => {
    const projectId = "2025-03-02-1015-example-app";
    sandbox.write(
      vault,
      `Projects/${projectId}/AGENTS.md`,
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n# Example app\n`,
    );
    let syncs = 0;
    const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
    const instance = start(
      new FakeEngine(),
      {},
      {
        searchIndex: () => {
          syncs += 1;
          return Promise.resolve({ kind: "synced", added: 0, removed: 0 });
        },
      },
    );
    await instance.projectWork.newClone(projectId);
    await settle();
    expect(syncs).toBe(1);
    const chat = await instance.projectWork.createSession({ projectId, cloneName: "clone-0", source: "cli" });
    await instance.sessions.send(chat.id, "hello");
    await settle();
    expect(syncs).toBe(2);
    await instance.projectWork.deleteClone(projectId, "clone-0");
    await settle();
    expect(syncs).toBe(3);
  });

  test("a clone where Eva works now, or that does not exist, stays", async () => {
    const projectId = "2025-03-02-1015-example-app";
    sandbox.write(
      vault,
      `Projects/${projectId}/AGENTS.md`,
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n`,
    );
    let release: () => void = () => undefined;
    const engine = new FakeEngine(async function* (request) {
      await new Promise<void>((resolve) => (release = resolve));
      yield* FakeEngine.answer(request, "ok");
    });
    const instance = start(engine);
    const chat = await instance.projectWork.createSession({ projectId, source: "cli" });
    const running = instance.sessions.send(chat.id, "long task");
    await waitFor(() => engine.requests.length >= 1);
    expect(
      await instance.projectWork.deleteClone(projectId, "clone-0").catch((caught: unknown) => caught),
    ).toMatchObject({
      code: "session_busy",
    });
    expect(existsSync(chat.startFolder)).toBe(true);
    expect(instance.sessions.list().map((session) => session.id)).toEqual([chat.id]);
    release();
    await running;
    expect(
      await instance.projectWork.deleteClone(projectId, "clone-9").catch((caught: unknown) => caught),
    ).toMatchObject({
      code: "project_not_found",
    });
    expect(
      await instance.projectWork.deleteClone(projectId, "../clone-0").catch((caught: unknown) => caught),
    ).toMatchObject({
      code: "project_not_found",
    });
  });

  test("a clone that Eva pulls now stays", async () => {
    const projectId = "2025-03-02-1015-example-app";
    sandbox.write(
      vault,
      `Projects/${projectId}/AGENTS.md`,
      `---\ncreated: 2025-03-02T10:15\nstatus: active\nrepos:\n  - ${sandbox.remote}\n---\n`,
    );
    let pullStarted = false;
    let release: () => void = () => undefined;
    const runner: ProcessRunner = {
      run: async (command, options) => {
        if (command.includes("pull")) {
          pullStarted = true;
          await new Promise<void>((resolve) => (release = resolve));
        }
        return systemProcessRunner.run(command, options);
      },
    };
    const instance = start(new FakeEngine(), {}, { runner });
    const clone = await instance.projectWork.newClone(projectId);
    const pulling = instance.projectWork.pullClone(projectId, clone.name, "remote");
    await waitFor(() => pullStarted);
    expect(
      await instance.projectWork.deleteClone(projectId, clone.name).catch((caught: unknown) => caught),
    ).toMatchObject({
      code: "session_busy",
    });
    expect(existsSync(clone.path)).toBe(true);
    release();
    await pulling;
  });
});
