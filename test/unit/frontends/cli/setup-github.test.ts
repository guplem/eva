import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { homePaths, loadSecrets, saveSecrets } from "../../../../src/core/settings/home.ts";
import { askGithubLoginOf, logInAgentsGh } from "../../../../src/frontends/cli/setup-github.ts";
import { EvaError } from "../../../../src/shared/errors.ts";
import { fakeGh } from "../../../support/fake-gh.ts";
import { answersOf, setupOptions } from "./setup-support.ts";

let home: string;
let lines: string[];
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "eva-setup-github-"));
  lines = [];
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

describe("askGithubLoginOf", () => {
  const saved = (): string | undefined => loadSecrets(homePaths(home)).githubToken;
  const saveSecret = (_name: string, value: string): void => {
    saveSecrets(homePaths(home), { githubToken: value });
  };

  test("a failed browser login asks again, and shows the code of the next one", async () => {
    let tries = 0;
    const login = (show: (code: string, link: string) => void): Promise<string> => {
      tries += 1;
      if (tries === 1) return Promise.reject(new EvaError("github_failed", "GitHub did not answer."));
      show("ABCD-1234", "https://github.com/login/device");
      return Promise.resolve("a-github-token");
    };
    await askGithubLoginOf(setupOptions(home, lines), answersOf(["login", ""]), saveSecret, login, true);
    const text = lines.join("\n");
    expect(text).toContain("GitHub did not answer.");
    expect(text).toContain("ABCD-1234");
    expect(text).toContain("Logged in to GitHub.");
    expect(saved()).toBe("a-github-token");
  });

  test("Enter skips the login when it serves only private projects, and a pasted token is saved", async () => {
    const login = (): Promise<string> => Promise.reject(new Error("no login expected"));
    await askGithubLoginOf(setupOptions(home, lines), answersOf([""]), saveSecret, login, false);
    expect(saved()).toBeUndefined();
    await askGithubLoginOf(setupOptions(home, lines), answersOf(["pasted-token"]), saveSecret, login, false);
    expect(saved()).toBe("pasted-token");
  });
});

describe("logInAgentsGh", () => {
  test("only a token that this run saved logs in gh, and a refusal names the way out", async () => {
    const base = setupOptions(home, lines).runner;
    const gh = fakeGh(base);
    await logInAgentsGh(setupOptions(home, lines, { runner: gh }), "same", "same", join(home, "gh"));
    await logInAgentsGh(setupOptions(home, lines, { runner: gh }), undefined, undefined, join(home, "gh"));
    expect(gh.calls).toEqual([]);
    await logInAgentsGh(setupOptions(home, lines, { runner: gh }), "new", "old", join(home, "gh"));
    expect(lines.join("\n")).toContain("Your agents use the same GitHub login.");
    const refused = fakeGh(base, "missing required scope 'read:org'");
    await logInAgentsGh(setupOptions(home, lines, { runner: refused }), "new", "old", join(home, "gh"));
    expect(lines.at(-1)).toContain("Press Log in with GitHub on Eva's page.");
  });
});
