import { existsSync } from "node:fs";
import type { ClaudeProvider } from "../../shared/claude-provider.ts";
import type { EngineName } from "../../shared/engine-port.ts";
import type { ProcessRunner } from "../../shared/process-runner.ts";
import type { CheckName } from "../checks.ts";
import { gitEnvironment, type InstanceFacts } from "../instance/child-environments.ts";
import { commitIdentity } from "../instance/commit-identity.ts";
import type { RemoteAccess } from "../remote-access/remote-access.ts";
import { engineFolders, loadConfig, type EvaConfig, type EvaSecrets } from "../settings/home.ts";
import { pageSecretNames, type LiveSettings, type SetupState } from "../settings/live-settings.ts";
import { withMachineDefaults } from "../settings/machine-defaults.ts";
import type { GitHubRepository } from "../vault/github-repositories.ts";
import { holdsFiles } from "../vault/vault-presence.ts";
import { VaultSetup, type NewVaultAnswers, type VaultSetupResult } from "../vault/vault-setup.ts";
import { claudeCodeLoggedIn, githubCliAccount, piLoginState } from "./logins.ts";
import { chatBlocker, setupProgress, type ChatBlocker, type CheckRecord, type ProgressStep } from "./progress.ts";

/** The Setup section: the settings' state, and the progress list. */
export interface EvaSetupState extends SetupState {
  readonly progress: readonly ProgressStep[];
  /** True when the files hold a token or a vault folder that Eva does not use yet, such as one that `eva setup` saved. */
  readonly restartNeeded: boolean;
  /** True for a new vault with a commit and no remote: the vault step offers its push. */
  readonly vaultNeedsPush: boolean;
  /** The engines whose program the page installed since the start. They run after a restart. */
  readonly installedEngines: readonly EngineName[];
  /** True when a Google account is set but no chat can run uv, which starts the Google tools. */
  readonly uvMissing: boolean;
}

export interface SetupOptions {
  /** The settings at the start. */
  readonly startConfig: EvaConfig;
  /** The secrets at the start. */
  readonly startSecrets: EvaSecrets;
  readonly live: LiveSettings;
  readonly facts: InstanceFacts;
  readonly runner: ProcessRunner;
  /** The engines that run since the start. */
  readonly engineNames: readonly EngineName[];
  /** The engines whose program the page installed since the start. */
  readonly newEngines: () => EngineName[];
  /** Whether a chat can run uv. */
  readonly uvRuns: () => Promise<boolean>;
  /** The state of phone access. Null: it is off. */
  readonly remoteAccess: () => RemoteAccess | null;
  /** How many devices have a login. */
  readonly deviceCount: () => number;
  /** The last result of each Test since the start. */
  readonly checkResults: () => ReadonlyMap<CheckName, CheckRecord>;
  readonly redact: (text: string) => string;
  /** The GitHub API; a test points it at a fake server. */
  readonly githubApiBaseUrl?: string;
}

/** The Setup section of the page: what the setup still needs, and the vault step. */
export class Setup {
  private readonly options: SetupOptions;
  private readonly vaultSetup: VaultSetup;

  constructor(options: SetupOptions) {
    this.options = options;
    this.vaultSetup = new VaultSetup({
      paths: options.facts.paths,
      runner: options.runner,
      savedVaultPath: () => this.savedVaultPath(),
      // From the files, so a token that the page or `eva setup` saved since the start works at once,
      // and a new vault's first commit carries that token's account.
      gitEnvironment: () => {
        const saved = this.options.live.saved();
        const identity = commitIdentity(options.facts.paths, saved.config);
        return gitEnvironment({ ...this.options.facts, commitIdentity: identity }, saved.secrets);
      },
      githubToken: () => this.options.live.saved().secrets.githubToken,
      ...(options.githubApiBaseUrl === undefined ? {} : { githubApiBaseUrl: options.githubApiBaseUrl }),
    });
  }

  /** The Setup section now: the saved state, the progress list, and what waits for a restart. */
  async state(): Promise<EvaSetupState> {
    const { secrets: saved, config: savedConfig } = this.options.live.saved();
    // The engines, git and Telegram read the tokens at start, so a token saved since then waits for a restart.
    // The engines read the Claude Code provider at start too.
    // The vault folder too: sync, Eva's work and the Assistant read it at start.
    // An engine program that the page installed starts with the next Eva.
    const restartNeeded =
      pageSecretNames.some((name) => saved[name] !== this.options.startSecrets[name]) ||
      JSON.stringify(savedConfig.engines.claudeCode.provider) !==
        JSON.stringify(this.options.startConfig.engines.claudeCode.provider) ||
      this.savedVaultPath() !== this.options.startConfig.vaultPath ||
      this.options.newEngines().length > 0;
    const google = this.options.live.saved().config.google.email !== null;
    return {
      ...(await this.options.live.setupState()),
      installedEngines: this.options.newEngines(),
      progress: this.progress(),
      restartNeeded,
      vaultNeedsPush: await this.vaultSetup.needsPush(),
      // Only a Google account needs uv, so Eva asks for it only then.
      uvMissing: google && !(await this.options.uvRuns()),
    };
  }

  /** The person's GitHub repositories, for the vault step; see `VaultSetup`. */
  repositories(): Promise<GitHubRepository[]> {
    return this.vaultSetup.repositories();
  }

  /** Clones the vault that the person picked on the page; a restart starts to use it. */
  async cloneVault(repository: string): Promise<VaultSetupResult> {
    return this.redactSetup(await this.vaultSetup.clone(repository));
  }

  /** Starts a new vault from the template, and pushes it to a new private repository. */
  async createVault(answers: NewVaultAnswers): Promise<VaultSetupResult> {
    return this.redactSetup(await this.vaultSetup.create(answers));
  }

  /** Pushes a new local vault to a new private repository, or to an empty one. */
  async pushVault(repository: string): Promise<VaultSetupResult> {
    return this.redactSetup(await this.vaultSetup.push(repository));
  }

  /** A result is no error, so it skips the API's redaction; git's text may name a typed address with a token. */
  private redactSetup(result: VaultSetupResult): VaultSetupResult {
    const redact = (text: string | null): string | null => (text === null ? null : this.options.redact(text));
    return {
      folder: result.folder,
      repository: redact(result.repository),
      problem: redact(result.problem),
      // Paths of the vault, with no secret in them (#1183).
      ...(result.missingPlaces === undefined ? {} : { missingPlaces: result.missingPlaces }),
    };
  }

  /**
   * The vault folder in `config.json` now, with the machine default. It skips the vault's own
   * settings file: a broken one there must not hide a vault that the page just cloned.
   */
  private savedVaultPath(): string | null {
    const paths = this.options.facts.paths;
    if (!existsSync(paths.config)) return this.options.live.config.vaultPath;
    try {
      return withMachineDefaults(loadConfig(paths), { homeRoot: paths.root, exists: existsSync }).vaultPath;
    } catch {
      return this.options.live.config.vaultPath;
    }
  }

  /** Each setup step, from the files as they are now: `eva setup` may have saved a step meanwhile. */
  progress(): ProgressStep[] {
    const { config, secrets } = this.options.live.saved();
    return this.progressWith(secrets, config.engines.claudeCode.provider, this.options.newEngines());
  }

  /**
   * The step that stops every chat. The engines read the Claude token at start, so the running
   * login decides. A token that only the files hold, or a new engine program, needs a restart first.
   */
  chatBlocker(progress: readonly ProgressStep[]): ChatBlocker | null {
    // The running engines got their provider at start too.
    const running = chatBlocker(
      this.progressWith(this.options.startSecrets, this.options.startConfig.engines.claudeCode.provider, []),
    );
    if (running !== "engine") return running;
    return chatBlocker(progress) === "engine" ? "engine" : "restart";
  }

  private progressWith(
    secrets: EvaSecrets,
    provider: ClaudeProvider | null,
    newEngines: readonly EngineName[],
  ): ProgressStep[] {
    const { config } = this.options.live.saved();
    const secretsSet = {
      claudeOauthToken: secrets.claudeOauthToken !== undefined,
      githubToken: secrets.githubToken !== undefined,
      telegramBotToken: secrets.telegramBotToken !== undefined,
    };
    const vaultPath = this.savedVaultPath();
    // A saved but empty folder holds no vault yet, as after a failed clone: the step offers it again.
    const vaultReady = vaultPath !== null && holdsFiles(vaultPath);
    const folders = engineFolders(this.options.facts.paths);
    const found = new Set([...this.options.engineNames, ...newEngines]);
    const loggedIn = {
      "claude-code": claudeCodeLoggedIn(secrets, provider, folders.claude),
      pi: piLoginState(folders.piAgent) === "ok",
    };
    return setupProgress({
      engines: (["claude-code", "pi"] as const).map((name) => ({
        name,
        found: found.has(name),
        loggedIn: loggedIn[name],
      })),
      defaultEngine: config.engines.default,
      vaultPath: vaultReady ? vaultPath : null,
      githubToken: secretsSet.githubToken,
      githubCli: githubCliAccount(folders.gh) !== null,
      remoteAccess: this.options.remoteAccess(),
      devices: this.options.deviceCount(),
      telegram: {
        token: secretsSet.telegramBotToken,
        paired: config.telegram.allowedChatId !== null,
        dismissed: config.telegram.setupDismissed,
      },
      google: config.google.email !== null,
      checks: Object.fromEntries(this.options.checkResults()),
    });
  }
}
