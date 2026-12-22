/**
 * Contract tests for the pi adapter on records captured from pi 0.73.1 against a fake model
 * server (test/fixtures/pi/). A live run with a real login is issue #59.
 */
import {
  defaultOutwardActionLevels,
  outwardActionCategories,
  type OutwardActionLevels,
} from "../../../../src/shared/outward-actions.ts";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PiEngine } from "../../../../src/engines/pi/pi-adapter.ts";
import {
  backgroundResultsPreamble,
  backgroundStartedNote,
  Slots,
  subagentPreamble,
} from "../../../../src/engines/pi/pi-subagents.ts";
import type { PiProcess } from "../../../../src/engines/pi/pi-process.ts";
import evaSubagents, {
  subagentTitle as subagentToolTitle,
  type SubagentContext,
  type SubagentPi,
} from "../../../../src/engines/pi/pi-subagent-tool.ts";
import { subagentExtensionSource, subagentTitle } from "../../../../src/engines/pi/pi-subagent-extension.ts";
import type { PiProcessStarter } from "../../../../src/engines/pi/pi-process.ts";
import { type ApprovalAnswer, type ApprovalRequest } from "../../../../src/shared/engine-port.ts";
import type { EngineEventPayload } from "../../../../src/shared/events.ts";
import { deafPi, FakePi, loadPiFixture, type PiRecord } from "../../../support/fake-pi.ts";
import { request, engine, drain, withCommand, folder, usePiFolder } from "./pi-adapter-support.ts";

usePiFolder();

describe("the subagents of a pi Assistant chat (#824)", () => {
  /** pi's records of one turn in which the model's Task tool opens Eva's subagent dialog. */
  function taskTurn(description: string): PiRecord[] {
    return loadPiFixture("approval-allowed").map((record) =>
      record["type"] === "extension_ui_request"
        ? {
            ...record,
            method: "editor",
            title: subagentTitle,
            prefill: JSON.stringify({ toolCallId: "call-7", input: { description, prompt: "Find the notes." } }),
          }
        : record,
    );
  }

  function reply(fake: FakePi): unknown {
    const answer = fake.runs[0]?.sent.find((record) => record["type"] === "extension_ui_response");
    return JSON.parse(String(answer?.["value"]));
  }

  test("Eva loads the subagent tool in Assistant chats only, and never in a subagent", async () => {
    const fake = new FakePi([{ records: taskTurn("Find notes") }, { records: loadPiFixture("plain") }]);
    await drain(engine(fake).runTurn(request()));
    const tool = join(folder, "pi", "eva-subagent-extension.ts");
    expect(fake.runs[0]?.command).toContain(tool);
    expect(readFileSync(tool, "utf8")).toBe(subagentExtensionSource);
    // The subagent is a fresh turn with Eva's own approvals, but no subagents and no question form.
    expect(fake.runs[1]?.command).toContain(join(folder, "pi", "eva-approval-extension.ts"));
    expect(fake.runs[1]?.command).not.toContain(tool);
    // Nobody continues a subagent, so its text stays off the disk.
    expect(fake.runs[1]?.command).toContain("--no-session");
    expect(fake.runs[1]?.command).not.toContain("--session");
    expect(fake.runs[1]?.command).not.toContain(join(folder, "pi", "eva-question-extension.ts"));

    const project = new FakePi([{ records: loadPiFixture("plain") }]);
    await drain(engine(project).runTurn(request({ mode: "project", appendSystemPrompt: null, pluginFolders: [] })));
    expect(project.runs[0]?.command).not.toContain(tool);
  });

  test("a subagent shows as a task, gets the prompt, and gives its last answer back", async () => {
    const fake = new FakePi([{ records: taskTurn("Find notes") }, { records: loadPiFixture("plain") }]);
    const events = await drain(engine(fake).runTurn(request()));
    expect(events.filter((event) => event.kind === "task_changed")).toEqual([
      { kind: "task_changed", taskId: "call-7", description: "Find notes", state: "running" },
      { kind: "task_changed", taskId: "call-7", description: "Find notes", state: "done" },
    ]);
    expect(reply(fake)).toEqual({ result: "Hello from the fake model. You said: plain hello" });
    const prompt = String(fake.runs[1]?.sent[0]?.["message"]);
    expect(prompt).toStartWith(subagentPreamble);
    expect(prompt).toEndWith("Find the notes.");
    // The subagent's own text stays out of the chat: only the task shows.
    expect(events.filter((event) => event.kind === "text").map((event) => event.text)).not.toContain(
      "Hello from the fake model. You said: plain hello",
    );
    // The subagent's tokens count in the turn's totals.
    const finished = events.at(-1);
    expect(finished).toMatchObject({ kind: "turn_finished" });
    if (finished?.kind !== "turn_finished") throw new Error("The turn did not finish.");
    expect(finished.usage.inputTokens).toBeGreaterThan(1000);
  });

  test("a subagent's action on Allow runs with no request to the person (#914)", async () => {
    const asked: ApprovalRequest[] = [];
    const ask = (approval: ApprovalRequest): Promise<ApprovalAnswer> => {
      asked.push(approval);
      return Promise.resolve("deny");
    };
    const levels = { ...defaultOutwardActionLevels, pushCode: "allow" } as const;
    const push = withCommand(loadPiFixture("approval-denied"), "rm -rf ./scratch-dir", "git push origin main");
    const fake = new FakePi([{ records: taskTurn("Push it") }, { records: push }]);
    await drain(engine(fake).runTurn(request({ requestApproval: ask, outwardActionLevels: () => levels })));
    expect(asked).toEqual([]);
    expect(fake.runs[1]?.sent[1]).toMatchObject({ type: "extension_ui_response", confirmed: true });
  });

  test("a change to the config.json of the instance asks, even when every level is Allow (#1144)", async () => {
    const asked: ApprovalRequest[] = [];
    const ask = (approval: ApprovalRequest): Promise<ApprovalAnswer> => {
      asked.push(approval);
      return Promise.resolve("deny");
    };
    const levels = Object.fromEntries(
      outwardActionCategories.map((category) => [category, "allow"]),
    ) as OutwardActionLevels;
    const write = withCommand(
      loadPiFixture("approval-denied"),
      "rm -rf ./scratch-dir",
      "echo {} > $EVA_HOME/config.json",
    );
    const fake = new FakePi([{ records: write }]);
    const home = { PATH: "/bin", EVA_HOME: "/srv/eva-homes/eva-demo" };
    await drain(
      engine(fake).runTurn(request({ requestApproval: ask, outwardActionLevels: () => levels, environment: home })),
    );
    expect(asked).toHaveLength(1);
  });

  test("a failed subagent tells the model why, and its task shows as failed", async () => {
    const ready = { records: [{ status: "ready", provider: "fake", authType: "api_key" }], oneShot: true };
    const fake = new FakePi([{ records: taskTurn("Broken") }, { records: loadPiFixture("error-401") }, ready]);
    const events = await drain(engine(fake).runTurn(request()));
    expect(events.filter((event) => event.kind === "task_changed").at(-1)).toMatchObject({ state: "failed" });
    expect(String((reply(fake) as { failed?: unknown }).failed)).toContain("401");
  });

  test("a subagent dialog outside an Assistant chat runs nothing", async () => {
    const fake = new FakePi([{ records: taskTurn("Find notes") }]);
    await drain(engine(fake).runTurn(request({ mode: "project", appendSystemPrompt: null, pluginFolders: [] })));
    expect(fake.runs).toHaveLength(1);
    expect(reply(fake)).toEqual({ failed: "This chat cannot run subagents." });
  });
});

describe("the subagent tool inside pi (#824)", () => {
  type Tool = Parameters<SubagentPi["registerTool"]>[0];

  function registered(): Tool {
    const tools: Tool[] = [];
    evaSubagents({
      registerTool: (definition) => {
        tools.push(definition);
      },
    });
    const [tool] = tools;
    if (tool === undefined) throw new Error("No tool registered.");
    return tool;
  }

  function context(reply: string | undefined, prefills: string[] = []): SubagentContext {
    return {
      hasUI: true,
      ui: {
        editor: (title, prefill) => {
          expect(title).toBe(subagentTitle);
          prefills.push(prefill ?? "");
          return Promise.resolve(reply);
        },
      },
    };
  }

  test("Eva's copy of the title matches the tool, and the tool has Claude Code's name", () => {
    expect(subagentToolTitle).toBe(subagentTitle);
    expect(subagentExtensionSource).toContain(`"${subagentTitle}"`);
    expect(registered().name).toBe("Task");
  });

  test("the result becomes the tool result, and a failure fails the call", async () => {
    const tool = registered();
    const prefills: string[] = [];
    const input = { description: "Find notes", prompt: "Find them." };
    const result = await tool.execute(
      "call-1",
      input,
      undefined,
      undefined,
      context('{"result":"Found 3."}', prefills),
    );
    expect(result.content).toEqual([{ type: "text", text: "Found 3." }]);
    expect(JSON.parse(prefills[0] ?? "")).toEqual({ toolCallId: "call-1", input });
    const failure = async (reply: string | undefined): Promise<string> => {
      const error = await tool
        .execute("c", input, undefined, undefined, context(reply))
        .catch((thrown: unknown) => thrown);
      return error instanceof Error ? error.message : "no failure";
    };
    expect(await failure('{"failed":"The turn was stopped."}')).toBe("The turn was stopped.");
    expect(await failure(undefined)).toBe("The subagent stopped with no answer.");
  });
});

describe("the bound on subagents that run at once (#824)", () => {
  test("work past the bound waits, in order, and a failure frees its place", async () => {
    const slots = new Slots(2);
    let running = 0;
    let most = 0;
    const order: number[] = [];
    const work =
      (index: number, fails = false) =>
      async (): Promise<number> => {
        running += 1;
        most = Math.max(most, running);
        await Bun.sleep(5);
        running -= 1;
        order.push(index);
        if (fails) throw new Error("failed");
        return index;
      };
    const results = await Promise.allSettled([
      slots.run(work(1)),
      slots.run(work(2, true)),
      slots.run(work(3)),
      slots.run(work(4)),
    ]);
    expect(most).toBe(2);
    expect(order).toEqual([1, 2, 3, 4]);
    expect(results.map((result) => result.status)).toEqual(["fulfilled", "rejected", "fulfilled", "fulfilled"]);
  });
});

describe("a stop while a subagent works (#824)", () => {
  test("ends the subagent and the turn, once", async () => {
    const outer = new FakePi([
      {
        records: loadPiFixture("approval-allowed").map((record) =>
          record["type"] === "extension_ui_request"
            ? {
                ...record,
                method: "editor",
                title: subagentTitle,
                prefill: JSON.stringify({ toolCallId: "call-9", input: { description: "Slow", prompt: "Wait." } }),
              }
            : record,
        ),
      },
    ]);
    const stuck = deafPi();
    let runs = 0;
    const start: PiProcessStarter = (command, options) => {
      runs += 1;
      if (runs === 1) return outer.start(command, options);
      // The stop comes once the subagent's own pi runs.
      setTimeout(() => {
        controller.abort();
      }, 5);
      return stuck.start(command, options);
    };
    const controller = new AbortController();
    const events: EngineEventPayload[] = [];
    for await (const event of engine(outer, { start, stopGraceMs: 10 }).runTurn(
      request({ signal: controller.signal }),
    )) {
      events.push(event);
    }
    expect(stuck.closeTimeouts.length).toBeGreaterThan(0);
    expect(events.filter((event) => event.kind === "turn_finished" || event.kind === "turn_failed")).toHaveLength(1);
  });
});

describe("background subagents of a pi Assistant chat (#843)", () => {
  /** A pi that answers each command with the records that `reply` gives, as a real pi does over RPC. */
  function scriptedPi(reply: (record: PiRecord, push: (record: PiRecord) => void) => void): {
    readonly process: PiProcess;
    readonly sent: PiRecord[];
  } {
    const sent: PiRecord[] = [];
    const outbox: PiRecord[] = [];
    let wake: (() => void) | null = null;
    let closed = false;
    const push = (record: PiRecord): void => {
      outbox.push(record);
      wake?.();
    };
    async function* records(): AsyncIterable<PiRecord> {
      for (;;) {
        const next = outbox.shift();
        if (next !== undefined) {
          yield next;
          continue;
        }
        if (closed) return;
        await new Promise<void>((resolve) => (wake = resolve));
        wake = null;
      }
    }
    return {
      process: {
        send: (record) => {
          sent.push(record);
          reply(record, push);
        },
        records: records(),
        close: () => {
          closed = true;
          wake?.();
          return Promise.resolve();
        },
        stderrTail: () => "",
      },
      sent,
    };
  }

  /** The rest of one answer of the model, after its tool calls. */
  function answerEnd(text: string, push: (record: PiRecord) => void): void {
    push({ type: "message_start", message: { role: "assistant" } });
    push({
      type: "message_end",
      message: { role: "assistant", content: [{ type: "text", text }], stopReason: "stop" },
    });
    push({ type: "agent_end", messages: [{ role: "assistant", stopReason: "stop" }] });
  }

  /** The model starts one background subagent, ends its answer, and answers again with the result. */
  function chatPi(refusals = 0): ReturnType<typeof scriptedPi> {
    let refused = 0;
    return scriptedPi((record, push) => {
      if (record["type"] === "get_state") push({ type: "response", id: record["id"], success: true, data: {} });
      else if (record["type"] === "extension_ui_response") answerEnd("I started it.", push);
      else if (record["type"] === "prompt" && record["message"] === "Hello") {
        push({ type: "agent_start" });
        push({
          type: "extension_ui_request",
          id: "dialog-1",
          method: "editor",
          title: subagentTitle,
          prefill: JSON.stringify({
            toolCallId: "call-bg",
            input: { description: "Read notes", prompt: "Read them.", run_in_background: true },
          }),
        });
      } else if (record["type"] === "prompt" && refused < refusals) {
        // pi is still busy, such as with a compaction, and refuses the new round.
        refused += 1;
        push({ type: "response", id: record["id"], success: false, error: "Agent is already processing." });
      } else if (record["type"] === "prompt") {
        push({ type: "agent_start" });
        answerEnd(`Got it: ${String(record["message"]).includes("plain hello") ? "yes" : "no"}`, push);
      }
    });
  }

  async function run(
    chat: ReturnType<typeof scriptedPi>,
    subagent: PiProcessStarter,
    signal?: AbortSignal,
    options: Partial<ConstructorParameters<typeof PiEngine>[0]> = {},
  ): Promise<EngineEventPayload[]> {
    let runs = 0;
    const start: PiProcessStarter = (command, options) => {
      runs += 1;
      return runs === 1 ? chat.process : subagent(command, options);
    };
    return drain(
      engine(new FakePi([]), { start, ...options }).runTurn(request(signal === undefined ? {} : { signal })),
    );
  }

  test("the model goes on, and gets the result in a new round of the same turn", async () => {
    const chat = chatPi();
    const events = await run(chat, new FakePi([{ records: loadPiFixture("plain") }]).start);
    const reply = chat.sent.find((record) => record["type"] === "extension_ui_response");
    expect(JSON.parse(String(reply?.["value"]))).toEqual({ result: backgroundStartedNote });
    const followUp = chat.sent.filter((record) => record["type"] === "prompt").at(1);
    expect(String(followUp?.["message"])).toStartWith(backgroundResultsPreamble);
    expect(String(followUp?.["message"])).toContain('"Read notes" (done)');
    expect(events.filter((event) => event.kind === "task_changed").map((event) => event.state)).toEqual([
      "running",
      "done",
    ]);
    const texts = events.filter((event) => event.kind === "text").map((event) => event.text);
    expect(texts).toEqual(["I started it.", "Got it: yes"]);
    expect(events.at(-1)).toMatchObject({ kind: "turn_finished" });
    expect(events.filter((event) => event.kind === "turn_finished" || event.kind === "turn_failed")).toHaveLength(1);
  });

  test("a round that pi refuses goes again, and too many refusals fail the turn", async () => {
    const twice = chatPi(2);
    const events = await run(twice, new FakePi([{ records: loadPiFixture("plain") }]).start, undefined, {
      backgroundRetryMs: 1,
    });
    expect(events.filter((event) => event.kind === "text").map((event) => event.text)).toContain("Got it: yes");
    expect(events.at(-1)).toMatchObject({ kind: "turn_finished" });

    const always = chatPi(10);
    const failed = await run(always, new FakePi([{ records: loadPiFixture("plain") }]).start, undefined, {
      backgroundRetryMs: 1,
    });
    expect(failed.at(-1)).toEqual({ kind: "turn_failed", reason: "Agent is already processing." });
    // The first try and 3 more.
    expect(always.sent.filter((record) => record["id"] === "eva-background")).toHaveLength(4);
  });

  test("a stop while pi waits for a background subagent ends the turn once", async () => {
    const chat = chatPi();
    // The subagent's pi ends at an abort, as a real pi does. The chat's idle pi ignores it.
    const sub = scriptedPi((record) => {
      if (record["type"] === "abort") void sub.process.close(0);
    });
    const controller = new AbortController();
    const subagent: PiProcessStarter = () => {
      setTimeout(() => {
        controller.abort();
      }, 5);
      return sub.process;
    };
    const started = Date.now();
    const events = await run(chat, subagent, controller.signal);
    // At once, not after the hard stop of 15 s.
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(events.at(-1)).toEqual({ kind: "turn_failed", reason: "The turn was stopped." });
    expect(events.filter((event) => event.kind === "turn_finished" || event.kind === "turn_failed")).toHaveLength(1);
    // No new round starts after the stop.
    expect(chat.sent.filter((record) => record["type"] === "prompt")).toHaveLength(1);
  });
});
