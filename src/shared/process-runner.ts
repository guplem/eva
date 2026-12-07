/**
 * The process seam. Every child process Eva starts (git, gh, pskill) goes through a
 * ProcessRunner, so tests can fake it and every run has a timeout (lessons 24, 81).
 */
import { EvaError } from "./errors.ts";

export interface ProcessRunOptions {
  readonly cwd: string;
  /** The whole environment of the child. Build it with buildChildEnvironment (lesson 96). */
  readonly environment: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly stdin?: string;
  /**
   * The most bytes that stdout and stderr may hold together. Past it, Eva stops the process and
   * throws `process_failed`. Absent: no limit.
   */
  readonly maxOutputBytes?: number;
  /** Gets each line of the error output while the process runs, such as the progress of a long program. */
  readonly onErrorLine?: (line: string) => void;
}

export interface ProcessResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface ProcessRunner {
  /** Runs a command to its end. Throws EvaError `process_timeout` or `process_failed`. */
  run(command: readonly string[], options: ProcessRunOptions): Promise<ProcessResult>;
}

/** The longest normal output in a reason: a command can print a lot, and a phone shows little. */
const maxOutputLength = 500;

/**
 * Why a command failed: its error output, or else its exit code and its normal output.
 * Never empty: git can fail with no error output, and an empty message tells the person nothing (#430).
 */
export function failureReason(result: ProcessResult, program: string): string {
  const errorOutput = result.stderr.trim();
  if (errorOutput !== "") return errorOutput;
  const output = result.stdout.trim().slice(0, maxOutputLength);
  const reason = `${program} ended with exit code ${String(result.exitCode)} and wrote no error.`;
  return output === "" ? reason : `${reason} Its output: ${output}`;
}

/** After a gentle stop, the time a process gets before the hard stop. */
const gracePeriodMs = 2_000;

export const systemProcessRunner: ProcessRunner = {
  async run(command, options) {
    let child: Bun.Subprocess<"pipe", "pipe", "pipe">;
    try {
      child = Bun.spawn([...command], {
        cwd: options.cwd,
        env: { ...options.environment },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        detached: process.platform !== "win32",
      });
    } catch (error) {
      throw new EvaError("process_failed", `Could not start ${command[0] ?? "a process"}.`, { cause: error });
    }

    // The timer starts before the stdin write: a child that never reads a large stdin blocks the write.
    const timeout = { reached: false };
    const output = { bytes: 0, over: false };
    const limit = options.maxOutputBytes;
    const timer = setTimeout(() => {
      timeout.reached = true;
      stopProcessTree(child.pid);
    }, options.timeoutMs);

    // Not awaited, and its error ignored: a child that stops reading, such as git that cannot lock
    // its index, makes the write fail with EPIPE. Its exit code and stderr tell the caller why.
    void writeStdin(child, options.stdin).catch(() => undefined);

    try {
      const onOver = (): void => {
        if (output.over) return;
        output.over = true;
        stopProcessTree(child.pid);
      };
      const [stdout, stderr, exitCode] = await Promise.all([
        limit === undefined ? new Response(child.stdout).text() : readLimited(child.stdout, output, limit, onOver),
        limit === undefined && options.onErrorLine === undefined
          ? new Response(child.stderr).text()
          : readLimited(child.stderr, output, limit ?? Infinity, onOver, options.onErrorLine),
        child.exited,
      ]);
      // Never the output in the reason: the caller may not log it.
      if (output.over) {
        throw new EvaError("process_failed", `${command[0] ?? "A process"} printed more than ${String(limit)} bytes.`);
      }
      if (timeout.reached) {
        throw new EvaError("process_timeout", `${command[0] ?? "A process"} ran past ${options.timeoutMs} ms.`);
      }
      return { exitCode, stdout, stderr };
    } finally {
      clearTimeout(timer);
    }
  },
};

/**
 * Reads a stream as text while the shared count stays within the limit. Past it, the reader drops
 * the rest, so a huge output never fills the memory, and calls `onOver` to stop the process.
 * With `onLine`, each whole line goes out as it arrives, without its line end.
 */
async function readLimited(
  stream: ReadableStream<Uint8Array>,
  output: { bytes: number; over: boolean },
  limit: number,
  onOver: () => void,
  onLine?: (line: string) => void,
): Promise<string> {
  const chunks: Uint8Array[] = [];
  const decoder = new TextDecoder();
  let partLine = "";
  for await (const chunk of stream) {
    if (output.over) continue;
    output.bytes += chunk.byteLength;
    if (output.bytes > limit) {
      onOver();
      continue;
    }
    chunks.push(chunk);
    if (onLine === undefined) continue;
    const lines = (partLine + decoder.decode(chunk, { stream: true })).split(/\r?\n/);
    partLine = lines.pop() ?? "";
    for (const line of lines) handLine(onLine, line);
  }
  const last = partLine + decoder.decode();
  if (onLine !== undefined && last !== "") handLine(onLine, last);
  return new TextDecoder().decode(Buffer.concat(chunks));
}

async function writeStdin(child: Bun.Subprocess<"pipe", "pipe", "pipe">, stdin: string | undefined): Promise<void> {
  if (stdin !== undefined) await child.stdin.write(stdin);
  await child.stdin.end();
}

export type StopStep =
  | { readonly kind: "command"; readonly command: readonly string[] }
  | { readonly kind: "signal-group"; readonly signal: NodeJS.Signals; readonly afterMs: number };

/**
 * How to stop a process and its children: gently first, then hard (lesson 81). git leaves
 * `index.lock` behind after a hard stop, so the gentle stop comes first. Windows has no
 * process groups, so `taskkill /T` stops the tree there.
 */
export function stopSteps(platform: NodeJS.Platform, pid: number): StopStep[] {
  if (platform === "win32") return [{ kind: "command", command: ["taskkill", "/T", "/F", "/PID", String(pid)] }];
  return [
    { kind: "signal-group", signal: "SIGTERM", afterMs: 0 },
    { kind: "signal-group", signal: "SIGKILL", afterMs: gracePeriodMs },
  ];
}

/** Stops a process and its children: a gentle stop, then a hard one (lesson 81). */
export function stopProcessTree(pid: number): void {
  for (const step of stopSteps(process.platform, pid)) {
    if (step.kind === "command") {
      Bun.spawn([...step.command], { stdout: "ignore", stderr: "ignore" });
    } else {
      setTimeout(() => {
        signalGroup(pid, step.signal);
      }, step.afterMs).unref();
    }
  }
}

/** Sends a signal to a process group. Returns false when the group already ended. */
export function signalGroup(pid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    return false;
  }
}

/**
 * A handler that throws must not stop the read: the timeout timer would then end, and nobody would stop
 * the process. The line only informs the caller, so its loss is safe.
 */
function handLine(onLine: (line: string) => void, line: string): void {
  try {
    onLine(line);
  } catch {
    // The output still reaches the result.
  }
}
