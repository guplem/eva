import { beforeEach, describe, expect, test } from "bun:test";
import { Chats } from "../../../../src/core/sessions/chats.ts";
import type { PendingApproval } from "../../../../src/core/sessions/session-approvals.ts";
import type { SessionManager } from "../../../../src/core/sessions/session-manager.ts";
import type { SessionRecord } from "../../../../src/core/sessions/session-store.ts";
import { defaultConfig } from "../../../../src/core/settings/home.ts";
import { emptyUndo } from "../../../../src/core/vault/vault-snapshots.ts";
import { isEvaError } from "../../../../src/shared/errors.ts";

let records: Partial<SessionRecord>[];
let busy: string[];
let pending: PendingApproval[];
let calls: string[];

const chat = (id: string, change: Partial<SessionRecord> = {}): Partial<SessionRecord> => ({
  id,
  mode: "assistant",
  clone: null,
  projectId: null,
  engine: "claude-code",
  modelAlias: "opus",
  effort: "high",
  startFolder: "/vault",
  title: "Rome",
  autoNames: [],
  turns: [],
  ...change,
});

beforeEach(() => {
  records = [chat("a1"), chat("coach", { mode: "project" }), chat("work", { mode: "project", clone: "clone-1" })];
  busy = [];
  pending = [];
  calls = [];
});

/** The chats over a session manager that only records its calls. */
function make(options: { vaultPath?: string | null; summary?: string; name?: string | null } = {}): Chats {
  const get = (id: string): SessionRecord => records.find((record) => record.id === id) as SessionRecord;
  const answer = (call: string): SessionRecord => {
    calls.push(call);
    return get("a1");
  };
  const sessions = {
    get,
    list: () => records,
    isBusy: (id: string) => busy.includes(id),
    chatOf: get,
    branchTurns: () => [{ userText: "Read @file:Notes/plan.md", answerText: "ok", failure: null }],
    createSession: (input: Partial<SessionRecord>) => answer(`create ${JSON.stringify(input)}`),
    retry: (id: string, turn: number) => answer(`retry ${id} ${String(turn)}`),
    continueFrom: (id: string, from: string, draft: string | null) =>
      answer(`continue ${id} from ${from}: ${String(draft)}`),
    renameAutomatically: (id: string, name: string) => answer(`name ${id} ${name}`),
    nameForkAutomatically: (id: string, name: string) => answer(`name fork ${id} ${name}`),
    pendingApprovals: () => pending,
    answerApproval: (id: string, choice: string) => {
      calls.push(`${choice} ${id}`);
      pending = pending.filter((approval) => approval.requestId !== id);
    },
  };
  const { name } = options;
  let config = defaultConfig;
  const failure = { ok: false, failure: "failed", reason: "The engine stopped." } as const;
  return new Chats({
    sessions: sessions as unknown as SessionManager,
    projectWork: {
      gitState: (folder) => {
        calls.push(`git ${folder}`);
        return Promise.resolve(null);
      },
      createSession: (input) => Promise.resolve(answer(`create in ${input.projectId}`)),
      fork: (id, at, files) => Promise.resolve({ session: answer(`fork ${id} ${at} ${String(files)}`), notice: null }),
      retry: (id, turn, files) =>
        Promise.resolve({ session: answer(`project retry ${id} ${String(turn)} ${String(files)}`), notice: null }),
    },
    vaultPath: options.vaultPath === undefined ? "/vault" : options.vaultPath,
    defaultEngine: "pi",
    live: {
      get config() {
        return config;
      },
    },
    namer:
      name === undefined
        ? null
        : { nameFromChat: () => Promise.resolve(name === null ? failure : { ok: true, text: name }) },
    summarizer: {
      summarize: (input) => {
        calls.push(`summarize ${input.turns[0]?.userText ?? ""}`);
        return Promise.resolve(options.summary === undefined ? failure : { ok: true, text: options.summary });
      },
    },
    vault: {
      undoPreview: (answers) => {
        calls.push(`preview ${String(answers.length)}`);
        return Promise.resolve(emptyUndo);
      },
      undo: (answers) => {
        calls.push(`undo ${String(answers.length)}`);
        return Promise.resolve(emptyUndo);
      },
    },
    updateSettings: (patch) => {
      calls.push(`save ${JSON.stringify(patch)}`);
      config = { ...config, outwardActions: { ...config.outwardActions, ...(patch["outwardActions"] as object) } };
    },
  });
}

async function codeOf(work: () => unknown): Promise<string> {
  try {
    await work();
  } catch (error) {
    if (isEvaError(error)) return error.code;
    throw error;
  }
  return "no error";
}

const step = { requestId: "", sessionId: "a1", toolName: "Bash", summary: "x" };

describe("Chats", () => {
  test("each mode has its own model and effort", () => {
    const { engines } = defaultConfig;
    expect(make().defaults("project")).toEqual({
      model: engines.projectDefaultModel,
      effort: engines.projectDefaultEffort,
    });
    expect(make().defaults("assistant")).toEqual({ model: engines.defaultModel, effort: engines.defaultEffort });
  });

  test("an Assistant chat starts in the vault on the default engine, and needs a vault", async () => {
    make().createAssistant({ source: "web" });
    expect(calls).toEqual(['create {"mode":"assistant","engine":"pi","startFolder":"/vault","source":"web"}']);
    expect(await codeOf(() => make({ vaultPath: null }).createAssistant({ source: "web" }))).toBe("vault_not_found");
  });

  test("a retry with nothing to undo leaves the vault alone", async () => {
    await make().undoPreview("a1", 0);
    await make().retryTurn("a1", 0, true);
    expect(calls).toEqual(["preview 0", "retry a1 0"]);
  });

  test("only the undo of a specialist goes through the vault", async () => {
    await make().retry("coach", 1, "undo");
    await make().retry("work", 1, "undo");
    await make().retry("coach", 1);
    await make().fork("work", "m1", "clean-clone");
    expect(calls).toEqual([
      "retry coach 1",
      "project retry work 1 undo",
      "project retry coach 1 undefined",
      "fork work m1 clean-clone",
    ]);
  });

  test("a summary opens the new chat where the old one worked", async () => {
    expect((await make({ summary: "So far" }).continueFromSummary("a1", "web")).summaryFailure).toBeNull();
    expect(calls[0]).toBe("summarize Read @file:Notes/plan.md");
    expect(calls.at(-1)).toBe("continue a1 from a1: So far");
    records[2] = chat("work", { mode: "project", clone: "clone-1", projectId: "p1", startFolder: "/clone" });
    calls = [];
    const failed = await make().continueFromSummary("work", "web");
    expect(failed.summaryFailure).toBe("The engine stopped.");
    // A chat in a clone learns the file's name only, not its vault folder.
    expect(calls).toEqual([
      "git /clone",
      "summarize Read @file:plan.md",
      "create in p1",
      "continue a1 from work: null",
    ]);
    expect(await codeOf(() => make().continueFromSummary("coach", "web"))).toBe("project_not_found");
  });

  test("a name goes to the chat or to the fork, and a failed call names nothing", async () => {
    await make({ name: "Rome hotel" }).renameAutomatically("a1", "chat");
    await make({ name: "Rome trip" }).renameAutomatically("a1", "fork");
    expect(calls).toEqual(["name a1 Rome hotel", "name fork a1 Rome trip"]);
    expect(await codeOf(() => make({ name: null }).renameAutomatically("a1", "chat"))).toBe("engine_failed");
    expect(await codeOf(() => make().renameAutomatically("a1", "chat"))).toBe("vault_not_found");
  });

  test("only a message to a Project chat must name files that exist", async () => {
    make().checkMessage("a1", "Read @file:Notes/gone.md");
    expect(await codeOf(() => make({ vaultPath: null }).checkMessage("work", "hello"))).toBe("vault_not_found");
  });

  test("an answer for good saves first, then allows each request that the save covers", async () => {
    pending = [
      { ...step, requestId: "r1", categories: ["pushCode"] },
      { ...step, requestId: "r2", categories: ["pushCode"] },
      { ...step, requestId: "r3", categories: ["pushCode", "github"] },
      { ...step, requestId: "r4" },
    ] as PendingApproval[];
    const chats = make();
    chats.allowApprovalAlways("gone");
    expect(calls).toEqual([]);
    expect(
      await codeOf(() => {
        chats.allowApprovalAlways("r4");
      }),
    ).toBe("approval_invalid");
    chats.allowApprovalAlways("r1");
    expect(calls).toEqual(['save {"outwardActions":{"pushCode":"allow"}}', "allow r1", "allow r2"]);
  });

  test("a turn in the vault counts, but not one in a clone or the one that ends now", () => {
    busy = ["work"];
    expect(make().vaultTurnRunning()).toBe(false);
    busy = ["coach"];
    expect(make().vaultTurnRunning()).toBe(true);
    expect(make().vaultTurnRunning("coach")).toBe(false);
  });
});
