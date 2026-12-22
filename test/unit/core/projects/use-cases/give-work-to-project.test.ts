import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { isEvaError, type EvaErrorCode } from "../../../../../src/shared/errors.ts";
import { listClones } from "../../../../../src/core/projects/clones.ts";
import { GiveWorkToProject } from "../../../../../src/core/projects/use-cases/give-work-to-project.ts";
import type { SessionRecord } from "../../../../../src/core/sessions/session-store.ts";
import type { SessionEvent } from "../../../../../src/shared/events.ts";
import { FakeEngine } from "../../../../support/fake-engine.ts";
import { createGitSandbox, gitHookTimeoutMs, type GitSandbox } from "../../../../support/git-sandbox.ts";
import { folderId, projectParts, softwareId, type ProjectParts } from "../../../../support/project-parts.ts";
import { failureOf, plainPreparer } from "../../../../support/session-parts.ts";

let sandbox: GitSandbox;
let parts: ProjectParts;
let useCase: GiveWorkToProject;
let asking: SessionRecord;
let answer: string;
let events: SessionEvent[];

beforeEach(() => {
  sandbox = createGitSandbox();
  answer = "The work is done.";
  const engine = new FakeEngine((request) => FakeEngine.answer(request, answer));
  parts = projectParts([sandbox.remote], {
    sessions: {
      engines: [engine],
      preparers: { assistant: plainPreparer, project: plainPreparer, specialist: plainPreparer },
    },
  });
  useCase = new GiveWorkToProject(parts.options, parts.pool, parts.use);
  asking = parts.sessions.createSession({
    mode: "assistant",
    engine: "claude-code",
    startFolder: "/vault",
    source: "web",
  });
  events = [];
  parts.sessions.subscribe((event) => void events.push(event));
}, gitHookTimeoutMs);

afterEach(async () => {
  await Promise.allSettled(parts.background);
  parts.dispose();
  sandbox.dispose();
}, gitHookTimeoutMs);

const give = (projectId = softwareId, reportToSessionId: string | null = asking.id): Promise<SessionRecord> =>
  useCase.run({ projectId, request: "Fix the login.", reportToSessionId });

const lastTextTo = (id: string): string | undefined => parts.sessions.get(id).turns.at(-1)?.userText;

async function codeOf(work: Promise<unknown>): Promise<EvaErrorCode | "no error"> {
  try {
    await work;
    return "no error";
  } catch (error) {
    if (isEvaError(error)) return error.code;
    throw error;
  }
}

describe("Eva gives work to a project", () => {
  test("a chat in a clone does the work, and the asking chat gets the result", async () => {
    const chat = await give();
    expect(chat).toMatchObject({ mode: "project", projectId: softwareId, reportsTo: asking.id });
    // The asking chat shows the Project chat before its first message.
    const kinds = events.map((event) => `${event.sessionId === chat.id ? "work" : "ask"} ${event.kind}`);
    expect(kinds[0]).toBe("ask project_work_started");
    await Promise.all(parts.background);
    expect(parts.sessions.get(chat.id).turns.map((turn) => turn.userText)).toEqual(["Fix the login."]);
    const report = lastTextTo(asking.id);
    expect(report).toStartWith(`[Project work finished: ${softwareId}, clone ${String(chat.clone)}; `);
    expect(report).toEndWith("The work is done.");
  });

  test("the clone stays reserved while the work runs, and is free after it", async () => {
    const chat = await give();
    const clone = listClones(parts.projectPath).find((candidate) => candidate.name === chat.clone);
    if (clone === undefined) throw new Error("The work must have a clone.");
    expect(parts.use.isReserved(clone)).toBe(true);
    await Promise.all(parts.background);
    expect(parts.use.isReserved(clone)).toBe(false);
  });

  test("a chat that Eva cannot save gives its clone back, so the next work gets it", async () => {
    // A folder in the place of the file refuses each save on every system.
    const file = join(parts.projectPath, "..", "..", "..", "sessions.json");
    rmSync(file);
    mkdirSync(file);
    expect(await failureOf(give())).not.toBe("It did not reject.");
    rmSync(file, { recursive: true });
    expect(parts.sessions.list().map((session) => session.id)).toEqual([asking.id]);
    expect((await give()).clone).toBe("clone-0");
    expect(listClones(parts.projectPath).map((clone) => clone.name)).toEqual(["clone-0"]);
  });

  test("a general project works in its own folder, with no clone", async () => {
    const chat = await give(folderId);
    expect(chat.clone).toBeNull();
    await Promise.all(parts.background);
    expect(lastTextTo(asking.id)).toStartWith(`[Project work finished: ${folderId}, project folder, `);
  });

  test("work that nobody asked for in a chat sends no report", async () => {
    await give(softwareId, null);
    await Promise.all(parts.background);
    expect(events.some((event) => event.kind === "project_work_started")).toBe(false);
    expect(parts.sessions.get(asking.id).turns).toEqual([]);
    expect(parts.logged).toEqual([]);
  });

  test("a long answer keeps its end, and says that it is longer", async () => {
    answer = `${"x".repeat(4_000)} the end`;
    await give(folderId);
    await Promise.all(parts.background);
    expect(lastTextTo(asking.id)).toContain("(The answer is longer. The full answer is in the project chat.)");
    expect(lastTextTo(asking.id)).toEndWith(" the end");
  });

  test("a deleted asking chat gets no report, and the Project chat keeps the result", async () => {
    const chat = await give(folderId);
    parts.sessions.delete(asking.id);
    await Promise.all(parts.background);
    expect(parts.sessions.get(chat.id).turns.at(-1)?.answerText).toBe("The work is done.");
    expect(parts.logged).toContain("info The project work ended, but its asking chat is gone.");
  });

  test("an unknown project is refused before any chat starts", async () => {
    expect(await codeOf(give("missing"))).toBe("project_not_found");
    expect(parts.sessions.list().map((session) => session.id)).toEqual([asking.id]);
  });
});
