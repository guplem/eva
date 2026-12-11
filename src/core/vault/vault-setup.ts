/**
 * The vault step of the web page: the same choices as `eva setup`, with no terminal. Eva clones a
 * repository that the person picks, or starts a new vault from the template and pushes it to a new
 * private repository. The folder is the saved one when it is empty, else `<home>/vault`.
 */
import { existsSync, readdirSync, rmdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { EvaError, isEvaError } from "../../shared/errors.ts";
import type { ProcessRunner } from "../../shared/process-runner.ts";
import { loadConfig, saveConfig, type HomePaths } from "../settings/home.ts";
import { localFormats, saveNewVaultSettings } from "../settings/format-defaults.ts";
import { createGitHubRepository, listGitHubRepositories, type GitHubRepository } from "./github-repositories.ts";
import { checkVaultRepository, cloneVault, isAddress, pushNewVault, vaultNeedsPush } from "./vault-clone.ts";
import { missingVaultPlaces, unnamedOwner } from "./vault-places.ts";
import type { MissingVaultPlace } from "../../shared/vault-places.ts";
import { readLifePlaces } from "../settings/life-places.ts";
import { createVaultKey } from "./vault-crypto.ts";
import { plainSecretsIn } from "./plain-secrets.ts";
import { createVaultFromTemplate } from "./vault-template.ts";
import { VaultSecrets } from "./vault-secrets.ts";

export interface VaultSetupOptions {
  readonly paths: HomePaths;
  readonly runner: ProcessRunner;
  /** The vault folder as saved now, with the machine default, or null. */
  readonly savedVaultPath: () => string | null;
  /** Eva's git environment, with the GitHub token as it is saved now. */
  readonly gitEnvironment: () => Readonly<Record<string, string>>;
  /** The saved GitHub token: one that the page saved since the start works at once. */
  readonly githubToken: () => string | undefined;
  /** The GitHub API address; a test points it at a fake server. */
  readonly githubApiBaseUrl?: string;
  /** The scrypt cost of a new vault's key: only a test lowers it. */
  readonly keyCost?: { readonly logN: number };
}

export interface NewVaultAnswers {
  readonly name: string;
  readonly language: string;
  /** The language of the notes. Empty: English. */
  readonly notesLanguage: string;
  readonly topics: readonly string[];
  /** The name of a new private repository, or the address of an empty one. Empty: the vault stays local. */
  readonly repository: string;
  /** The vault password, which encrypts the vault's secret files (#707). Nobody can recover it. */
  readonly password: string;
  /** The browser's locale, such as `es-ES`, for the clock, the week start and the units (#770). */
  readonly locale?: string | undefined;
  /** The browser's time zone, for a hub whose own zone is often UTC. */
  readonly timeZone?: string | undefined;
}

export interface VaultSetupResult {
  readonly folder: string;
  /** The vault's repository, or null when the vault is only on this computer. */
  readonly repository: string | null;
  /** Why a new vault stays local, such as a refused repository name; null when all went well. */
  readonly problem: string | null;
  /** The places that Eva needs and a cloned vault lacks (#1183). Only a clone fills it. */
  readonly missingPlaces?: readonly MissingVaultPlace[];
}

const noToken = "Save a GitHub token first, in the GitHub step.";
/** Each git step of the check of the history, which reads one commit or one file. */
const historyCheckMs = 20_000;

export class VaultSetup {
  private readonly options: VaultSetupOptions;
  /** A second click must not clone into the folder that the first one fills. */
  private running: boolean;

  constructor(options: VaultSetupOptions) {
    this.options = options;
    this.running = false;
  }

  /** The repositories that the saved token reaches, pushed most recently first. */
  async repositories(): Promise<GitHubRepository[]> {
    return listGitHubRepositories({ token: this.token(), ...this.api() });
  }

  /** Clones the repository that the person picked or typed: an address, or a name such as `you/vault`. */
  clone(answer: string): Promise<VaultSetupResult> {
    return this.once(async () => {
      const repository = vaultAddress(answer);
      const folder = this.freeFolder();
      const environment = this.options.gitEnvironment();
      const reason = await checkVaultRepository({ repository, runner: this.options.runner, environment });
      if (reason !== null) throw new EvaError("git_failed", `git could not read ${repository}: ${reason}`);
      await this.orRemove(folder, () => cloneVault({ repository, folder, runner: this.options.runner, environment }));
      this.saveFolder(folder);
      return {
        folder,
        repository: withoutLogin(repository),
        problem: null,
        missingPlaces: missingVaultPlaces(folder, readLifePlaces(folder)),
      };
    });
  }

  /** Starts a new vault from the template, then puts it in a private GitHub repository. */
  create(answers: NewVaultAnswers): Promise<VaultSetupResult> {
    return this.once(async () => {
      const folder = this.freeFolder();
      // The key comes before any write, so a password that the core refuses leaves no folder behind.
      const key = await createVaultKey(answers.password, this.options.keyCost);
      await this.orRemove(folder, () =>
        createVaultFromTemplate({
          folder,
          key,
          answers: {
            name: answers.name.trim() || unnamedOwner,
            notesLanguage: answers.notesLanguage.trim() || "English",
            topics: answers.topics.map((topic) => topic.trim()).filter((topic) => topic !== ""),
          },
          runner: this.options.runner,
          environment: this.options.gitEnvironment(),
        }),
      );
      // The local vault comes first, so a failed push loses nothing, and the page offers it again.
      this.saveFolder(folder);
      const settingsProblem = this.saveSettings(answers);
      if (this.options.githubToken() === undefined && !isAddress(answers.repository))
        return { folder, repository: null, problem: settingsProblem ?? noToken };
      if (answers.repository.trim() === "") return { folder, repository: null, problem: settingsProblem };
      const pushed = await this.pushTo(folder, answers.repository);
      return { ...pushed, problem: pushed.problem ?? settingsProblem };
    });
  }

  /** Puts a local vault with no remote in a private GitHub repository, such as after a failed push. */
  push(repository: string): Promise<VaultSetupResult> {
    return this.once(async () => {
      const folder = this.options.savedVaultPath();
      if (folder === null || !(await this.lacksRemote(folder)))
        throw new EvaError("config_invalid", "The vault needs no push: it has a repository, or no commit yet.");
      // A local vault can be old: its history may hold a secret file from before the encryption.
      const plain = await this.plainSecretsInHistory(folder);
      if (plain === null || plain.length > 0)
        throw new EvaError(
          "github_failed",
          plain === null
            ? "Eva could not check the vault's commits for secrets, so she did not push."
            : `A commit of the vault holds ${plain.join(", ")} in plain text, so Eva did not push. Ask the Assistant to remove the file from the vault's history.`,
        );
      const result = await this.pushTo(folder, repository);
      if (result.problem !== null) throw new EvaError("github_failed", result.problem);
      return result;
    });
  }

  private plainSecretsInHistory(folder: string): Promise<string[] | null> {
    const secrets = new VaultSecrets({
      vaultPath: folder,
      machineStatePath: join(this.options.paths.stateFolder, "vault-secrets.json"),
    });
    return plainSecretsIn(
      (args) =>
        this.options.runner.run(["git", ...args], {
          cwd: folder,
          environment: this.options.gitEnvironment(),
          timeoutMs: historyCheckMs,
        }),
      "HEAD",
      (path, bytes) => secrets.isPlainSecret(path, bytes),
    );
  }

  /** True for a saved vault with a commit and no remote, which the page offers to push. */
  async needsPush(): Promise<boolean> {
    const folder = this.options.savedVaultPath();
    // A new vault has a commit and no remote for a moment before its own push.
    if (folder === null || this.running) return false;
    return this.lacksRemote(folder);
  }

  private lacksRemote(folder: string): Promise<boolean> {
    return vaultNeedsPush({ folder, runner: this.options.runner, environment: this.options.gitEnvironment() });
  }

  private async pushTo(folder: string, answer: string): Promise<VaultSetupResult> {
    const name = answer.trim();
    try {
      const repository = isAddress(name)
        ? name
        : (await createGitHubRepository({ token: this.token(), name, ...this.api() })).cloneUrl;
      await pushNewVault({
        repository,
        folder,
        runner: this.options.runner,
        environment: this.options.gitEnvironment(),
      });
      return { folder, repository: withoutLogin(repository), problem: null };
    } catch (error) {
      if (!isEvaError(error, "github_failed") && !isEvaError(error, "git_failed")) throw error;
      return { folder, repository: null, problem: withoutLogin(error.message) };
    }
  }

  private async once(work: () => Promise<VaultSetupResult>): Promise<VaultSetupResult> {
    if (this.running) throw new EvaError("vault_setup_busy", "Eva sets up the vault already. Wait for it to end.");
    this.running = true;
    try {
      return await work();
    } finally {
      this.running = false;
    }
  }

  private freeFolder(): string {
    const folder = this.options.savedVaultPath() ?? join(this.options.paths.root, "vault");
    if (!existsSync(folder)) return folder;
    let entries: string[];
    try {
      entries = readdirSync(folder);
    } catch {
      throw new EvaError("vault_not_found", `${folder} is not a folder that Eva can read.`);
    }
    if (entries.length > 0)
      throw new EvaError("vault_not_found", `${folder} holds files already, so Eva does not put a new vault there.`);
    return folder;
  }

  /**
   * Removes what a failed step wrote into the empty or missing folder. A half vault, such as a
   * `.git` with no commit, would count as a vault, and the page could not offer the step again.
   */
  private async orRemove(folder: string, step: () => Promise<void>): Promise<void> {
    const existed = existsSync(folder);
    const before = new Set(existed ? readdirSync(folder) : []);
    try {
      await step();
    } catch (error) {
      // Only after a git step: a refusal of a folder that holds files means that the files are someone else's.
      if (isEvaError(error, "git_failed")) removeNewEntries(folder, before, existed);
      throw error;
    }
  }

  /** Only the machine's file, as `eva setup` saves it: a merge with defaults would write over the vault's settings. */
  private saveFolder(folder: string): void {
    saveConfig(this.options.paths, { ...loadConfig(this.options.paths), vaultPath: folder });
  }

  /**
   * The answer language, and the time zone and the formats of the browser where they are empty
   * (#770). A problem is a sentence for the page: it must not stop the new vault.
   */
  private saveSettings(answers: NewVaultAnswers): string | null {
    try {
      saveNewVaultSettings(
        this.options.paths,
        answers.language.trim() || "English",
        localFormats(answers.locale, answers.timeZone),
      );
      return null;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return `The vault is ready, but Eva could not save the answer language and the formats: ${reason} Set them in Settings, under Personalize.`;
    }
  }

  private token(): string {
    const token = this.options.githubToken();
    if (token === undefined) throw new EvaError("github_failed", noToken);
    return token;
  }

  private api(): { baseUrl?: string } {
    return this.options.githubApiBaseUrl === undefined ? {} : { baseUrl: this.options.githubApiBaseUrl };
  }
}

/** An address as it is, or `you/vault` as a GitHub address. Never a bare word: git reads it as a folder here. */
function vaultAddress(answer: string): string {
  const text = answer.trim();
  if (isAddress(text)) return text;
  const name = text.replace(/\.git$/, "");
  if (/^[\w.-]+\/[\w.-]+$/.test(name)) return `https://github.com/${name}.git`;
  throw new EvaError(
    "config_invalid",
    `Eva cannot read "${text}". Pick a repository, or type a name such as you/vault.`,
  );
}

/** Removes the entries that a failed step added. A failed removal must not hide the step's own error. */
function removeNewEntries(folder: string, before: ReadonlySet<string>, existed: boolean): void {
  try {
    for (const entry of readdirSync(folder)) {
      // On Windows, git's read-only object files and a closing git child can need a retry.
      if (!before.has(entry)) rmSync(join(folder, entry), { recursive: true, force: true, maxRetries: 3 });
    }
    // rmdirSync removes only an empty folder, so a file that came meanwhile keeps it.
    if (!existed) rmdirSync(folder);
  } catch {
    // The page shows the git error; the next try names the files that stay in the folder.
  }
}

/** An address without its login part: a password of another service has no shape that the redactor knows. */
function withoutLogin(text: string): string {
  return text.replace(/\/\/[^/@\s]*@/g, "//");
}
