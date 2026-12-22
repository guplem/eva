import type { EnginePort } from "../../shared/engine-port.ts";
import type { ProcessRunner } from "../../shared/process-runner.ts";
import { runCheck, type CheckName, type CheckResult } from "../checks.ts";
import type { GoogleDriveInputs } from "../google/google-drive.ts";
import { engineEnvironment, gitEnvironment, type InstanceFacts } from "../instance/child-environments.ts";
import { loadGitHubAccount } from "../instance/commit-identity.ts";
import type { HomePaths } from "../settings/home.ts";
import type { LiveSettings } from "../settings/live-settings.ts";
import type { CheckRecord } from "./progress.ts";

export interface ConnectionChecksOptions {
  readonly vaultPath: string | null;
  readonly facts: InstanceFacts;
  readonly engines: readonly EnginePort[];
  readonly runner: ProcessRunner;
  readonly live: LiveSettings;
  readonly paths: HomePaths;
  readonly redact: (text: string) => string;
  readonly now: () => Date;
  readonly googleInputs: () => GoogleDriveInputs;
  /** True when the saved Google settings differ from the ones that chats got at start. */
  readonly googleRestartNeeded: () => boolean;
  /** Reads and saves the account of the token. */
  readonly refreshGitHubAccount: (token: string) => Promise<boolean>;
  /** The GitHub API; a test points it at a fake server. */
  readonly githubApiBaseUrl?: string;
}

/** The Test buttons of the page, with their last results. */
export class ConnectionChecks {
  private readonly options: ConnectionChecksOptions;
  /** The last result of each Test since the start. A restart clears them: the tokens may have changed. */
  private readonly checkResults: Map<CheckName, CheckRecord>;

  constructor(options: ConnectionChecksOptions) {
    this.options = options;
    this.checkResults = new Map();
  }

  /** Runs one Test, and keeps its result for the setup progress. */
  async run(name: CheckName): Promise<CheckResult> {
    const secrets = this.options.live.secrets;
    const result = await runCheck(name, {
      vaultPath: this.options.vaultPath,
      runner: this.options.runner,
      environment: gitEnvironment(this.options.facts, secrets),
      engines: this.options.engines,
      // A real turn needs the engine's login, as a chat has it; never the GitHub token (lesson 96).
      engineEnvironment: engineEnvironment(
        this.options.facts,
        secrets,
        this.options.live.config.engines.claudeCode.provider,
      ),
      model: this.options.live.config.engines.defaultModel,
      redact: (text) => this.options.redact(text),
      telegramToken: secrets.telegramBotToken ?? null,
      githubToken: secrets.githubToken ?? null,
      ...(this.options.githubApiBaseUrl === undefined ? {} : { githubBaseUrl: this.options.githubApiBaseUrl }),
      google: { ...this.options.googleInputs(), readServices: true },
    });
    // A token from before Eva kept the account has no record, and Eva never reads it at start. The read
    // checks the token itself: the Test can fail on the agents' gh alone (#244).
    const token = secrets.githubToken;
    if (name === "github" && token !== undefined && loadGitHubAccount(this.options.paths) === null)
      await this.options.refreshGitHubAccount(token);
    // The Test reads the saved settings, but chats keep the Google settings of the start.
    const shown =
      name === "google" && result.ok && this.options.googleRestartNeeded()
        ? { ok: true, detail: `${result.detail} Press Restart Eva so that chats use these Google settings.` }
        : result;
    this.checkResults.set(name, { ...shown, at: this.options.now().toISOString() });
    return shown;
  }

  /** The last result of each Test since the start. */
  results(): ReadonlyMap<CheckName, CheckRecord> {
    return this.checkResults;
  }
}
