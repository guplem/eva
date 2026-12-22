/**
 * The subagents of an Assistant chat (#824): each Task call runs as a fresh pi turn. A background
 * subagent gives its result to pi in a later round of the same turn (#843).
 */
import type { TurnRequest } from "../../shared/engine-port.ts";
import type { EngineEventPayload, TaskState, TurnUsage } from "../../shared/events.ts";
import type { PiProcess } from "./pi-process.ts";

/**
 * The line before a subagent's task. The subagent sees none of its chat, and its answer goes to
 * the chat's model, never to the person.
 */
export const subagentPreamble =
  "You are a subagent of an Eva chat. Do the task below, then end your turn with an answer that holds " +
  "the whole result: the chat's model reads it, and the person never sees it. Ask no questions.\n\n";

/** Subagents of one turn that run at once. The others wait for a free place. */
export const defaultMaxSubagents = 4;

/** What a turn gives its subagents: where their events go, the turn's totals, and their places. */
export interface SubagentRuns {
  readonly emit: (event: EngineEventPayload) => void;
  readonly count: (usage: TurnUsage, costUsd: number) => void;
  readonly slots: Slots;
  /** Aborts when the turn's pi ended: nobody waits for a subagent's answer then. */
  readonly ended: AbortController;
  /** The work of each subagent, which the turn waits for, so no subagent's pi outlives its turn. */
  readonly running: Set<Promise<void>>;
  /** The background subagents: how many still work, their results that wait, and whether pi waits for them. */
  readonly background: {
    pending: number;
    readonly results: string[];
    waiting: boolean;
    /** The results of the last round prompt, which go back to the queue when pi refuses it. */
    sent: string[];
    retries: number;
  };
  /** Gives each waiting result to pi in a new round, once the model's answer ended. */
  readonly deliver: () => void;
}

/** A bound on the work that runs at once. Work past the bound waits, in order. */
export class Slots {
  private free: number;
  private readonly waiting: (() => void)[];

  constructor(size: number) {
    this.free = size;
    this.waiting = [];
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.free > 0) this.free -= 1;
    else
      await new Promise<void>((resolve) => {
        this.waiting.push(resolve);
      });
    try {
      return await work();
    } finally {
      // The place passes straight to the next work, so it never counts as free between them.
      const next = this.waiting.shift();
      if (next === undefined) this.free += 1;
      else next();
    }
  }
}

/** The Task call of pi-subagent-tool.ts, or null for an input that Eva cannot run. */
function parseSubagentCall(prefill: unknown): {
  readonly toolCallId: string;
  readonly description: string;
  readonly prompt: string;
  /** Claude Code's run_in_background: the model goes on, and the result comes later (#843). */
  readonly background: boolean;
} | null {
  try {
    const value = JSON.parse(String(prefill)) as { toolCallId?: unknown; input?: unknown };
    const input = (typeof value.input === "object" && value.input !== null ? value.input : {}) as Record<
      string,
      unknown
    >;
    const { description, prompt } = input;
    if (typeof value.toolCallId !== "string" || typeof prompt !== "string" || prompt.trim() === "") return null;
    return {
      toolCallId: value.toolCallId,
      description: typeof description === "string" && description.trim() !== "" ? description : "Subagent",
      prompt,
      background: input["run_in_background"] === true,
    };
  } catch {
    return null;
  }
}

/** The tool's answer to a background Task call: the model goes on, and the result comes later. */
export const backgroundStartedNote =
  "The subagent works in the background. Eva gives you its result in a later message of this turn. " +
  "Go on with other work, or end your answer.";

/** The line before the results of background subagents, in the new round of the model. */
export const backgroundResultsPreamble =
  "(Eva: your background subagents ended. Their results follow. Go on with the task, and answer the person.)\n\n";

/**
 * Runs one subagent of the Task tool as a fresh pi turn with `runTurn`, and answers pi's dialog
 * with its last answer. The subagent shares the chat's request: its prompt, skills, MCP servers,
 * approvals and stop. Never throws: pi waits for an answer to every dialog.
 */
export function startSubagent(
  runTurn: (request: TurnRequest) => AsyncIterable<EngineEventPayload>,
  pi: PiProcess,
  request: TurnRequest,
  record: Readonly<Record<string, unknown>>,
  runs: SubagentRuns,
): void {
  const id = record["id"];
  if (typeof id !== "string") return;
  const answer = (reply: { result: string } | { failed: string }): void => {
    // A pi that ended, as after a hard stop, has no stdin: an answer then reaches nobody.
    if (runs.ended.signal.aborted) return;
    try {
      pi.send({ type: "extension_ui_response", id, value: JSON.stringify(reply) });
    } catch {
      // The same: a write to a pi that just died. The turn ends with pi's own end.
    }
  };
  // Only an Assistant chat loads the tool. Nobody waits for a model call's subagents.
  if (request.mode !== "assistant") {
    answer({ failed: "This chat cannot run subagents." });
    return;
  }
  const call = parseSubagentCall(record["prefill"]);
  if (call === null) {
    answer({ failed: "The Task call needs a description and a prompt." });
    return;
  }
  const task = (state: TaskState): void => {
    runs.emit({ kind: "task_changed", taskId: call.toolCallId, description: call.description, state });
  };
  task("running");
  // A background subagent returns at once, and its result comes in a new round of the same pi (#843).
  if (call.background) {
    runs.background.pending += 1;
    answer({ result: backgroundStartedNote });
  }
  const signal = AbortSignal.any([request.signal, runs.ended.signal]);
  const work = runs.slots
    .run(async () => {
      if (signal.aborted) return { failed: "The turn was stopped." };
      let last: string | null = null;
      let failure: string | null = null;
      const turn = runTurn({
        ...request,
        history: { kind: "new", engineSessionId: crypto.randomUUID() },
        prompt: subagentPreamble + call.prompt,
        signal,
      });
      for await (const event of turn) {
        if (event.kind === "text") last = event.text;
        else if (event.kind === "turn_failed") failure = event.reason;
        else if (event.kind === "turn_finished") runs.count(event.usage, event.costUsd ?? 0);
      }
      if (failure !== null) return { failed: failure };
      return last === null ? { failed: "The subagent gave no answer." } : { result: last };
    })
    .catch((error: unknown) => ({ failed: error instanceof Error ? error.message : String(error) }))
    .then((reply) => {
      const done = "result" in reply;
      task(done ? "done" : "failed");
      if (!call.background) {
        answer(reply);
        return;
      }
      runs.background.pending -= 1;
      const text = "result" in reply ? reply.result : reply.failed;
      runs.background.results.push(`Task "${call.description}" (${done ? "done" : "failed"}):\n${text}`);
      runs.deliver();
    });
  runs.running.add(work);
  void work.finally(() => runs.running.delete(work)).catch(() => undefined);
}
