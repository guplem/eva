/**
 * `eva shell-sandbox <wall file> <folder> <command>`: the wrapper that runs each shell command of a pi
 * Project chat in the sandbox (#759). Eva's pi extension rewrites the model's command into a call
 * of this wrapper, and pi's bash tool runs it in the chat's folder.
 *
 * Each command gets its own sandbox: the library's network proxy lives exactly as long as the
 * command, in this process, and never in Eva's core, which holds every secret. The wall file
 * holds the library's config, which the pi engine writes for each turn.
 *
 * The wall fails closed. When the sandbox cannot start, the command does not run, and the model
 * reads that it could not start. Only Eva's start check may let a command run with no sandbox:
 * then the extension does not wrap it at all.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { wallEnvironmentKey, wallTemporaryKey, type SandboxedCommandStarter } from "../../shared/sandboxed-command.ts";

/** What the model reads when the sandbox cannot start. It names no path: the chat must not know of a vault. */
export const sandboxFailedMessage =
  "Eva's shell sandbox could not start, so this command did not run. Nothing ran it outside the sandbox either.";

/** The exit code of a shell for a command that cannot run. */
const cannotRunExitCode = 126;

/** The sandbox library, behind a seam: a test replaces it with a fake. */
export interface SandboxLibrary {
  /** Checks the config and starts the network proxy. Rejects when the sandbox cannot start. */
  initialize(config: Readonly<Record<string, unknown>>): Promise<void>;
  /** The command line that runs `command` in the sandbox, with `temporaryFolder` as its TMPDIR. */
  wrap(command: string, temporaryFolder: string): Promise<readonly string[]>;
  /** Removes what the sandbox left on disk for one command. */
  cleanup(): void;
  /** Stops the network proxy. */
  reset(): Promise<void>;
}

export interface ShellSandboxRun {
  readonly wallFile: string;
  /** The model's command, as it wrote it. */
  readonly command: string;
  readonly cwd: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly library: SandboxLibrary;
  readonly start: SandboxedCommandStarter;
  readonly readText: (path: string) => string | null;
  readonly writeError: (text: string) => void;
  /**
   * Makes `cwd` this process's folder. The wrapper starts in `/`, so that Bun reads no
   * `bunfig.toml` and no `.env` of the chat at start. The library protects the files of the folder
   * where it runs, such as the clone's `.git/hooks`, so it must run in the chat's folder.
   */
  readonly enterFolder: (folder: string) => void;
  /** Where each command's own temporary folder goes when the wall file names no folder of the chat's own. */
  readonly temporaryRoot: string;
}

/** Runs the command in the sandbox and gives its exit code. Never throws. */
export async function runShellSandbox(run: ShellSandboxRun): Promise<number> {
  const wall = wallConfig(run.readText(run.wallFile));
  if (wall === null) return failed(run);
  // The library knows no such keys. The variables go to the boxed command only (#1149).
  const { [wallEnvironmentKey]: variables, [wallTemporaryKey]: chatTemporary, ...config } = wall;
  const environment = { ...run.environment, ...stringRecord(variables) };
  // The library gives each command a TMPDIR that Claude Code makes for it, and git writes there.
  // A new folder for each command, inside the chat's own temporary folder, the one that the wall
  // keeps writable (#1156). An older wall file names none: the shared one then.
  const temporaryRoot = typeof chatTemporary === "string" ? chatTemporary : run.temporaryRoot;
  let temporaryFolder: string;
  try {
    temporaryFolder = mkdtempSync(join(temporaryRoot, "eva-shell-sandbox-"));
  } catch {
    return failed(run);
  }
  try {
    run.enterFolder(run.cwd);
  } catch {
    rmSync(temporaryFolder, { recursive: true, force: true });
    return failed(run);
  }
  try {
    let command: readonly string[];
    try {
      await run.library.initialize(config);
      command = await run.library.wrap(run.command, temporaryFolder);
    } catch {
      await stop(run.library);
      return failed(run);
    }
    try {
      return await run.start(command, { cwd: run.cwd, environment });
    } catch {
      return failed(run);
    } finally {
      await stop(run.library);
    }
  } finally {
    rmSync(temporaryFolder, { recursive: true, force: true });
  }
}

function wallConfig(text: string | null): Readonly<Record<string, unknown>> | null {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function stringRecord(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

function failed(run: ShellSandboxRun): number {
  run.writeError(`${sandboxFailedMessage}\n`);
  return cannotRunExitCode;
}

/** A failed cleanup must not change the command's exit code: the command has run. */
async function stop(library: SandboxLibrary): Promise<void> {
  try {
    library.cleanup();
  } catch {
    // The library removes its mount points again at the next command.
  }
  await library.reset().catch(() => undefined);
}
