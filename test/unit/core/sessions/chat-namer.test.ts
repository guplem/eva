import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelCalls } from "../../../../src/core/model-calls/model-calls.ts";
import { ChatNamer, chatNameRulesPath, defaultChatNameRules } from "../../../../src/core/sessions/chat-namer.ts";
import type { BranchNameRequest } from "../../../../src/core/sessions/session-manager.ts";
import { defaultChatNameSettings, type ChatNameSettings } from "../../../../src/shared/chat-names.ts";
import type { LogLevel } from "../../../../src/shared/logger.ts";
import { FakeEngine, type FakeTurnScript } from "../../../support/fake-engine.ts";

let vault: string;
let logs: { level: LogLevel; message: string }[];
let settings: ChatNameSettings;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "eva-chat-namer-"));
  logs = [];
  settings = defaultChatNameSettings;
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function namer(script?: FakeTurnScript): { namer: ChatNamer; engine: FakeEngine } {
  const engine = new FakeEngine(script);
  const calls = new ModelCalls({ engines: [engine], environment: {}, redact: (text) => text, timeoutMs: 5_000 });
  return {
    engine,
    namer: new ChatNamer({
      vaultPath: vault,
      modelCalls: calls,
      settings: () => settings,
      logger: { log: (level, message) => logs.push({ level, message }) },
    }),
  };
}

function writeRules(text: string): void {
  mkdirSync(join(vault, ".eva", "settings"), { recursive: true });
  writeFileSync(chatNameRulesPath(vault), text);
}

/** A turn as the session record stores it, with only the fields that a name reads. */
function turnOf(userText: string, answerText: string): BranchNameRequest["turns"][number] {
  return { userText, answerText, failure: null } as BranchNameRequest["turns"][number];
}

function branch(turns: BranchNameRequest["turns"], change: Partial<BranchNameRequest> = {}): BranchNameRequest {
  return {
    engine: "claude-code",
    model: "opus",
    turns,
    currentName: "Implement issue 50",
    earlierNames: [],
    ...change,
  };
}

const first = branch([turnOf("Implement issue 50", "Done.")]);

describe("when Eva names a chat (#1288)", () => {
  test("a vault that chose nothing names its chats, also with no rules", () => {
    const { namer: fresh } = namer();
    expect(fresh.enabled()).toBe(true);
    expect([1, 2, 10].filter((turn) => fresh.namesAfter(turn))).toEqual([1, 10]);
  });

  test("an empty rules file from before #1288 means that the person turned the names off", () => {
    writeRules("  \n");
    expect(namer().namer.enabled()).toBe(false);
    expect(namer().namer.namesAfter(1)).toBe(false);
  });

  test("the switch wins over the file", () => {
    writeRules("");
    settings = { ...defaultChatNameSettings, enabled: true };
    expect(namer().namer.enabled()).toBe(true);
    settings = { ...defaultChatNameSettings, enabled: false };
    writeRules("Lead with an emoji.");
    expect(namer().namer.namesAfter(1)).toBe(false);
  });
});

describe("the chat namer", () => {
  test("without rules, it follows Eva's default rules, on the chosen tier", async () => {
    const { namer: withoutRules, engine } = namer((request) => FakeEngine.answer(request, "Issue 50"));
    expect(await withoutRules.name(first)).toBe("Issue 50");
    const request = engine.requests[0];
    expect(request?.model).toBe("haiku");
    expect(request?.prompt).toContain(`<rules>\n${defaultChatNameRules}\n</rules>`);
    settings = { ...defaultChatNameSettings, model: "sonnet" };
    await withoutRules.name(first);
    expect(engine.requests[1]?.model).toBe("sonnet");
  });

  test("it gives the model the rules, the picked turns, the current name and the earlier names", async () => {
    writeRules("Name an issue chat `Implementing #N`.");
    const { namer: withRules, engine } = namer((request) => FakeEngine.answer(request, "Implementing #50"));
    expect(await withRules.name({ ...first, earlierNames: ["Issue 50"] })).toBe("Implementing #50");
    const request = engine.requests[0];
    expect(request?.appendSystemPrompt).toContain("one line");
    expect(request?.appendSystemPrompt).toContain("keep it");
    expect(request?.prompt).toContain("<rules>\nName an issue chat `Implementing #N`.\n</rules>");
    expect(request?.prompt).toContain("Turn 1 of 1\n\nPerson: Implement issue 50\n\nAgent: Done.");
    expect(request?.prompt).toContain("<current-name>\nImplement issue 50\n</current-name>");
    expect(request?.prompt).toContain("<earlier-names>\nIssue 50\n</earlier-names>");
  });

  test("without the earlier names, the model sees no name of the chat", async () => {
    settings = { ...defaultChatNameSettings, readEarlierNames: false };
    const { namer: fresh, engine } = namer((request) => FakeEngine.answer(request, "Issue 50"));
    await fresh.name({ ...first, earlierNames: ["Issue 50"] });
    expect(engine.requests[0]?.prompt).not.toContain("current-name");
    expect(engine.requests[0]?.prompt).not.toContain("earlier-names");
  });

  test("it reads only the turns that the settings pick", async () => {
    settings = { ...defaultChatNameSettings, lastTurns: 2, samplePercent: 0, includeFirst: true };
    const { namer: picking, engine } = namer((request) => FakeEngine.answer(request, "Rome trip"));
    const turns = Array.from({ length: 20 }, (_, index) => turnOf(`Question ${String(index + 1)}`, "ok"));
    await picking.name(branch(turns));
    const prompt = engine.requests[0]?.prompt ?? "";
    expect(prompt).toContain("Turn 1 of 20\n\nPerson: Question 1\n");
    expect(prompt).toContain("Turn 19 of 20");
    expect(prompt).toContain("Turn 20 of 20");
    expect(prompt).not.toContain("Question 10\n");
  });

  test("a long chat stays a small call, and keeps its first turn and its newest turn", async () => {
    settings = { ...defaultChatNameSettings, lastTurns: 50, sampleMax: 50, samplePercent: 100 };
    const { namer: longChat, engine } = namer((request) => FakeEngine.answer(request, "Rome trip"));
    const turns = Array.from({ length: 120 }, (_, index) =>
      turnOf(
        index === 0 ? "Plan a trip to Rome" : `Question ${String(index + 1)} ${"x".repeat(1_000)}`,
        "y".repeat(1_000),
      ),
    );
    await longChat.name(branch(turns));
    const prompt = engine.requests[0]?.prompt ?? "";
    expect(prompt).toContain("Person: Plan a trip to Rome");
    expect(prompt).toContain("Turn 120 of 120");
    expect(prompt.length).toBeLessThan(14_000);
  });

  test("it keeps the first line of the answer, without quotes, and cuts long texts it sends", async () => {
    const { namer: fresh, engine } = namer((request) =>
      FakeEngine.answer(request, '\n  "🚀 Launch plan"  \nBecause it is about a launch.'),
    );
    expect(await fresh.name(branch([turnOf("x".repeat(5_000), "Done.")]))).toBe("🚀 Launch plan");
    expect(engine.requests[0]?.prompt.length).toBeLessThan(5_000);
  });

  test.each([
    ["**Rome trip**", "Rome trip"],
    ["Name: Rome trip", "Rome trip"],
    ["Chat title: *Rome trip*", "Rome trip"],
    ["# Rome trip", "Rome trip"],
    ["- Rome trip", "Rome trip"],
    ["“Rome trip.”", "Rome trip"],
    ["Implementing #50", "Implementing #50"],
    ["v2.", "v2."],
    ['"Budget".', "Budget"],
    ["**Budget**.", "Budget"],
    ["Title:\nTrip to Rome", "Trip to Rome"],
    ["Here is a name:\n\nTrip to Rome", "Trip to Rome"],
  ])("it cleans the model's habits from %p", async (answer, name) => {
    const { namer: fresh } = namer((request) => FakeEngine.answer(request, answer));
    expect(await fresh.name(first)).toBe(name);
  });

  test("the rules read back as saved, and an empty save removes the file, so the default rules apply", () => {
    const { namer: rulesNamer } = namer();
    expect(rulesNamer.rules()).toBe("");
    rulesNamer.saveRules("  ");
    expect(existsSync(chatNameRulesPath(vault))).toBe(false);
    rulesNamer.saveRules("  Lead with an emoji.\r\n");
    expect(rulesNamer.rules()).toBe("Lead with an emoji.");
    rulesNamer.saveRules("");
    expect(rulesNamer.rules()).toBe("");
    expect(existsSync(chatNameRulesPath(vault))).toBe(false);
    expect(rulesNamer.enabled()).toBe(true);
  });

  test("a failed call or an empty answer keeps the name, and a failure is logged", async () => {
    const { namer: failing } = namer(() => [{ kind: "turn_failed", reason: "Not logged in" }]);
    expect(await failing.name(first)).toBeNull();
    expect(logs).toEqual([{ level: "warn", message: "A chat name failed: Not logged in" }]);
    const { namer: blank } = namer((request) => FakeEngine.answer(request, ' "" '));
    expect(await blank.name(first)).toBeNull();
  });
});

describe("the chat name rules in the settings folder (#662, #685)", () => {
  const oldFile = (): string => join(vault, ".eva", "chat-names.md");
  const recordTheMove = (): void =>
    writeFileSync(
      join(vault, ".eva", "migrations.json"),
      JSON.stringify({ applied: [{ id: "2026-10-30-settings-folder", at: "", version: "1.40.0" }] }),
    );

  test("the rules live in .eva/settings/", () => {
    expect(chatNameRulesPath(vault)).toBe(join(vault, ".eva", "settings", "chat-names.md"));
  });

  test("before the hub moves the files, the namer reads the old file, and after it, only the new one", () => {
    mkdirSync(join(vault, ".eva", "settings"), { recursive: true });
    writeFileSync(oldFile(), "Old rules.\n");
    writeFileSync(chatNameRulesPath(vault), "New rules.\n");
    expect(namer().namer.rules()).toBe("Old rules.");
    recordTheMove();
    expect(namer().namer.rules()).toBe("New rules.");
  });

  test("before the move, a save writes both places, so the move keeps the new rules", () => {
    mkdirSync(join(vault, ".eva"), { recursive: true });
    writeFileSync(oldFile(), "Old rules.\n");
    namer().namer.saveRules("Lead with an emoji.");
    expect(readFileSync(oldFile(), "utf-8")).toBe("Lead with an emoji.\n");
    expect(readFileSync(chatNameRulesPath(vault), "utf-8")).toBe("Lead with an emoji.\n");
  });

  test("after the move, a save writes only the new file", () => {
    mkdirSync(join(vault, ".eva"), { recursive: true });
    recordTheMove();
    namer().namer.saveRules("Lead with an emoji.");
    expect(readFileSync(chatNameRulesPath(vault), "utf-8")).toBe("Lead with an emoji.\n");
    expect(existsSync(oldFile())).toBe(false);
  });

  test("an empty save in a vault without rules writes no file", () => {
    namer().namer.saveRules("");
    expect(existsSync(chatNameRulesPath(vault))).toBe(false);
  });
});

describe("a name that the person asks for (#996)", () => {
  test("it reads the same turns, and names even when the names are off", async () => {
    settings = { ...defaultChatNameSettings, enabled: false };
    const { namer: asked, engine } = namer((request) => FakeEngine.answer(request, "**🏨 Rome hotel**"));
    const chat = branch([turnOf("Plan a trip to Rome", "Sure."), turnOf("Now book the hotel", "Booked.")]);
    expect(await asked.nameFromChat(chat)).toEqual({ ok: true, text: "🏨 Rome hotel" });
    expect(engine.requests[0]?.prompt).toContain("Person: Now book the hotel\n\nAgent: Booked.");
  });

  test("an empty chat, a failed call or an empty answer gives a reason", async () => {
    const chat = branch([turnOf("Plan a trip to Rome", "Sure.")]);
    const { namer: empty, engine } = namer();
    expect(await empty.nameFromChat({ ...chat, turns: [] })).toMatchObject({ ok: false });
    expect(engine.requests).toHaveLength(0);
    const { namer: failing } = namer(() => [{ kind: "turn_failed", reason: "Not logged in" }]);
    expect(await failing.nameFromChat(chat)).toMatchObject({ ok: false, reason: "Not logged in" });
    const { namer: blank } = namer((request) => FakeEngine.answer(request, ' "" '));
    expect(await blank.nameFromChat(chat)).toMatchObject({ ok: false });
  });
});
