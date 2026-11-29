/**
 * The contract path of the person's task app (#1144). The instance owner sets a command in the
 * home's `config.json`. Eva runs it on demand and serves the one JSON document that it prints, as
 * it is. A widget gets the path only when its approval holds an `eva-task-app` input. Without it,
 * the path answers 404, so the widget gets nothing.
 */
import { GoogleAnswerCache } from "../google/google-reads.ts";
import type { ProcessRunner } from "../../shared/process-runner.ts";
import { jsonAnswer, type WidgetAnswer } from "./widget-data.ts";

const taskAppPath = "eva/task-app.json";
/** A command that reads a remote service gets time for a slow network, but a widget does not wait for ever. */
const timeoutMs = 20_000;
/**
 * The runner stops the command at its timeout, but waits for its pipes to close. A child that left
 * the process group can hold them open, so Eva stops waiting a little later. Otherwise the cache
 * would drop the hung run after a minute, and start a second one.
 */
const deadlineMs = timeoutMs + 5_000;
/** Far above a list of tasks, and far below what would harm Eva's memory. */
const maxOutputBytes = 1_000_000;

/** What the task app gives: no command set, the JSON that the command printed, or a failed run. */
export type TaskAppRead =
  { readonly kind: "none" } | { readonly kind: "data"; readonly value: unknown } | { readonly kind: "failed" };

export interface TaskAppSource {
  read(): Promise<TaskAppRead>;
}

/** The source of an Eva with no task app, such as a test. */
export const noTaskApp: TaskAppSource = { read: () => Promise.resolve({ kind: "none" }) };

export interface TaskAppOptions {
  /** Read at each call, so a new command applies at once. Null: no task app. */
  readonly command: () => readonly string[] | null;
  readonly runner: ProcessRunner;
  /** The base environment and `EVA_HOME`, never the environment of an engine. */
  readonly environment: () => Readonly<Record<string, string>>;
  /** The folder where the command runs: the home of the instance. */
  readonly folder: string;
  readonly now: () => Date;
  /** Gets the reason of a failed run, never its output: the output can hold the person's tasks. */
  readonly log: (reason: string) => void;
  /** How long Eva waits for a run at most. A test makes it short. */
  readonly deadlineMs?: number;
}

export class TaskApp implements TaskAppSource {
  private readonly options: TaskAppOptions;
  private readonly cache: GoogleAnswerCache;
  /** The run that has not ended yet, also after Eva stopped waiting for it. */
  private running: Promise<unknown> | null;

  constructor(options: TaskAppOptions) {
    this.options = options;
    // The cache of the Google inputs: one shared run, and its answer kept for a minute.
    this.cache = new GoogleAnswerCache(options.now);
    this.running = null;
  }

  read(): Promise<TaskAppRead> {
    let command: readonly string[] | null;
    try {
      command = this.options.command();
    } catch (error) {
      this.options.log(error instanceof Error ? error.message : String(error));
      return Promise.resolve({ kind: "failed" });
    }
    if (command === null) return Promise.resolve({ kind: "none" });
    // A failure comes back as a value, not a throw, so the cache keeps it: a broken command runs once a minute.
    return this.cache.cached(JSON.stringify(command), () => this.run(command));
  }

  private async run(command: readonly string[]): Promise<TaskAppRead> {
    const problem = (reason: string): TaskAppRead => {
      this.options.log(reason);
      return { kind: "failed" };
    };
    // Never two runs at once: a run that outlived its wait still holds the slot, also for a new command.
    if (this.running !== null) return problem("The last run of the task app command has not ended.");
    let result;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const run = this.options.runner.run(command, {
        cwd: this.options.folder,
        environment: this.options.environment(),
        timeoutMs,
        maxOutputBytes,
      });
      const settled = run.then(
        () => undefined,
        () => undefined,
      );
      this.running = settled;
      void settled.then(() => {
        if (this.running === settled) this.running = null;
      });
      const late = new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          resolve(null);
        }, this.options.deadlineMs ?? deadlineMs);
      });
      result = await Promise.race([run, late]);
    } catch (error) {
      // The runner's reasons name the program, never its output.
      return problem(error instanceof Error ? error.message : String(error));
    } finally {
      clearTimeout(timer);
    }
    if (result === null) return problem("The task app command did not end after its stop.");
    if (result.exitCode !== 0) return problem(`The task app command ended with exit code ${String(result.exitCode)}.`);
    try {
      return { kind: "data", value: JSON.parse(result.stdout) as unknown };
    } catch {
      return problem("The task app command did not print one JSON document.");
    }
  }
}

/** The answer to the task app path, or null when the path is another one. */
export async function taskAppAnswer(
  path: string,
  granted: boolean,
  source: TaskAppSource,
): Promise<WidgetAnswer | null> {
  if (path !== taskAppPath) return null;
  if (!granted) return { status: 404 };
  const read = await source.read();
  if (read.kind === "none") return jsonAnswer(null);
  // As for Google: the widget shows that the tasks are not there now, and tries again later.
  if (read.kind === "failed") return { status: 502 };
  return jsonAnswer(read.value);
}
