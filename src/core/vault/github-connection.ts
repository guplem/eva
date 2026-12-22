import type { EnvironmentMap } from "../../shared/environment.ts";
import type { Logger } from "../../shared/logger.ts";
import type { ProcessRunner } from "../../shared/process-runner.ts";
import { findGh, ghTooOld, installGh } from "../engine-install/engine-install.ts";
import type { VoiceInstallInputs } from "../engine-install/voice-install.ts";
import { refreshGitHubAccount, saveGitHubAccount } from "../instance/commit-identity.ts";
import { engineFolders, type HomePaths } from "../settings/home.ts";
import type { LiveSettings } from "../settings/live-settings.ts";
import { GitHubBrowserLogin, type DeviceLogin } from "./github-browser-login.ts";
import { logInGitHubCli, logOutGitHubCli } from "./github-cli-login.ts";
import { githubClientId, githubDeviceLogin } from "./github-login.ts";

export interface GitHubConnectionOptions {
  readonly paths: HomePaths;
  readonly live: LiveSettings;
  readonly runner: ProcessRunner;
  /** The environment Eva started with. Child processes only get its allowlisted part. */
  readonly processEnvironment: EnvironmentMap;
  readonly installInputs: () => VoiceInstallInputs;
  /** Saves the token of the browser login, as a pasted one. The save then calls `tokenSaved`. */
  readonly saveToken: (token: string) => Promise<unknown>;
  /** The browser login of the page. Default: the device flow with Eva's OAuth App. Null: none. */
  readonly browserLogin?: DeviceLogin | null;
  /** The GitHub API; a test points it at a fake server. */
  readonly apiBaseUrl?: string;
  readonly now: () => Date;
  readonly redact: (text: string) => string;
  readonly logger?: Logger;
}

/**
 * The person's GitHub account: its login from the page, the account that signs the commits, and the login of the
 * agents' gh.
 */
export class GitHubConnection {
  private readonly options: GitHubConnectionOptions;
  private readonly githubLogin: GitHubBrowserLogin;
  /** The gh logins and logouts, one after the other. */
  private githubCliChanges: Promise<void>;

  constructor(options: GitHubConnectionOptions) {
    this.options = options;
    this.githubCliChanges = Promise.resolve();
    this.githubLogin = new GitHubBrowserLogin({
      login: options.browserLogin === undefined ? defaultGitHubLogin(options.now) : options.browserLogin,
      sleep: (ms) => Bun.sleep(ms),
      save: async (token) => {
        await options.saveToken(token);
      },
    });
  }

  /** Starts the GitHub browser login, or gives the code of the login that waits. */
  startLogin(): Promise<{ code: string; url: string }> {
    return this.githubLogin.start();
  }

  /** Waits until the person confirms the code and the token is saved. Git reads it at start. */
  async finishLogin(): Promise<{ restartNeeded: true }> {
    await this.githubLogin.finish();
    return { restartNeeded: true };
  }

  /** Ends the login that waits, if any. */
  stop(): void {
    this.githubLogin.stop();
  }

  /**
   * Follows a save or a removal of the GitHub token: it reads the account of the token, or removes the record, and then
   * logs the agents' gh in or out. `before` is the token before the save.
   */
  async tokenSaved(before: string | undefined): Promise<void> {
    const token = this.options.live.secrets.githubToken;
    if (token === undefined) saveGitHubAccount(this.options.paths, null);
    else if (!(await this.refreshAccount(token, token !== before)))
      this.options.logger?.log("warn", "Eva could not read the GitHub account, so commits keep git's own name.");
    await this.updateCli(token);
  }

  /**
   * Logs the agents' gh in with the saved token, or out when none is saved. One change runs at a
   * time, and only the token that is still saved reaches gh: a quick second save wins. The vault
   * works with the token alone, so a gh problem never fails the save. The GitHub step shows it.
   */
  private updateCli(token: string | undefined): Promise<void> {
    const run = async (): Promise<void> => {
      if (this.options.live.secrets.githubToken !== token) return;
      const gh = {
        ghFolder: engineFolders(this.options.paths).gh,
        runner: this.options.runner,
        environment: this.options.processEnvironment,
      };
      const problem =
        token === undefined
          ? logOutGitHubCli(gh.ghFolder)
          : ((await this.ghReadyForLogin()) ?? (await logInGitHubCli({ ...gh, token })));
      if (problem !== null)
        this.options.logger?.log(
          "warn",
          `Eva could not log ${token === undefined ? "out" : "in"} the agents' gh. ${this.options.redact(problem)}`,
        );
    };
    // A change that failed must not stop the ones after it.
    const next = this.githubCliChanges.then(run, run);
    this.githubCliChanges = next.catch(() => undefined);
    return next;
  }

  /**
   * A machine with no gh, or one too old for the login, gets the latest one first. So the person
   * fixes a missing gh from the phone with one press of Log in. Returns why it failed, or null.
   */
  private async ghReadyForLogin(): Promise<string | null> {
    const inputs = this.options.installInputs();
    const found = await findGh(inputs);
    if (found !== null && !ghTooOld(found.version)) return null;
    try {
      await installGh(inputs);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  /** The account gives the commit name and email from the next start on. */
  refreshAccount(token: string, replacesToken = false): Promise<boolean> {
    return refreshGitHubAccount(this.options.paths, token, {
      ...(this.options.apiBaseUrl === undefined ? {} : { baseUrl: this.options.apiBaseUrl }),
      replacesToken,
      isCurrent: () => this.options.live.secrets.githubToken === token,
    });
  }
}

/** The device flow of `eva setup`, with Eva's OAuth App, or null while she has none. */
function defaultGitHubLogin(now: () => Date): DeviceLogin | null {
  const clientId = githubClientId;
  if (clientId === null) return null;
  return (show, sleep) => githubDeviceLogin({ clientId, show, sleep, clock: { now } });
}
