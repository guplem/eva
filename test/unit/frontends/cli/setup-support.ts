/** The options of `eva setup` for a test of one of its steps. */
import type { SetupOptions } from "../../../../src/frontends/cli/setup-questions.ts";
import { homePaths } from "../../../../src/core/settings/home.ts";
import type { ProcessRunner } from "../../../../src/shared/process-runner.ts";

/** Every program answers at once. */
export const okRunner: ProcessRunner = { run: () => Promise.resolve({ exitCode: 0, stdout: "", stderr: "" }) };

/** Setup in `home` that writes to `lines`. No test reaches the network: each address is a closed port. */
export function setupOptions(home: string, lines: string[], given: Partial<SetupOptions> = {}): SetupOptions {
  return {
    paths: homePaths(home),
    ask: () => Promise.resolve(""),
    write: (line) => lines.push(line),
    newToken: () => "generated-token",
    interactive: true,
    runner: okRunner,
    environment: {},
    platform: "linux",
    githubLogin: null,
    userHome: home,
    installEnvironment: {},
    arch: "x64",
    githubApiBaseUrl: "http://127.0.0.1:1",
    piReleasesBaseUrl: "http://127.0.0.1:1",
    ghReleaseUrl: "http://127.0.0.1:1/latest",
    ...given,
  };
}

/** Answers each question from the list, then with Enter, and keeps the questions in `questions`. */
export function answersOf(answers: readonly string[], questions: string[] = []): SetupOptions["ask"] {
  const left = [...answers];
  return (_key, question) => {
    questions.push(question);
    return Promise.resolve(left.shift() ?? "");
  };
}
