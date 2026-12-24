import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { recentTurnsWithSteps } from "../../../../src/frontends/api/session-list.ts";
import type { SessionEvent } from "../../../../src/shared/events.ts";
import { FakeEngine } from "../../../support/fake-engine.ts";
import {
  api,
  call,
  eva,
  headers,
  json,
  setEngine,
  setTurnScript,
  useLocalApiFixture,
} from "../../../support/local-api-fixture.ts";

useLocalApiFixture();
describe("routes", () => {
  test("status reports the vault and its sync state", async () => {
    const status = await json<{ vaultPath: string; vaultSync: { status: string } }>(await call("/api/status"));
    expect(status.vaultSync.status).toBe("ok");
    expect(status.vaultPath).toContain("vault");
  });

  test("a chat: create it, send a message, and read the events on the WebSocket", async () => {
    const events: SessionEvent[] = [];
    const socket = new WebSocket(`${api.url.replace("http", "ws")}/api/events`, {
      headers: headers(),
    } as unknown as string[]);
    await new Promise<void>((resolve) => socket.addEventListener("open", () => resolve()));
    socket.addEventListener("message", (message) => events.push(JSON.parse(String(message.data)) as SessionEvent));

    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant", model: "default" } }),
    );
    expect(
      (await call(`/api/sessions/${session.id}/messages`, { method: "POST", body: { text: "Hello", id: "page-1" } }))
        .status,
    ).toBe(202);
    while (!events.some((event) => event.kind === "turn_finished")) await Bun.sleep(10);
    socket.close();

    // The first message names the chat at once (#1288).
    expect(events.map((event) => event.kind)).toEqual([
      "session_renamed",
      "message_received",
      "turn_started",
      "text",
      "turn_finished",
    ]);
    // The page knows its own message in the turn by the id that it sent (#804).
    expect(events.find((event) => event.kind === "turn_started")).toMatchObject({ message: { clientIds: ["page-1"] } });
    const listed = await json<{ id: string; turnCount: number }[]>(await call("/api/sessions"));
    expect(listed.find((entry) => entry.id === session.id)?.turnCount).toBe(1);
    // A page that lost the answer sends the message again: Eva says that she has it, and runs nothing (#945).
    const again = await call(`/api/sessions/${session.id}/messages`, {
      method: "POST",
      body: { text: "Hello", id: "page-1" },
    });
    expect(again.status).toBe(202);
    expect(await again.json()).toEqual({ accepted: true, repeat: true });
    const fresh = await call(`/api/sessions/${session.id}/messages`, {
      method: "POST",
      body: { text: "New", id: "page-2" },
    });
    expect(await fresh.json()).toEqual({ accepted: true, repeat: false });
  });

  test("serves the background tasks of a running turn, for a page that missed their events", async () => {
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    setTurnScript(async function* (request) {
      yield { kind: "task_changed", taskId: "k1", description: "look around", state: "running" };
      await released;
      yield* FakeEngine.answer(request, "done");
    });
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    const turn = eva.sessions.send(session.id, "go");
    try {
      const deadline = Date.now() + 5_000;
      while (eva.sessions.backgroundTasks().tasks.length === 0 && Date.now() < deadline) await Bun.sleep(5);
      expect((await json<{ tasks: unknown[] }>(await call("/api/tasks"))).tasks).toEqual([
        { taskId: "k1", sessionId: session.id, description: "look around", state: "running" },
      ]);
    } finally {
      release();
      await turn;
    }
    expect((await json<{ tasks: unknown[] }>(await call("/api/tasks"))).tasks).toEqual([]);
  });

  test("a message that waits behind a running turn can be taken back (#1341)", async () => {
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    setTurnScript(async function* (request) {
      await released;
      yield* FakeEngine.answer(request, "done");
    });
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    const turn = eva.sessions.send(session.id, "go", "api", { clientId: "page-0" });
    try {
      while (!eva.sessions.isTurnRunning(session.id)) await Bun.sleep(5);
      await call(`/api/sessions/${session.id}/messages`, { method: "POST", body: { text: "Later", id: "page-1" } });
      const taken = await call(`/api/sessions/${session.id}/messages/page-1`, { method: "DELETE" });
      expect(await taken.json()).toEqual({ withdrawn: true });
      // Once its turn runs, a message stays.
      const started = await call(`/api/sessions/${session.id}/messages/page-0`, { method: "DELETE" });
      expect(await started.json()).toEqual({ withdrawn: false });
    } finally {
      release();
      await turn;
    }
    expect(eva.sessions.get(session.id).turns.map((stored) => stored.userText)).toEqual(["go"]);
  });

  test("serves the steps of a running turn, for a page that missed their events", async () => {
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    setTurnScript(async function* (request) {
      yield { kind: "text", text: "First block.", messageId: "m1" };
      await released;
      yield* FakeEngine.answer(request, "done");
    });
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    const turn = eva.sessions.send(session.id, "go");
    try {
      const deadline = Date.now() + 5_000;
      while (eva.sessions.runningTurns().turns.at(0)?.steps.length !== 1 && Date.now() < deadline) await Bun.sleep(5);
      expect((await json<{ turns: unknown[] }>(await call("/api/turns"))).turns).toMatchObject([
        {
          sessionId: session.id,
          steps: [{ kind: "message", text: "First block.", isError: false, id: "m1" }],
          draft: "",
        },
      ]);
    } finally {
      release();
      await turn;
    }
    expect((await json<{ turns: unknown[] }>(await call("/api/turns"))).turns).toEqual([]);
  });

  test("the session list says which chat runs a turn, for a page that reloads mid-turn", async () => {
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    setTurnScript(async function* (request) {
      await released;
      yield* FakeEngine.answer(request, "done");
    });
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    const runningOf = async (): Promise<boolean | undefined> =>
      (await json<{ id: string; running: boolean }[]>(await call("/api/sessions"))).find(
        (entry) => entry.id === session.id,
      )?.running;
    expect(await runningOf()).toBe(false);
    const turn = eva.sessions.send(session.id, "go");
    try {
      const deadline = Date.now() + 5_000;
      while (!eva.sessions.isTurnRunning(session.id) && Date.now() < deadline) await Bun.sleep(5);
      expect(await runningOf()).toBe(true);
    } finally {
      release();
      await turn;
    }
    expect(await runningOf()).toBe(false);
  });

  test("one chat sends the steps of its recent turns only, and the store keeps them all", async () => {
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    for (let count = 0; count <= recentTurnsWithSteps; count += 1) await eva.sessions.send(session.id, "go");
    const opened = await json<{ id: string; turns: { steps: unknown[] }[]; turnsKey: string }>(
      await call(`/api/sessions/${session.id}`),
    );
    expect(opened.turns.map((turn) => turn.steps.length)).toEqual([0, ...Array<number>(recentTurnsWithSteps).fill(1)]);
    // The list sends no turns, so a long history keeps it small (#1046). Its key tells the page to read the chat again.
    const listed = (await json<Record<string, unknown>[]>(await call("/api/sessions"))).find(
      (entry) => entry["id"] === session.id,
    );
    expect(listed).not.toHaveProperty("turns");
    expect(listed?.["turnsKey"]).toBe(opened.turnsKey);
    expect((await call("/api/sessions/no-such-chat")).status).toBe(404);
    expect(eva.sessions.get(session.id).turns[0]?.steps).toHaveLength(1);
  });

  test("a WebSocket with no token is refused", async () => {
    const socket = new WebSocket(`${api.url.replace("http", "ws")}/api/events`);
    const outcome = await new Promise<string>((resolve) => {
      socket.addEventListener("open", () => resolve("open"));
      socket.addEventListener("error", () => resolve("refused"));
      socket.addEventListener("close", () => resolve("refused"));
    });
    expect(outcome).toBe("refused");
  });

  test("fork and retry make new branches", async () => {
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    await eva.sessions.send(session.id, "one");
    const atMessageId = eva.sessions.get(session.id).turns[0]?.lastMessageId;
    const fork = await json<{ session: { parentId: string }; notice: string | null }>(
      await call(`/api/sessions/${session.id}/fork`, { method: "POST", body: { atMessageId } }),
    );
    expect(fork).toMatchObject({ session: { parentId: session.id }, notice: null });
    const retry = await call(`/api/sessions/${session.id}/retry`, { method: "POST", body: { turnIndex: 0 } });
    expect(retry.status).toBe(200);
    expect(await json<{ notice: null }>(retry)).toMatchObject({ notice: null });
    const preview = await call(`/api/sessions/${session.id}/retry-undo?turnIndex=0`);
    expect(await json(preview)).toEqual({ restore: [], changed: [], notKept: [], answers: 0 });
    const undone = await call(`/api/sessions/${session.id}/retry`, {
      method: "POST",
      body: { turnIndex: 0, undo: true },
    });
    expect(undone.status).toBe(200);
    expect((await call(`/api/sessions/${session.id}/retry-undo?turnIndex=x`)).status).toBe(400);
    expect((await call(`/api/sessions/${session.id}/retry-undo`)).status).toBe(400);
  });

  test("a fork or a retry refuses a choice of files that it does not know", async () => {
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    const fork = await call(`/api/sessions/${session.id}/fork`, {
      method: "POST",
      body: { atMessageId: "m1", files: "somewhere" },
    });
    expect(fork.status).toBe(400);
    const retry = await call(`/api/sessions/${session.id}/retry`, {
      method: "POST",
      body: { turnIndex: 0, files: "somewhere" },
    });
    expect(retry.status).toBe(400);
  });

  test("opens a new chat from a summary of a chat, and a 404 for an unknown chat (#522)", async () => {
    setTurnScript((request) => FakeEngine.answer(request, request.mode === "model-call" ? "Goal: a trip." : "Sure."));
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    await eva.sessions.send(session.id, "Plan a trip");
    const response = await call(`/api/sessions/${session.id}/summary-chat`, { method: "POST", body: {} });
    expect(response.status).toBe(201);
    const made = await json<{ session: { continuedFrom: string; firstMessageDraft: string }; summaryFailure: null }>(
      response,
    );
    expect(made.session.continuedFrom).toBe(session.id);
    expect(made.session.firstMessageDraft).toContain("Goal: a trip.");
    expect(made.summaryFailure).toBeNull();
    const missing = await call("/api/sessions/missing/summary-chat", { method: "POST", body: {} });
    expect(missing.status).toBe(404);
  });

  test("names a chat or a fork from its turns, and refuses a bad body (#996)", async () => {
    setTurnScript((request) => FakeEngine.answer(request, request.mode === "model-call" ? "Rome trip" : "Sure."));
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    await eva.sessions.send(session.id, "Plan a trip");
    const chat = await call(`/api/sessions/${session.id}/auto-rename`, { method: "POST", body: { target: "chat" } });
    expect(await json<{ title: string }>(chat)).toMatchObject({ title: "Rome trip" });
    const fork = await call(`/api/sessions/${session.id}/auto-rename`, { method: "POST", body: { target: "fork" } });
    expect(await json<{ forkName: string }>(fork)).toMatchObject({ forkName: "Rome trip" });
    const bad = await call(`/api/sessions/${session.id}/auto-rename`, { method: "POST", body: { target: "x" } });
    expect(bad.status).toBe(400);
  });

  test("explains a step in plain words with the cheapest model, and refuses a bad body (#963)", async () => {
    setTurnScript((request) =>
      FakeEngine.answer(request, request.mode === "model-call" ? "1. Delete the build folder." : "Sure."),
    );
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    await eva.sessions.send(session.id, "clean up");
    const response = await call(`/api/sessions/${session.id}/explain-step`, {
      method: "POST",
      body: { kind: "command", input: '{"command":"rm -rf build"}', output: "" },
    });
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({ text: "1. Delete the build folder." });
    expect(
      (await call(`/api/sessions/${session.id}/explain-step`, { method: "POST", body: { kind: "x" } })).status,
    ).toBe(400);
    const missing = await call("/api/sessions/missing/explain-step", {
      method: "POST",
      body: { kind: "tool", input: "{}" },
    });
    expect(missing.status).toBe(404);
  });

  test("gives the whole input and output of a step, null for an unknown step, and a 404 for an unknown chat", async () => {
    setTurnScript((request) => [
      { kind: "tool_started", toolUseId: "t1", name: "Read", category: "tool", summary: "Read x", input: "{}" },
      { kind: "tool_finished", toolUseId: "t1", isError: false, output: "the file" },
      ...FakeEngine.answer(request, "done"),
    ]);
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    await eva.sessions.send(session.id, "read it");
    expect(await json(await call(`/api/sessions/${session.id}/steps/t1`))).toEqual({
      input: "{}",
      output: "the file",
    });
    expect(await json(await call(`/api/sessions/${session.id}/steps/t9`))).toEqual({ input: null, output: null });
    expect((await call("/api/sessions/unknown/steps/t1")).status).toBe(404);
  });

  test("gives the parts of a chat's context, and a 404 for an unknown chat (issue 700)", async () => {
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    const parts = await json<{ group: string; title: string }[]>(await call(`/api/sessions/${session.id}/context`));
    // The fake engine lists no part of its own.
    expect(parts.map((part) => [part.group, part.title])).toEqual([
      ["prompt", "Eva's prompt"],
      ["prompt", "Your rules for Eva"],
      // The test vault has an active project, so the pinned files are a part too (#690, #769).
      ["prompt", "Your pinned files"],
      // The format settings follow the pinned files (#770).
      ["prompt", "Your format settings"],
      // The places of the About me note and the Life kinds (#1182).
      ["prompt", "Your places"],
      // The default levels ask for every outward action, so their block is a part too (#914).
      ["prompt", "Your action levels"],
      ["message", "Before each message"],
    ]);
    expect((await call("/api/sessions/unknown/context")).status).toBe(404);
  });

  test("a delete removes the chat and its forks, and an unknown chat is a 404", async () => {
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    await eva.sessions.send(session.id, "one");
    const fork = eva.sessions.fork(session.id, eva.sessions.get(session.id).turns[0]?.lastMessageId ?? "");
    const deleted = await call(`/api/sessions/${session.id}`, { method: "DELETE" });
    expect(deleted.status).toBe(200);
    expect((await json<{ deleted: string[] }>(deleted)).deleted.sort()).toEqual([session.id, fork.id].sort());
    expect(eva.sessions.list()).toEqual([]);
    expect((await call(`/api/sessions/${session.id}`, { method: "DELETE" })).status).toBe(404);
  });

  test("renames a chat, and refuses an empty title or an unknown chat", async () => {
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    const renamed = await call(`/api/sessions/${session.id}/rename`, { method: "POST", body: { title: "Trip plans" } });
    expect(renamed.status).toBe(200);
    expect((await json<{ title: string }>(renamed)).title).toBe("Trip plans");
    expect(eva.sessions.get(session.id).title).toBe("Trip plans");
    const empty = await call(`/api/sessions/${session.id}/rename`, { method: "POST", body: { title: "  " } });
    expect(empty.status).toBe(400);
    const missing = await call("/api/sessions/missing/rename", { method: "POST", body: { title: "Trip plans" } });
    expect(missing.status).toBe(404);
  });

  test("names a fork, and refuses an empty name or an unknown chat (issue 637)", async () => {
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    await eva.sessions.send(session.id, "one");
    const fork = eva.sessions.fork(session.id, eva.sessions.get(session.id).turns[0]?.lastMessageId ?? "");
    const named = await call(`/api/sessions/${fork.id}/fork-name`, { method: "POST", body: { name: "Short answer" } });
    expect(named.status).toBe(200);
    expect((await json<{ forkName: string }>(named)).forkName).toBe("Short answer");
    const empty = await call(`/api/sessions/${fork.id}/fork-name`, { method: "POST", body: { name: "  " } });
    expect(empty.status).toBe(400);
    const missing = await call("/api/sessions/missing/fork-name", { method: "POST", body: { name: "Short" } });
    expect(missing.status).toBe(404);
  });

  test("deletes one branch and keeps its forks, or refuses an unknown chat (issue 647)", async () => {
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    await eva.sessions.send(session.id, "one");
    const fork = eva.sessions.fork(session.id, eva.sessions.get(session.id).turns[0]?.lastMessageId ?? "");
    const deleted = await call(`/api/sessions/${session.id}/delete-branch`, { method: "POST" });
    expect(deleted.status).toBe(200);
    expect(await json<unknown>(deleted)).toEqual({ deleted: [session.id], heirId: fork.id });
    expect(eva.sessions.get(fork.id).parentId).toBeNull();
    const missing = await call("/api/sessions/missing/delete-branch", { method: "POST" });
    expect(missing.status).toBe(404);
  });

  test("marks the turns of a chat as seen, and refuses a bad count or an unknown chat (issue 381)", async () => {
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    // The chat has no turn yet, so no count can mark one as seen.
    const seen = await call(`/api/sessions/${session.id}/seen`, { method: "POST", body: { turnCount: 3 } });
    expect(seen.status).toBe(200);
    expect((await json<{ seenTurns: number }>(seen)).seenTurns).toBe(0);
    const bad = await call(`/api/sessions/${session.id}/seen`, { method: "POST", body: { turnCount: -1 } });
    expect(bad.status).toBe(400);
    const missing = await call("/api/sessions/missing/seen", { method: "POST", body: { turnCount: 1 } });
    expect(missing.status).toBe(404);
  });

  test("marks the last turn of a chat as unread, and refuses an unknown chat (#1101)", async () => {
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    await eva.sessions.send(session.id, "one");
    eva.sessions.markSeen(session.id, 1);
    const unread = await call(`/api/sessions/${session.id}/unread`, { method: "POST" });
    expect(unread.status).toBe(200);
    expect((await json<{ seenTurns: number }>(unread)).seenTurns).toBe(0);
    const missing = await call("/api/sessions/missing/unread", { method: "POST" });
    expect(missing.status).toBe(404);
  });

  test("keeps the unsent text of a chat for every page, and sends each change on the socket (issue 652)", async () => {
    const events: { kind: string; [field: string]: unknown }[] = [];
    const socket = new WebSocket(`${api.url.replace("http", "ws")}/api/events?devices`, {
      headers: headers(),
    } as unknown as string[]);
    await new Promise<void>((resolve) => socket.addEventListener("open", () => resolve()));
    socket.addEventListener("message", (message) => events.push(JSON.parse(String(message.data)) as { kind: string }));
    const saved = await call("/api/unsent-texts/new-chat", {
      method: "PUT",
      body: { text: "Half a thought", keepEmpty: false, writer: "page-1", base: null },
    });
    expect(saved.status).toBe(200);
    const { revision } = await json<{ revision: number }>(saved);
    expect(await json(await call("/api/unsent-texts"))).toEqual({
      revision,
      texts: { "new-chat": { text: "Half a thought", revision } },
      removed: {},
    });
    // Another page that built on an older text gets Eva's text instead of writing over it.
    const stale = await call("/api/unsent-texts/new-chat", {
      method: "PUT",
      body: { text: "Older", keepEmpty: false, writer: "page-2", base: revision - 1 },
    });
    expect(await json(stale)).toEqual({ accepted: false, text: "Half a thought", revision });
    while (!events.some((event) => event.kind === "unsent_text")) await Bun.sleep(10);
    socket.close();
    expect(events.find((event) => event.kind === "unsent_text")).toEqual({
      kind: "unsent_text",
      key: "new-chat",
      text: "Half a thought",
      revision,
      writer: "page-1",
    });
    const bad = await call("/api/unsent-texts/new-chat", {
      method: "PUT",
      body: { text: 3, writer: "page-1", base: null },
    });
    expect(bad.status).toBe(400);
    const badKey = await call("/api/unsent-texts/a%2Fb", {
      method: "PUT",
      body: { text: "Hi", keepEmpty: false, writer: "page-1", base: null },
    });
    expect(badKey.status).toBe(400);
  });

  test("the delete of a chat removes its unsent text (issue 652)", async () => {
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    await call(`/api/unsent-texts/${session.id}`, {
      method: "PUT",
      body: { text: "Never sent", keepEmpty: false, writer: "page-1", base: null },
    });
    eva.sessions.delete(session.id);
    expect((await json<{ texts: Record<string, unknown> }>(await call("/api/unsent-texts"))).texts).toEqual({});
    // A late write of the deleted chat, such as at a page hide, leaves no text behind.
    const late = await call(`/api/unsent-texts/${session.id}`, {
      method: "PUT",
      body: { text: "Too late", keepEmpty: false, writer: "page-1", base: null },
    });
    expect(late.status).toBe(404);
    expect((await json<{ texts: Record<string, unknown> }>(await call("/api/unsent-texts"))).texts).toEqual({});
  });

  test("archives and brings back a chat, and refuses a bad body or an unknown chat (issue 388)", async () => {
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    const archived = await call(`/api/sessions/${session.id}/archive`, { method: "POST", body: { archived: true } });
    expect(archived.status).toBe(200);
    expect((await json<{ archived: boolean }>(archived)).archived).toBe(true);
    const back = await call(`/api/sessions/${session.id}/archive`, { method: "POST", body: { archived: false } });
    expect((await json<{ archived: boolean }>(back)).archived).toBe(false);
    const bad = await call(`/api/sessions/${session.id}/archive`, { method: "POST", body: { archived: "yes" } });
    expect(bad.status).toBe(400);
    const missing = await call("/api/sessions/missing/archive", { method: "POST", body: { archived: true } });
    expect(missing.status).toBe(404);
  });

  test("archives a chat until a time, and refuses a time that passed (#1521)", async () => {
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    const path = `/api/sessions/${session.id}/archive`;
    const late = await call(path, { method: "POST", body: { archived: true, remindAt: "2020-01-01T09:00:00.000Z" } });
    expect(late.status).toBe(400);
    expect((await json<{ error: string }>(late)).error).toBe("Pick a time in the future.");
    const remindAt = "2999-01-01T09:00:00.000Z";
    const waits = await call(path, { method: "POST", body: { archived: true, remindAt } });
    expect(await json<object>(waits)).toMatchObject({ archived: true, remindAt });
    expect(await json<object[]>(await call("/api/sessions"))).toMatchObject([{ remindAt }]);
  });

  test("the composer's chips set the engine before the first message, and the model at any time (#545)", async () => {
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    const model = await call(`/api/sessions/${session.id}/model`, { method: "POST", body: { model: "haiku" } });
    expect(model.status).toBe(200);
    expect((await json<{ modelAlias: string }>(model)).modelAlias).toBe("haiku");
    const engine = await call(`/api/sessions/${session.id}/engine`, {
      method: "POST",
      body: { engine: "claude-code" },
    });
    expect(engine.status).toBe(200);
    expect((await json<{ engine: string }>(engine)).engine).toBe("claude-code");
    // The demo has no pi program.
    const missingEngine = await call(`/api/sessions/${session.id}/engine`, { method: "POST", body: { engine: "pi" } });
    expect(missingEngine.status).toBe(409);
    const badModel = await call(`/api/sessions/${session.id}/model`, { method: "POST", body: { model: "big" } });
    expect(badModel.status).toBe(400);

    await eva.sessions.send(session.id, "one");
    const lateEngine = await call(`/api/sessions/${session.id}/engine`, {
      method: "POST",
      body: { engine: "claude-code" },
    });
    expect(lateEngine.status).toBe(409);
    const late = await call(`/api/sessions/${session.id}/model`, { method: "POST", body: { model: "opus" } });
    expect(late.status).toBe(200);
    expect(eva.sessions.get(session.id).modelAlias).toBe("opus");

    // The effort changes between turns too (#419).
    const effort = await call(`/api/sessions/${session.id}/effort`, { method: "POST", body: { effort: "high" } });
    expect(effort.status).toBe(200);
    expect((await json<{ effort: string }>(effort)).effort).toBe("high");
    const badEffort = await call(`/api/sessions/${session.id}/effort`, { method: "POST", body: { effort: "huge" } });
    expect(badEffort.status).toBe(400);
    // A new chat takes its effort in the same call, so a failed second call leaves no empty chat.
    const made = await call("/api/sessions", { method: "POST", body: { mode: "assistant", effort: "low" } });
    expect((await json<{ effort: string }>(made)).effort).toBe("low");
    // A page from before #550 sends the old Default. It means the settings' model and effort.
    const old = await call("/api/sessions", {
      method: "POST",
      body: { mode: "assistant", model: "default", effort: "default" },
    });
    expect(old.status).toBe(201);
    const oldChat = await json<{ id: string; modelAlias: string; effort: string }>(old);
    expect(oldChat).toMatchObject({ modelAlias: "opus", effort: "medium" });
    await call(`/api/sessions/${oldChat.id}/model`, { method: "POST", body: { model: "haiku" } });
    await call(`/api/sessions/${oldChat.id}/effort`, { method: "POST", body: { effort: "max" } });
    const oldModel = await call(`/api/sessions/${oldChat.id}/model`, { method: "POST", body: { model: "default" } });
    expect((await json<{ modelAlias: string }>(oldModel)).modelAlias).toBe("opus");
    const oldEffort = await call(`/api/sessions/${oldChat.id}/effort`, {
      method: "POST",
      body: { effort: "default" },
    });
    expect((await json<{ effort: string }>(oldEffort)).effort).toBe("medium");
  });

  test("a new Project chat takes its model and its effort too (#1514)", async () => {
    // A general project has no clone, so the chat needs no repository.
    const { vaultPath } = await json<{ vaultPath: string }>(await call("/api/status"));
    const folder = join(vaultPath, "Projects", "2026-02-03-0915-garden");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "AGENTS.md"), "---\ncreated: 2026-02-03T09:15\nstatus: active\ntype: general\n---\n");
    const body = { mode: "project", projectId: "2026-02-03-0915-garden", model: "haiku", effort: "max" };
    const made = await call("/api/sessions", { method: "POST", body });
    expect(await json(made)).toMatchObject({ mode: "project", modelAlias: "haiku", effort: "max" });
  });

  test("reads the filter words in the search text, and a status parameter wins", async () => {
    const closed = await json<unknown[]>(
      await call(`/api/projects?text=${encodeURIComponent("example status:closed")}`),
    );
    expect(closed).toEqual([]);
    const active = await json<{ id: string }[]>(
      await call(`/api/projects?text=${encodeURIComponent("example status:closed")}&status=active`),
    );
    expect(active.map((project) => project.id)).toEqual(["2025-03-02-1015-example-app"]);
    const tagged = await json<unknown[]>(await call(`/api/projects?text=${encodeURIComponent("#web")}&tag=missing`));
    expect(tagged).toEqual([]);
  });

  test("an unknown session is a 404, and a bad body is a 400", async () => {
    expect((await call("/api/sessions/missing/messages", { method: "POST", body: { text: "x" } })).status).toBe(404);
    // The page's id comes back in every event, so it takes only plain letters, digits and dashes (#804).
    const badId = { text: "x", id: "<script>" };
    expect((await call("/api/sessions/missing/messages", { method: "POST", body: badId })).status).toBe(400);
    expect((await call("/api/sessions", { method: "POST", body: { mode: "dreaming" } })).status).toBe(400);
    expect((await call("/api/nothing-here")).status).toBe(404);
  });

  test("an error message leaves the API redacted (lesson 95)", async () => {
    const secretShaped = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    const response = await call(`/api/sessions/${secretShaped}/messages`, { method: "POST", body: { text: "x" } });
    expect(response.status).toBe(404);
    const message = (await json<{ error: string }>(response)).error;
    expect(message).toContain("[redacted]");
    expect(message).not.toContain(secretShaped);
  });

  test("an approval answer reaches the waiting turn", async () => {
    setEngine(new FakeEngine());
    const response = await call("/api/approvals/unknown-request", { method: "POST", body: { answer: "allow" } });
    expect(response.status).toBe(204);
  });

  test("lists the approvals that wait, so a client that reconnects can still answer them", async () => {
    expect(await json<unknown[]>(await call("/api/approvals"))).toEqual([]);
    setTurnScript(async function* (request) {
      await request.requestApproval({ requestId: "x", toolName: "Bash", summary: "gh issue create" });
      yield* FakeEngine.answer(request, "done");
    });
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    const turn = eva.sessions.send(session.id, "go");
    let listed = await json<{ requestId: string }[]>(await call("/api/approvals"));
    while (listed.length === 0) {
      await Bun.sleep(10);
      listed = await json<{ requestId: string }[]>(await call("/api/approvals"));
    }
    expect(listed[0]).toMatchObject({ sessionId: session.id, toolName: "Bash", summary: "gh issue create" });
    eva.sessions.answerApproval(listed[0]?.requestId ?? "", "deny");
    await turn;
    expect(await json<unknown[]>(await call("/api/approvals"))).toEqual([]);
  });

  test("explains a waiting request once, and refuses a question or a request that is gone (#1324)", async () => {
    let explains = 0;
    setTurnScript(async function* (request) {
      if (request.mode === "model-call") {
        explains += 1;
        yield* FakeEngine.answer(request, "1. Open an issue on GitHub.");
        return;
      }
      await request.requestApproval({ requestId: "", toolName: "Bash", summary: "gh issue create" });
      await request.askQuestions("AskUserQuestion", [
        { question: "Which?", header: "", multiSelect: false, options: [] },
      ]);
      yield* FakeEngine.answer(request, "done");
    });
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    const turn = eva.sessions.send(session.id, "go");
    const next = async (): Promise<string> => {
      let listed = await json<{ requestId: string }[]>(await call("/api/approvals"));
      while (listed.length === 0) {
        await Bun.sleep(10);
        listed = await json<{ requestId: string }[]>(await call("/api/approvals"));
      }
      return listed[0]?.requestId ?? "";
    };
    const first = await next();
    const explain = (requestId: string): Promise<Response> =>
      call(`/api/approvals/${requestId}/explain`, { method: "POST" });
    const answers = await Promise.all([explain(first), explain(first)]);
    for (const response of answers) {
      expect(response.status).toBe(200);
      expect(await json(response)).toEqual({ text: "1. Open an issue on GitHub." });
    }
    // A second device or a reload gets the same answer, with no new model call.
    expect(explains).toBe(1);
    eva.sessions.answerApproval(first, "allow");
    const question = await next();
    const refused = await explain(question);
    expect(refused.status).toBe(400);
    expect(await json<{ code: string }>(refused)).toMatchObject({ code: "approval_invalid" });
    eva.sessions.answerApproval(question, "deny");
    await turn;
    expect((await explain(first)).status).toBe(400);
  });

  test("a failed explanation of a request is not kept, so Try again asks the model again (#1324)", async () => {
    let explains = 0;
    setTurnScript(async function* (request) {
      if (request.mode === "model-call") {
        explains += 1;
        if (explains === 1) {
          yield { kind: "turn_failed", reason: "no login" };
          return;
        }
        yield* FakeEngine.answer(request, "1. List the files.");
        return;
      }
      await request.requestApproval({ requestId: "", toolName: "Bash", summary: "ls" });
      yield* FakeEngine.answer(request, "done");
    });
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    const turn = eva.sessions.send(session.id, "go");
    let listed = await json<{ requestId: string }[]>(await call("/api/approvals"));
    while (listed.length === 0) {
      await Bun.sleep(10);
      listed = await json<{ requestId: string }[]>(await call("/api/approvals"));
    }
    const requestId = listed[0]?.requestId ?? "";
    const failed = await call(`/api/approvals/${requestId}/explain`, { method: "POST" });
    expect(failed.status).toBe(502);
    const again = await call(`/api/approvals/${requestId}/explain`, { method: "POST" });
    expect(await json(again)).toEqual({ text: "1. List the files." });
    expect(explains).toBe(2);
    eva.sessions.answerApproval(requestId, "allow");
    await turn;
  });

  test("the answer always allows the request and sets its categories to allow", async () => {
    const outcomes: string[] = [];
    setTurnScript(async function* (request) {
      outcomes.push(
        await request.requestApproval({
          requestId: "",
          toolName: "Bash",
          summary: "git push",
          categories: ["pushCode"],
        }),
      );
      outcomes.push(await request.requestApproval({ requestId: "", toolName: "Bash", summary: "ls" }));
      yield* FakeEngine.answer(request, "done");
    });
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    const turn = eva.sessions.send(session.id, "go");
    const next = async (): Promise<string> => {
      let listed = await json<{ requestId: string }[]>(await call("/api/approvals"));
      while (listed.length === 0) {
        await Bun.sleep(10);
        listed = await json<{ requestId: string }[]>(await call("/api/approvals"));
      }
      return listed[0]?.requestId ?? "";
    };
    const first = await next();
    const both = await call(`/api/approvals/${first}`, { method: "POST", body: { answer: "always", answers: [] } });
    expect(both.status).toBe(400);
    expect((await call(`/api/approvals/${first}`, { method: "POST", body: { answer: "always" } })).status).toBe(204);
    expect(eva.settings.public().config.outwardActions.pushCode).toBe("allow");
    expect(eva.settings.public().config.outwardActions.github).toBe("ask");
    // A request with no category refuses the answer and stays open.
    const second = await next();
    const refused = await call(`/api/approvals/${second}`, { method: "POST", body: { answer: "always" } });
    expect(refused.status).toBe(400);
    expect(await json<{ code: string }>(refused)).toMatchObject({ code: "approval_invalid" });
    eva.sessions.answerApproval(second, "deny");
    await turn;
    expect(outcomes).toEqual(["allow", "deny"]);
    expect((await call("/api/approvals/gone", { method: "POST", body: { answer: "always" } })).status).toBe(204);
  });

  test("the answer always also allows the other waiting requests of the same action", async () => {
    let outcomes: string[] = [];
    setTurnScript(async function* (request) {
      const ask = (summary: string, categories: ("pushCode" | "github")[]): Promise<string> =>
        request.requestApproval({ requestId: "", toolName: "Bash", summary, categories });
      // Subagents ask in parallel, so several requests of one action wait at once.
      outcomes = await Promise.all([
        ask("git push a", ["pushCode"]),
        ask("git push b", ["pushCode"]),
        ask("gh pr merge 1", ["github"]),
      ]);
      yield* FakeEngine.answer(request, "done");
    });
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    const turn = eva.sessions.send(session.id, "go");
    let listed = await json<{ requestId: string; summary: string }[]>(await call("/api/approvals"));
    while (listed.length < 3) {
      await Bun.sleep(10);
      listed = await json<{ requestId: string; summary: string }[]>(await call("/api/approvals"));
    }
    const idOf = (summary: string): string => listed.find((item) => item.summary === summary)?.requestId ?? "";
    await call(`/api/approvals/${idOf("git push a")}`, { method: "POST", body: { answer: "always" } });
    const left = await json<{ summary: string }[]>(await call("/api/approvals"));
    expect(left.map((item) => item.summary)).toEqual(["gh pr merge 1"]);
    eva.sessions.answerApproval(idOf("gh pr merge 1"), "deny");
    await turn;
    expect(outcomes).toEqual(["allow", "allow", "deny"]);
  });

  test("the answers to the model's questions reach the turn, and a bad answer is refused", async () => {
    const outcomes: unknown[] = [];
    setTurnScript(async function* (request) {
      const question = {
        question: "Which format?",
        header: "Format",
        options: [
          { label: "Talk", description: "" },
          { label: "Form", description: "" },
        ],
        multiSelect: false,
      };
      outcomes.push(await request.askQuestions("AskUserQuestion", [question]));
      yield* FakeEngine.answer(request, "done");
    });
    const session = await json<{ id: string }>(
      await call("/api/sessions", { method: "POST", body: { mode: "assistant" } }),
    );
    const turn = eva.sessions.send(session.id, "go");
    let listed = await json<{ requestId: string; questions?: unknown[] }[]>(await call("/api/approvals"));
    while (listed.length === 0) {
      await Bun.sleep(10);
      listed = await json<{ requestId: string; questions?: unknown[] }[]>(await call("/api/approvals"));
    }
    expect(listed[0]?.questions).toHaveLength(1);
    const path = `/api/approvals/${listed[0]?.requestId ?? ""}`;
    const plain = await call(path, { method: "POST", body: { answer: "allow" } });
    expect(plain.status).toBe(400);
    expect(await json<{ code: string }>(plain)).toMatchObject({ code: "approval_invalid" });
    const shapeless = await call(path, { method: "POST", body: { answer: "allow", answers: [{ selected: ["x"] }] } });
    expect(shapeless.status).toBe(400);
    const answered = await call(path, { method: "POST", body: { answer: "allow", answers: [{ selected: [1] }] } });
    expect(answered.status).toBe(204);
    await turn;
    expect(outcomes).toEqual([[{ selected: [1] }]]);
  });
});
