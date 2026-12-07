import { describe, expect, test } from "bun:test";
import { isEvaError } from "../../../src/shared/errors.ts";
import { failureReason, systemProcessRunner } from "../../../src/shared/process-runner.ts";

const bun = process.execPath;
const environment = { PATH: process.env["PATH"] ?? "", SYSTEMROOT: process.env["SYSTEMROOT"] ?? "" };

describe("systemProcessRunner", () => {
  test("returns the exit code, stdout and stderr", async () => {
    const result = await systemProcessRunner.run(
      [bun, "-e", "process.stdout.write('out'); process.stderr.write('err'); process.exit(3)"],
      { cwd: process.cwd(), environment, timeoutMs: 10_000 },
    );
    expect(result).toEqual({ exitCode: 3, stdout: "out", stderr: "err" });
  });

  test("passes stdin to the process", async () => {
    const result = await systemProcessRunner.run(
      [bun, "-e", "process.stdin.on('data', (chunk) => process.stdout.write(String(chunk).toUpperCase()))"],
      { cwd: process.cwd(), environment, timeoutMs: 10_000, stdin: "hello" },
    );
    expect(result.stdout).toBe("HELLO");
  });

  test("gives the child only the environment it was given", async () => {
    const result = await systemProcessRunner.run(
      [bun, "-e", "process.stdout.write(String(process.env.EVA_SECRET_PROBE))"],
      { cwd: process.cwd(), environment, timeoutMs: 10_000 },
    );
    expect(result.stdout).toBe("undefined");
  });

  test("stops a process that runs past its timeout", async () => {
    const started = Date.now();
    const run = systemProcessRunner.run([bun, "-e", "setTimeout(() => {}, 60_000)"], {
      cwd: process.cwd(),
      environment,
      timeoutMs: 300,
    });
    const error: unknown = await run.catch((caught: unknown) => caught);
    expect(isEvaError(error, "process_timeout")).toBe(true);
    expect(Date.now() - started).toBeLessThan(15_000);
  });

  // More than the pipe buffer of about 64 KB, so the write waits for the child to read.
  const largeStdin = "x".repeat(2_000_000);

  test("gives the result of a child that exits without reading a large stdin", async () => {
    const result = await systemProcessRunner.run([bun, "-e", "process.stderr.write('no lock'); process.exit(128)"], {
      cwd: process.cwd(),
      environment,
      timeoutMs: 10_000,
      stdin: largeStdin,
    });
    expect(result).toEqual({ exitCode: 128, stdout: "", stderr: "no lock" });
  });

  test("stops a child that never reads a large stdin when its timeout runs out", async () => {
    const started = Date.now();
    const error: unknown = await systemProcessRunner
      .run([bun, "-e", "setTimeout(() => {}, 60_000)"], {
        cwd: process.cwd(),
        environment,
        timeoutMs: 300,
        stdin: largeStdin,
      })
      .catch((caught: unknown) => caught);
    expect(isEvaError(error, "process_timeout")).toBe(true);
    expect(Date.now() - started).toBeLessThan(15_000);
  });

  test("stops a process that prints more than its output limit, and keeps the output out of the reason", async () => {
    const started = Date.now();
    const run = systemProcessRunner.run(
      [bun, "-e", "setInterval(() => process.stdout.write('x'.repeat(1000) + 'SECRET'), 1)"],
      { cwd: process.cwd(), environment, timeoutMs: 20_000, maxOutputBytes: 10_000 },
    );
    const error: unknown = await run.catch((caught: unknown) => caught);
    expect(isEvaError(error, "process_failed")).toBe(true);
    expect((error as Error).message).toContain("10000 bytes");
    expect((error as Error).message).not.toContain("SECRET");
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  test("counts the error output in the output limit", async () => {
    const run = systemProcessRunner.run(
      [bun, "-e", "process.stderr.write('e'.repeat(5000)); process.stdout.write('{}')"],
      {
        cwd: process.cwd(),
        environment,
        timeoutMs: 10_000,
        maxOutputBytes: 1000,
      },
    );
    expect(isEvaError(await run.catch((caught: unknown) => caught), "process_failed")).toBe(true);
  });

  test("gives the whole result of a process under its output limit", async () => {
    const result = await systemProcessRunner.run([bun, "-e", "process.stdout.write('é'.repeat(10))"], {
      cwd: process.cwd(),
      environment,
      timeoutMs: 10_000,
      maxOutputBytes: 20,
    });
    expect(result).toEqual({ exitCode: 0, stdout: "é".repeat(10), stderr: "" });
  });

  test("hands each line of the error output to onErrorLine while the program runs", async () => {
    const lines: string[] = [];
    const result = await systemProcessRunner.run(
      [
        bun,
        "-e",
        // A line can come in two parts.
        "process.stderr.write('progress =  4'); setTimeout(() => process.stderr.write('0%\\r\\nsecond'), 50);",
      ],
      { cwd: process.cwd(), environment, timeoutMs: 10_000, onErrorLine: (line) => lines.push(line) },
    );
    expect(lines).toEqual(["progress =  40%", "second"]);
    expect(result.stderr).toBe("progress =  40%\r\nsecond");
  });

  test("a line handler that throws does not stop the read of the output", async () => {
    const result = await systemProcessRunner.run([bun, "-e", "process.stderr.write('a\\nb')"], {
      cwd: process.cwd(),
      environment,
      timeoutMs: 10_000,
      onErrorLine: () => {
        throw new Error("broken handler");
      },
    });
    expect(result.stderr).toBe("a\nb");
  });

  test("hands the lines to onErrorLine under an output limit too", async () => {
    const lines: string[] = [];
    const result = await systemProcessRunner.run([bun, "-e", "process.stderr.write('a\\nb\\n')"], {
      cwd: process.cwd(),
      environment,
      timeoutMs: 10_000,
      maxOutputBytes: 100,
      onErrorLine: (line) => lines.push(line),
    });
    expect(lines).toEqual(["a", "b"]);
    expect(result.stderr).toBe("a\nb\n");
  });

  test("reports a program that cannot start", async () => {
    const error: unknown = await systemProcessRunner
      .run(["eva-program-that-does-not-exist"], { cwd: process.cwd(), environment, timeoutMs: 5_000 })
      .catch((caught: unknown) => caught);
    expect(isEvaError(error, "process_failed")).toBe(true);
  });
});

describe("failureReason", () => {
  test("gives the error output when there is one", () => {
    expect(failureReason({ exitCode: 128, stdout: "", stderr: "fatal: no remote\n" }, "git")).toBe("fatal: no remote");
  });

  test("gives the exit code when the error output is empty (#430)", () => {
    expect(failureReason({ exitCode: 128, stdout: "", stderr: "  \n" }, "git")).toBe(
      "git ended with exit code 128 and wrote no error.",
    );
  });

  test("adds the normal output when the error output is empty", () => {
    expect(failureReason({ exitCode: 1, stdout: "nothing to commit\n", stderr: "" }, "git")).toBe(
      "git ended with exit code 1 and wrote no error. Its output: nothing to commit",
    );
  });

  test("keeps the whole error output, but a long normal output short", () => {
    expect(failureReason({ exitCode: 1, stdout: "", stderr: "x".repeat(2000) }, "git")).toHaveLength(2000);
    expect(failureReason({ exitCode: 1, stdout: "x".repeat(2000), stderr: "" }, "git").length).toBeLessThan(600);
  });
});
