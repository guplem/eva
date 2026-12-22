/** A process runner that answers each git command from a script, for the tests of one step of the vault sync. */
import type { ProcessRunner, ProcessRunOptions } from "../../src/shared/process-runner.ts";

export interface GitAnswer {
  readonly exitCode?: number;
  readonly stdout?: string;
  readonly stderr?: string;
}

export interface GitCall {
  /** The command with no `git`, joined with spaces. */
  readonly command: string;
  readonly options: ProcessRunOptions;
}

export interface FakeGit {
  readonly runner: ProcessRunner;
  readonly calls: GitCall[];
}

/** `answers` maps the start of a command to its answer, the first match wins. Any other command answers with success and no text. */
export function fakeGit(answers: Readonly<Record<string, GitAnswer>> = {}): FakeGit {
  const calls: GitCall[] = [];
  return {
    calls,
    runner: {
      run: (command, options) => {
        const text = command.slice(1).join(" ");
        calls.push({ command: text, options });
        const answer = Object.entries(answers).find(([start]) => text.startsWith(start))?.[1] ?? {};
        return Promise.resolve({ exitCode: 0, stdout: "", stderr: "", ...answer });
      },
    },
  };
}
