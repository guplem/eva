import { describe, expect, test } from "bun:test";
import { EvaError } from "../../../../src/shared/errors.ts";
import type { ProcessResult, ProcessRunOptions, ProcessRunner } from "../../../../src/shared/process-runner.ts";
import {
  noTaskApp,
  TaskApp,
  taskAppAnswer,
  type TaskAppOptions,
} from "../../../../src/core/widgets/widget-task-app.ts";

interface Call {
  readonly command: readonly string[];
  readonly options: ProcessRunOptions;
}

/** A runner that answers each call with the next result, or throws it. */
function fakeRunner(results: (ProcessResult | Error)[]): { runner: ProcessRunner; calls: Call[] } {
  const calls: Call[] = [];
  const runner: ProcessRunner = {
    run: (command, options) => {
      calls.push({ command, options });
      const next = results.shift() ?? { exitCode: 0, stdout: "{}", stderr: "" };
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    },
  };
  return { runner, calls };
}

function taskApp(
  results: (ProcessResult | Error)[],
  options: Partial<TaskAppOptions> = {},
): { app: TaskApp; calls: Call[]; logs: string[]; clock: { now: number } } {
  const { runner, calls } = fakeRunner(results);
  const logs: string[] = [];
  const clock = { now: Date.parse("2026-11-29T09:00:00Z") };
  const app = new TaskApp({
    command: () => ["task-app-feed", "--today"],
    runner,
    environment: () => ({ PATH: "/usr/bin", EVA_HOME: "/eva-home" }),
    folder: "/eva-home",
    now: () => new Date(clock.now),
    log: (reason) => logs.push(reason),
    ...options,
  });
  return { app, calls, logs, clock };
}

const ok = (stdout: string): ProcessResult => ({ exitCode: 0, stdout, stderr: "" });

describe("TaskApp", () => {
  test("runs the owner's command with no shell, EVA_HOME, a timeout and an output limit, and gives its JSON", async () => {
    const { app, calls } = taskApp([ok('{"tasks":[{"title":"Water the plants"}]}\n')]);
    expect(await app.read()).toEqual({ kind: "data", value: { tasks: [{ title: "Water the plants" }] } });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.command).toEqual(["task-app-feed", "--today"]);
    expect(calls[0]?.options.cwd).toBe("/eva-home");
    expect(calls[0]?.options.environment["EVA_HOME"]).toBe("/eva-home");
    expect(calls[0]?.options.timeoutMs).toBeGreaterThan(0);
    expect(calls[0]?.options.maxOutputBytes).toBeGreaterThan(0);
  });

  test("gives none and runs nothing when the instance has no command", async () => {
    const { app, calls } = taskApp([], { command: () => null });
    expect(await app.read()).toEqual({ kind: "none" });
    expect(calls).toHaveLength(0);
    expect(await noTaskApp.read()).toEqual({ kind: "none" });
  });

  test("keeps an answer for a minute, and shares one run among the widgets that ask at once", async () => {
    const { app, calls, clock } = taskApp([ok("[1]"), ok("[2]")]);
    const [first, second] = await Promise.all([app.read(), app.read()]);
    expect(first).toEqual({ kind: "data", value: [1] });
    expect(second).toEqual(first);
    clock.now += 59_000;
    expect(await app.read()).toEqual({ kind: "data", value: [1] });
    expect(calls).toHaveLength(1);
    clock.now += 2_000;
    expect(await app.read()).toEqual({ kind: "data", value: [2] });
    expect(calls).toHaveLength(2);
  });

  test("runs the new command at once after the owner changes it", async () => {
    let command = ["first-feed"];
    const { app, calls } = taskApp([ok("[1]"), ok("[2]")], { command: () => command });
    await app.read();
    command = ["second-feed"];
    expect(await app.read()).toEqual({ kind: "data", value: [2] });
    expect(calls.map((call) => call.command)).toEqual([["first-feed"], ["second-feed"]]);
  });

  test("fails on an exit code, and logs the reason without the output", async () => {
    const { app, logs } = taskApp([{ exitCode: 2, stdout: "private task text", stderr: "private error text" }]);
    expect(await app.read()).toEqual({ kind: "failed" });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("exit code 2");
    expect(logs.join(" ")).not.toContain("private");
  });

  test("fails on text that is not one JSON document, without the text in the log", async () => {
    for (const stdout of ["private task text", "", '{"a":1}{"b":2}']) {
      const { app, logs } = taskApp([ok(stdout)]);
      expect(await app.read()).toEqual({ kind: "failed" });
      expect(logs[0]).toContain("JSON");
      if (stdout !== "") expect(logs.join(" ")).not.toContain(stdout);
    }
  });

  test("fails on a timeout, too much output or a program that does not start, with the runner's reason", async () => {
    for (const error of [
      new EvaError("process_timeout", "task-app-feed ran past 20000 ms."),
      new EvaError("process_failed", "task-app-feed printed more than 1000000 bytes."),
      new EvaError("process_failed", "Could not start task-app-feed."),
    ]) {
      const { app, logs } = taskApp([error]);
      expect(await app.read()).toEqual({ kind: "failed" });
      expect(logs).toEqual([expect.stringContaining(error.message) as string]);
    }
  });

  test("fails, with no throw, when the command cannot be read", async () => {
    const { app, calls, logs } = taskApp([], {
      command: () => {
        throw new Error("config.json cannot be read.");
      },
    });
    expect(await app.read()).toEqual({ kind: "failed" });
    expect(calls).toHaveLength(0);
    expect(logs).toEqual(["config.json cannot be read."]);
  });

  test("fails when a run never ends, even when its pipes stay open after the stop", async () => {
    const { app, logs } = taskApp([], { runner: { run: () => new Promise(() => undefined) }, deadlineMs: 50 });
    expect(await app.read()).toEqual({ kind: "failed" });
    expect(logs).toEqual([expect.stringContaining("did not end") as string]);
  });

  test("starts no second run while the last one has not ended, also for a new command", async () => {
    let calls = 0;
    let finish: (result: ProcessResult) => void = () => undefined;
    const runner: ProcessRunner = {
      run: () => {
        calls += 1;
        if (calls > 1) return Promise.resolve(ok("[1]"));
        return new Promise((resolve) => {
          finish = resolve;
        });
      },
    };
    let command = ["first-feed"];
    const { app, clock, logs } = taskApp([], { runner, deadlineMs: 20, command: () => command });
    expect(await app.read()).toEqual({ kind: "failed" });
    clock.now += 61_000;
    expect(await app.read()).toEqual({ kind: "failed" });
    command = ["second-feed"];
    expect(await app.read()).toEqual({ kind: "failed" });
    expect(calls).toBe(1);
    expect(logs.at(-1)).toContain("has not ended");
    finish(ok("[0]"));
    // The slot frees after a few promise steps.
    await new Promise((resolve) => setTimeout(resolve, 0));
    clock.now += 61_000;
    expect(await app.read()).toEqual({ kind: "data", value: [1] });
    expect(calls).toBe(2);
  });

  test("keeps a failure for a minute too, so a broken command does not run at each draw", async () => {
    const { app, calls, clock } = taskApp([{ exitCode: 1, stdout: "", stderr: "" }, ok("[3]")]);
    expect(await app.read()).toEqual({ kind: "failed" });
    expect(await app.read()).toEqual({ kind: "failed" });
    expect(calls).toHaveLength(1);
    clock.now += 61_000;
    expect(await app.read()).toEqual({ kind: "data", value: [3] });
  });
});

describe("taskAppAnswer", () => {
  const text = (body: unknown): string => (typeof body === "string" ? body : "");

  test("answers 404 without the input in the grant, and runs nothing", async () => {
    const { app, calls } = taskApp([ok("[1]")]);
    expect(await taskAppAnswer("eva/task-app.json", false, app)).toEqual({ status: 404 });
    expect(calls).toHaveLength(0);
  });

  test("answers the JSON of the command, null with no command, and 502 on a failure", async () => {
    const { app } = taskApp([ok('{"tasks":[]}'), { exitCode: 1, stdout: "", stderr: "" }]);
    const answer = await taskAppAnswer("eva/task-app.json", true, app);
    expect(answer?.status).toBe(200);
    expect(answer?.contentType).toContain("application/json");
    expect(JSON.parse(text(answer?.body))).toEqual({ tasks: [] });
    expect(text((await taskAppAnswer("eva/task-app.json", true, noTaskApp))?.body)).toBe("null");
    const failing = taskApp([{ exitCode: 1, stdout: "", stderr: "" }]).app;
    expect(await taskAppAnswer("eva/task-app.json", true, failing)).toEqual({ status: 502 });
  });

  test("leaves every other path to the other answers", async () => {
    expect(await taskAppAnswer("eva/cases.json", true, noTaskApp)).toBeNull();
    expect(await taskAppAnswer("eva/task-app.json/x", true, noTaskApp)).toBeNull();
  });
});
