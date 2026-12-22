/** The vault step of `eva setup`: the vault's repository and folder, a new vault, and its first push. */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { homePaths, loadSecrets, type EvaSecrets } from "../../core/settings/home.ts";
import { noteLine } from "./setup-output.ts";
import { commitIdentityVariables } from "../../core/instance/child-environments.ts";
import { commitIdentity, loadGitHubAccount } from "../../core/instance/commit-identity.ts";
import { loadSettings } from "../../core/settings/settings.ts";
import { saveNewVaultSettings } from "../../core/settings/format-defaults.ts";
import {
  checkVaultRepository,
  cloneVault,
  githubTokenVariable,
  isAddress,
  pushNewVault,
} from "../../core/vault/vault-clone.ts";
import {
  createGitHubRepository,
  listGitHubRepositories,
  type GitHubRepository,
} from "../../core/vault/github-repositories.ts";
import { vaultFolders, vaultFoldersHint } from "../../core/vault/vault-folders.ts";
import { createVaultKey } from "../../core/vault/vault-crypto.ts";
import { createVaultFromTemplate } from "../../core/vault/vault-template.ts";
import { EvaError, isEvaError } from "../../shared/errors.ts";
import { describeVaultPlaces, vaultPlacesSetupLines } from "../../shared/vault-places.ts";
import { createVaultPlaces, missingVaultPlaces, unnamedOwner } from "../../core/vault/vault-places.ts";
import { readLifePlaces } from "../../core/settings/life-places.ts";
import { minimumPasswordLength, newPasswordProblem } from "../../shared/vault-unlock.ts";
import { type SetupOptions, type SetupQuestion, splitList } from "./setup-questions.ts";
import { askGithubLoginOf } from "./setup-github.ts";

/**
 * The vault questions: the GitHub login first, then the vault's repository, picked from the
 * person's repositories, and its folder. A new vault starts from the template.
 */
export async function askVault(
  options: SetupOptions,
  ask: (key: SetupQuestion, question: string) => Promise<string>,
  saveVaultPath: (folder: string) => void,
  saveSecret: (name: keyof EvaSecrets, value: string) => void,
  recordAccount: () => Promise<void>,
): Promise<void> {
  const paths = homePaths(options.paths.root);
  const githubToken = (): string | undefined => loadSecrets(paths).githubToken;
  const askGithubToken = async (): Promise<void> => {
    const answer = await ask(
      "githubToken",
      `GitHub token, for a private vault over HTTPS (Enter to skip${githubToken() === undefined ? "" : ", one is saved"}): `,
    );
    // Saved now, so a failed clone never makes the person type the token again.
    if (answer !== "") saveSecret("githubToken", answer);
  };
  const askRepository = async (): Promise<VaultChoice> => {
    // The login comes first, so the person picks the vault from a list instead of typing its address.
    // A script cannot wait for a person, so it gives a token, or none.
    if (options.interactive && options.githubLogin !== null)
      await askGithubLoginOf(options, ask, saveSecret, options.githubLogin, true);
    else await askGithubToken();
    // Before a new vault's first commit, which then carries the account's name.
    await recordAccount();
    const token = githubToken();
    if (options.interactive && token !== undefined) {
      const picked = await pickRepository(options, ask, token);
      if (picked !== null) return picked;
    }
    const repository = await ask(
      "vaultRepository",
      "Your vault's repository, such as https://github.com/you/vault (Enter to skip, or to start a new vault): ",
    );
    return { repository, create: false };
  };
  const first = await askRepository();
  if (first.skip === true) return;
  let { repository, create } = first;
  // Eva clones the vault herself: with a repository, the folder has a default, so only
  // a script (EVA_VAULT_PATH) picks another one.
  const current = loadSettings(paths).config.vaultPath;
  const defaultFolder = current ?? (repository === "" && !create ? null : join(paths.root, "vault"));
  const answer =
    (repository === "" && !create) || !options.interactive
      ? await ask("vault", `Vault folder [${defaultFolder ?? "none"}]: `)
      : "";
  const folder = answer === "" ? defaultFolder : answer;
  if (folder === null) return;
  saveVaultPath(folder);
  if (!isEmptyFolder(folder)) {
    if (create)
      options.write(`${folder} is not empty, so Eva does not put a new vault there. It is your vault folder now.`);
    return;
  }
  const gitEnvironment = (): Record<string, string> => {
    const token = githubToken();
    return { ...options.environment, ...(token === undefined ? {} : { [githubTokenVariable]: token }) };
  };
  while (repository !== "") {
    const reason = await checkVaultRepository({ repository, runner: options.runner, environment: gitEnvironment() });
    if (reason === null) break;
    const problem = `git could not read ${repository}: ${reason}`;
    if (!options.interactive) throw new EvaError("config_invalid", problem);
    options.write(`${problem}\nCheck the address and the token, then try again.`);
    const next = await askRepository();
    // The folder stays saved but empty, so the next setup asks about the vault again.
    if (next.skip === true) return;
    ({ repository, create } = next);
  }
  if (repository !== "") {
    await cloneVault({ repository, folder, runner: options.runner, environment: gitEnvironment() });
    options.write(`Cloned the vault into ${folder}.`);
    await offerVaultPlaces(options, folder, ask);
  } else {
    await offerNewVault(options, folder, ask, create);
  }
}

/**
 * A cloned vault can lack a place that Eva needs (#1183). Setup names each one and offers to create
 * it. The files wait for Eva's first save, which commits them through the vault sync.
 */
async function offerVaultPlaces(
  options: SetupOptions,
  folder: string,
  ask: (key: SetupQuestion, question: string) => Promise<string>,
): Promise<void> {
  const missing = missingVaultPlaces(folder, readLifePlaces(folder));
  if (missing.length === 0) return;
  for (const line of vaultPlacesSetupLines(missing)) options.write(line);
  const answer = await ask("createVaultPlaces", "Create them now? [Y/n]: ");
  if (answer !== "" && !/^(y(es)?|no?)$/i.test(answer))
    throw new EvaError("config_invalid", "The answer to create the vault places must be yes or no.");
  if (/^no?$/i.test(answer)) {
    options.write("Eva warns until they exist. Settings and Telegram offer Create them.");
    return;
  }
  const created = createVaultPlaces(
    folder,
    readLifePlaces(folder),
    loadGitHubAccount(options.paths)?.name ?? unnamedOwner,
  );
  options.write(describeVaultPlaces({ ...created, missing: missingVaultPlaces(folder, readLifePlaces(folder)) }));
}

/** The vault's repository address, or "" with `create` for a new vault, or "" alone to skip. */
interface VaultChoice {
  readonly repository: string;
  readonly create: boolean;
  /** Enter at the list: no vault now. "0" creates one, so Enter does not ask about it again. */
  readonly skip?: boolean;
}

// Enough to find a vault at a glance on a phone screen; a name or an address reaches the others.
const listedRepositories = 15;

/**
 * Lists the person's repositories, and asks which one holds the vault. Returns null when GitHub
 * cannot list them, such as for a token that reaches only some repositories: setup then asks for the address.
 */
async function pickRepository(
  options: SetupOptions,
  ask: (key: SetupQuestion, question: string) => Promise<string>,
  token: string,
): Promise<VaultChoice | null> {
  let repositories: GitHubRepository[];
  try {
    repositories = await listGitHubRepositories({
      token,
      ...(options.githubApiBaseUrl === undefined ? {} : { baseUrl: options.githubApiBaseUrl }),
    });
  } catch (error) {
    if (!isEvaError(error, "github_failed")) throw error;
    options.write(`Eva could not list your GitHub repositories. ${error.message}`);
    return null;
  }
  const shown = repositories.slice(0, listedRepositories);
  options.write(
    [
      "Your GitHub repositories, pushed most recently first:",
      "  0. Create a new vault",
      ...shown.map(
        (repository, index) =>
          `  ${String(index + 1)}. ${repository.fullName}${repository.private ? " (private)" : ""}`,
      ),
    ].join("\n"),
  );
  for (;;) {
    const answer = await ask(
      "vaultRepository",
      "Your vault: type its number, its name, or its address (Enter to skip): ",
    );
    if (answer === "") return { repository: "", create: false, skip: true };
    if (answer === "0") return { repository: "", create: true };
    if (/^\d+$/.test(answer)) {
      const repository = shown[Number(answer) - 1];
      if (repository !== undefined) return { repository: repository.cloneUrl, create: false };
      options.write(`No repository has the number ${answer}.`);
      continue;
    }
    // A name from the whole list, not only the shown part: `vault` or `you/vault`.
    // GitHub's copied clone text ends in .git.
    const name = answer.toLowerCase().replace(/\.git$/, "");
    const named = repositories.filter(
      (repository) =>
        repository.fullName.toLowerCase() === name || repository.fullName.toLowerCase().split("/")[1] === name,
    );
    const only = named.length === 1 ? named[0] : undefined;
    if (only !== undefined) return { repository: only.cloneUrl, create: false };
    if (named.length > 1) {
      options.write(
        `Several repositories are named ${answer}: ${named.map((each) => each.fullName).join(", ")}. Type the full name.`,
      );
      continue;
    }
    if (isAddress(answer)) return { repository: answer, create: false };
    // A repository that is not in the list, such as one of the oldest.
    if (/^[\w.-]+\/[\w.-]+$/.test(name)) return { repository: `https://github.com/${name}.git`, create: false };
    // Never a bare word to git, which would read it as a folder on this computer.
    options.write(`No repository is named ${answer}. Type a number, a name such as you/vault, or an address.`);
  }
}

/**
 * A missing or empty vault folder: Eva can start a vault there from her template.
 * `chosen`: the person already chose "Create a new vault" from the list of repositories.
 */
async function offerNewVault(
  options: SetupOptions,
  folder: string,
  ask: (key: SetupQuestion, question: string) => Promise<string>,
  chosen: boolean,
): Promise<void> {
  if (!chosen) {
    const create = await ask("createVault", `${folder} holds no vault. Create a new vault there? [y/N]: `);
    if (!/^y(es)?$/i.test(create)) return;
  }
  options.write("The new vault gets these folders:");
  for (const { path, purpose } of vaultFolders) options.write(noteLine(`  ${path}/: ${purpose}`));
  options.write(vaultFoldersHint);
  const name = (await ask("name", "What should Eva call you? ")) || unnamedOwner;
  const language = (await ask("language", "The language for Eva's answers [English]: ")) || "English";
  const notesLanguage =
    (await ask("notesLanguage", "The language for the notes in your vault [English, recommended]: ")) || "English";
  const topics = splitList(
    await ask("topics", "Your main topics, comma-separated, such as work, family, music (Enter to skip): "),
  );
  const key = await createVaultKey(await askVaultPassword(options, ask));
  await createVaultFromTemplate({
    folder,
    key,
    answers: { name, notesLanguage, topics },
    runner: options.runner,
    // The first commit carries this Eva's commit identity, as each later one does.
    environment: {
      ...options.environment,
      ...commitIdentityVariables(
        commitIdentity(homePaths(options.paths.root), loadSettings(homePaths(options.paths.root)).config),
      ),
    },
  });
  // The vault folder is saved, so the answer language and this computer's formats go to the vault (#770).
  try {
    saveNewVaultSettings(homePaths(options.paths.root), language);
  } catch (error) {
    // A broken settings file must not stop the new vault.
    options.write(
      `Eva could not save the answer language and the formats: ${error instanceof Error ? error.message : String(error)} Set them later with eva settings set.`,
    );
  }
  options.write(`Created a new vault in ${folder}.`);
  await offerVaultPush(options, folder, ask);
}

/** A person gets this many tries at a new vault password before setup stops. */
const passwordTries = 3;

/**
 * Asks for the password of a new vault twice, so a typing mistake cannot lock the files away (#707).
 * A script gives it once, and a bad answer from a script stops setup.
 */
async function askVaultPassword(
  options: SetupOptions,
  ask: (key: SetupQuestion, question: string) => Promise<string>,
): Promise<string> {
  options.write(
    noteLine(
      `Eva encrypts the secret files of your vault, such as keys, with a vault password of at least ${String(minimumPasswordLength)} characters. Nobody can recover a lost password: keep it in a password manager.`,
    ),
  );
  let problem = "";
  for (let tries = 0; tries < passwordTries; tries += 1) {
    const password = await ask("vaultPassword", "The vault password: ");
    const again = options.interactive ? await ask("vaultPasswordAgain", "The same password again: ") : password;
    const found = newPasswordProblem(password, again);
    if (found === null) return password;
    problem = found;
    if (!options.interactive) break;
    options.write(noteLine(found));
  }
  throw new EvaError("vault_password_invalid", problem);
}

/**
 * Puts a new vault in a private GitHub repository, made through the GitHub API with the login token.
 * The local vault comes first, so a failed create or push loses nothing, and a rerun offers it again.
 */
export async function offerVaultPush(
  options: SetupOptions,
  folder: string,
  ask: (key: SetupQuestion, question: string) => Promise<string>,
): Promise<void> {
  const token = loadSecrets(homePaths(options.paths.root)).githubToken;
  if (token === undefined) {
    options.write(
      "To keep the vault in a private GitHub repository, log in to GitHub: run `eva setup` again, and log in at the GitHub question.",
    );
    return;
  }
  // A push can fail after GitHub made the repository; a retry with the same name then pushes to it again.
  const created = new Map<string, string>();
  for (;;) {
    const answer = await ask(
      "githubRepository",
      "Name of a new private GitHub repository for the vault, such as vault, or the address of an empty one (Enter to skip): ",
    );
    if (answer === "") return;
    try {
      let repository = isAddress(answer) ? answer : (created.get(answer) ?? "");
      if (repository === "") {
        const made = await createGitHubRepository({
          token,
          name: answer,
          ...(options.githubApiBaseUrl === undefined ? {} : { baseUrl: options.githubApiBaseUrl }),
        });
        options.write(`Created the private repository ${made.fullName}.`);
        created.set(answer, made.cloneUrl);
        repository = made.cloneUrl;
      }
      await pushNewVault({
        repository,
        folder,
        runner: options.runner,
        environment: { ...options.environment, [githubTokenVariable]: token },
      });
      options.write(`Pushed the vault to ${repository}.`);
      return;
    } catch (error) {
      if (!isEvaError(error, "github_failed") && !isEvaError(error, "git_failed")) throw error;
      options.write(error.message);
      // A script goes on with the local vault, and says why above.
      if (!options.interactive) return;
      options.write(
        created.has(answer)
          ? "Type the same name to push again, or type another name, or paste the address of an empty repository."
          : "Type another name. Or create an empty private repository on github.com, and paste its address here.",
      );
    }
  }
}

export function isEmptyFolder(folder: string): boolean {
  return !existsSync(folder) || readdirSync(folder).length === 0;
}
