/** The GitHub login of `eva setup`: Eva's own login, the account behind it, and the login of the agents' gh. */
import { homePaths, loadSecrets, type CommitIdentity, type EvaSecrets } from "../../core/settings/home.ts";
import { doneLine, yourTurnLines } from "./setup-output.ts";
import { commitIdentity, refreshGitHubAccount } from "../../core/instance/commit-identity.ts";
import { loadSettings } from "../../core/settings/settings.ts";
import { logInGitHubCli } from "../../core/vault/github-cli-login.ts";
import { githubLoginAccess } from "../../core/vault/github-login.ts";
import { isEvaError } from "../../shared/errors.ts";
import type { SetupOptions, SetupQuestion } from "./setup-questions.ts";

/**
 * Saves the token's GitHub account, which gives the commit name and email, and says which they
 * are. Returns whether the commit identity changed. A failed read for the same token keeps the old
 * account, and the next setup tries again.
 */
export async function recordGithubAccount(
  options: SetupOptions,
  token: string,
  replacesToken: boolean,
): Promise<boolean> {
  const paths = homePaths(options.paths.root);
  const identity = (): CommitIdentity => commitIdentity(paths, loadSettings(paths).config);
  const before = identity();
  const read = await refreshGitHubAccount(paths, token, {
    replacesToken,
    ...(options.githubApiBaseUrl === undefined ? {} : { baseUrl: options.githubApiBaseUrl }),
  });
  const after = identity();
  if (read && after.name !== null && after.email !== null)
    options.write(`Eva signs her commits as ${after.name} <${after.email}>.`);
  return before.name !== after.name || before.email !== after.email;
}

/**
 * The GitHub login: the browser login, or a pasted token. `enterLogsIn`: false keeps Enter as
 * "skip" when the vault is ready and the login serves only private projects, as in a rerun.
 */
export async function askGithubLoginOf(
  options: SetupOptions,
  ask: (key: SetupQuestion, question: string) => Promise<string>,
  saveSecret: (name: keyof EvaSecrets, value: string) => void,
  githubLogin: NonNullable<SetupOptions["githubLogin"]>,
  enterLogsIn: boolean,
): Promise<void> {
  const githubToken = (): string | undefined => loadSecrets(homePaths(options.paths.root)).githubToken;
  options.write(githubLoginAccess);
  for (;;) {
    const answer = await ask(
      "githubToken",
      githubToken() !== undefined
        ? "GitHub login, for a private vault and private projects: press Enter to keep the saved one, type login to log in again, or paste a token: "
        : enterLogsIn
          ? "GitHub login, for a private vault and private projects: press Enter to log in with your browser, paste a token, or type skip: "
          : "GitHub login, for a private vault and private projects: type login to log in with your browser, paste a token, or press Enter to skip: ",
    );
    const keyword = answer.toLowerCase();
    if (keyword === "skip" || (answer === "" && (githubToken() !== undefined || !enterLogsIn))) return;
    if (answer !== "" && keyword !== "login") {
      saveSecret("githubToken", answer);
      return;
    }
    try {
      saveSecret(
        "githubToken",
        await githubLogin((code, link) => {
          for (const line of yourTurnLines(`open ${link} on any device, and enter the code ${code}.`))
            options.write(line);
        }),
      );
      options.write(doneLine("Logged in to GitHub."));
      return;
    } catch (error) {
      if (!isEvaError(error, "github_failed")) throw error;
      options.write(error.message);
    }
  }
}

/**
 * One GitHub login serves Eva and her agents (#244): a token that this run saved logs in gh too.
 * A saved one stays as it is: it may lack the scopes that gh needs, and a hand-made gh login may
 * serve the agents already. A gh problem leaves the token saved: the vault needs no gh.
 */
export async function logInAgentsGh(
  options: SetupOptions,
  token: string | undefined,
  tokenAtStart: string | undefined,
  ghFolder: string,
): Promise<void> {
  if (token === undefined || token === tokenAtStart) return;
  const problem = await logInGitHubCli({ token, ghFolder, runner: options.runner, environment: options.environment });
  if (problem === null) options.write(doneLine("Your agents use the same GitHub login."));
  // A rerun skips the GitHub question while a token is saved, so the page is the place to fix it.
  else options.write(`Eva could not log your agents in to GitHub. ${problem}\nPress Log in with GitHub on Eva's page.`);
}
