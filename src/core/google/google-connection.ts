import type { McpServerSpec } from "../../shared/engine-port.ts";
import { baseEnvironmentAllowlist, buildChildEnvironment, type EnvironmentMap } from "../../shared/environment.ts";
import { EvaError } from "../../shared/errors.ts";
import type { EvaConfig, EvaSecrets, HomePaths } from "../settings/home.ts";
import type { LiveSettings } from "../settings/live-settings.ts";
import { googleClientIdProblem } from "./google-client.ts";
import type { GoogleDriveInputs } from "./google-drive.ts";
import { GoogleLogin, googleCredentialsFolder } from "./google-login.ts";
import { googleMcpServer } from "./google-mcp.ts";
import { googleScopes } from "./google-scopes.ts";
import { googleStep } from "./google-steps.ts";

export interface GoogleConnectionOptions {
  readonly paths: HomePaths;
  /** The Google settings at the start, which the chats keep until a restart. */
  readonly startGoogle: EvaConfig["google"];
  /** The secrets at the start. */
  readonly startSecrets: EvaSecrets;
  readonly vaultPath: string | null;
  /** The environment Eva started with. Child processes only get its allowlisted part. */
  readonly processEnvironment: EnvironmentMap;
  readonly live: LiveSettings;
  readonly now: () => Date;
  /** Google's address; a test points it at a fake server. */
  readonly baseUrl?: string;
}

/**
 * The person's Google account: its login from the page, the inputs of Eva's own calls to Google, and the Google tools
 * of the Assistant chats.
 */
export class GoogleConnection {
  private readonly options: GoogleConnectionOptions;
  private readonly googleLogin: GoogleLogin;

  constructor(options: GoogleConnectionOptions) {
    this.options = options;
    this.googleLogin = new GoogleLogin({
      credentialsFolder: googleCredentialsFolder(options.paths),
      now: options.now,
      ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
    });
  }

  /** The address of Google's consent page, for the scopes of the saved Google settings. */
  startLogin(): { url: string } {
    const client = this.client();
    if (client === null)
      throw new EvaError(
        "google_failed",
        `Save the OAuth client id and secret first (step ${String(googleStep.client)}).`,
      );
    // Google refuses a wrong client id on its own page, where Eva never sees why (#323).
    const idProblem = googleClientIdProblem(client.clientId);
    if (idProblem !== null) throw new EvaError("google_failed", idProblem);
    return this.googleLogin.start(client.clientId, googleScopes(this.options.live.config.google));
  }

  /**
   * Finishes the Google login with the address that the person pasted. The login decides the
   * account, so `google.email` follows it: `workspace-mcp` reads only the login of that email.
   */
  async finishLogin(pasted: string): Promise<{ email: string; restartNeeded: boolean }> {
    const client = this.client();
    if (client === null)
      throw new EvaError(
        "google_failed",
        `Save the OAuth client id and secret first (step ${String(googleStep.client)}).`,
      );
    const { email } = await this.googleLogin.finish(pasted, client);
    if (this.options.live.config.google.email !== email) this.options.live.update({ google: { email } });
    return { email, restartNeeded: this.restartNeeded() };
  }

  /**
   * Deletes the saved Google login and clears the account. The OAuth client stays, so a new
   * login needs no new setup. Chats got the account at start, so they keep it until a restart.
   */
  async logOut(): Promise<{ restartNeeded: boolean }> {
    const email = this.options.live.config.google.email;
    if (email !== null) {
      await this.googleLogin.forget(email);
      this.options.live.update({ google: { email: null } });
    }
    return { restartNeeded: this.restartNeeded() };
  }

  /** What a call to Google needs. Read it at each call, so a change of the login or of the settings applies at once. */
  inputs(): GoogleDriveInputs {
    return {
      config: this.options.live.config.google,
      client: this.client(),
      credentialsFolder: googleCredentialsFolder(this.options.paths),
      ...(this.options.baseUrl === undefined ? {} : { baseUrl: this.options.baseUrl }),
    };
  }

  /**
   * True when the saved Google settings differ from the ones that chats got at start.
   * `workspace-mcp` reads the login file at each call, but its flags and account come from the start.
   */
  restartNeeded(): boolean {
    const started = this.server(this.options.startGoogle, this.options.startSecrets);
    const saved = this.server(this.options.live.config.google, this.options.live.secrets);
    return JSON.stringify(started) !== JSON.stringify(saved);
  }

  /** The Google tools of the Assistant chats, from the settings of the start. */
  mcpServers(): Record<string, McpServerSpec> {
    const google = this.server(this.options.startGoogle, this.options.startSecrets);
    return google === null ? {} : { google };
  }

  private client(): { clientId: string; clientSecret: string } | null {
    const { googleOauthClientId, googleOauthClientSecret } = this.options.live.secrets;
    return googleOauthClientId === undefined || googleOauthClientSecret === undefined
      ? null
      : { clientId: googleOauthClientId, clientSecret: googleOauthClientSecret };
  }

  private server(config: EvaConfig["google"], secrets: EvaSecrets): McpServerSpec | null {
    return googleMcpServer({
      config,
      secrets,
      credentialsFolder: googleCredentialsFolder(this.options.paths),
      // Use the start value, so that a change of the vault path waits for a restart, as the chats do.
      vaultPath: this.options.vaultPath,
      // The agent's engine starts this server, so it gets no GitHub token (lesson 96).
      environment: buildChildEnvironment(this.options.processEnvironment, baseEnvironmentAllowlist),
    });
  }
}
