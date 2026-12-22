import { EvaError } from "../../shared/errors.ts";
import {
  idlePiLogin,
  type PiLoginMethod,
  type PiLogins,
  type PiLoginState,
  type PiModel,
  type PiProvider,
} from "../../shared/pi-login.ts";
import type { TerminalProcessStarter } from "../../shared/terminal-process.ts";
import type { AlertCenter } from "../alerts/alert-center.ts";
import { engineToolEnvironment, type InstanceFacts } from "../instance/child-environments.ts";
import type { LiveSettings } from "../settings/live-settings.ts";
import { ClaudeLogin } from "./claude-login.ts";

export interface EngineLoginsOptions {
  /** Null: no pi login from the page. */
  readonly piLogin: PiLogins | null;
  /** Starts a program in a pseudo-terminal, for the Claude login. */
  readonly startTerminal: TerminalProcessStarter;
  /** The claude program now, or null: an install since the start counts. */
  readonly claudeProgram: () => string | null;
  readonly facts: InstanceFacts;
  readonly live: LiveSettings;
  readonly alerts: AlertCenter;
  readonly redact: (text: string) => string;
}

/** The logins of the engines from the page: Claude's, and the ones of pi's providers. */
export class EngineLogins {
  private readonly options: EngineLoginsOptions;
  private readonly claudeLogin: ClaudeLogin;

  constructor(options: EngineLoginsOptions) {
    this.options = options;
    this.claudeLogin = new ClaudeLogin({
      start: options.startTerminal,
      program: options.claudeProgram,
      cwd: options.facts.paths.root,
      environment: () => engineToolEnvironment(options.facts),
    });
  }

  /** The address of Claude's login page, from `claude setup-token`. */
  startClaude(): Promise<{ url: string }> {
    return this.claudeLogin.start();
  }

  /**
   * Types the code from Claude's page and saves the token, the same as a pasted token. The
   * engines read the token at start, so it needs a restart.
   */
  async finishClaude(code: string): Promise<{ restartNeeded: true }> {
    const { token } = await this.claudeLogin.finish(code);
    return { restartNeeded: this.options.live.saveSecret("claudeOauthToken", token).restartNeeded };
  }

  /** Ends the Claude login and the pi login that run, if any. */
  stop(): void {
    this.claudeLogin.stop();
    this.stopPi();
  }

  /** pi's providers that the page can log in to, with their login state (#811). */
  piProviders(): Promise<PiProvider[]> {
    return this.piLogins().providers(this.piLoginPlace());
  }

  /** Starts pi's login of one provider. pi reads its logins at each turn, so a login needs no restart. */
  async startPi(provider: string, method: PiLoginMethod): Promise<PiLoginState> {
    return this.afterPiLogin(await this.piLogins().start(this.piLoginPlace(), provider, method));
  }

  /** Passes the person's answer to the question of pi's login. */
  async answerPi(text: string): Promise<PiLoginState> {
    return this.afterPiLogin(await this.piLogins().answer(text));
  }

  /** The state of pi's login, which the page reads while the provider confirms a device code. */
  piState(): PiLoginState {
    return this.afterPiLogin(this.options.piLogin?.state() ?? idlePiLogin);
  }

  /** Ends the pi login that runs, if any. */
  stopPi(): void {
    this.options.piLogin?.stop();
  }

  /** The models of pi's logins, for the tier fields of the pi card. */
  piModels(): Promise<PiModel[]> {
    return this.piLogins().models(this.piLoginPlace());
  }

  /** Removes the saved login of one pi provider. */
  async logOutOfPi(provider: string): Promise<void> {
    await this.piLogins().logout(this.piLoginPlace(), provider);
  }

  private piLogins(): PiLogins {
    const logins = this.options.piLogin;
    if (logins === null) throw new EvaError("pi_login_failed", "This Eva cannot run the pi login.");
    return logins;
  }

  private piLoginPlace(): { cwd: string; environment: Record<string, string> } {
    return { cwd: this.options.facts.paths.root, environment: engineToolEnvironment(this.options.facts) };
  }

  /**
   * A login that worked ends the alert of an expired pi login at once, before the next chat. pi's
   * own lines leave the core redacted: a provider's error can repeat the key that it refused.
   */
  private afterPiLogin(state: PiLoginState): PiLoginState {
    if (state.status === "done") this.options.alerts.report("engine_login:pi", null);
    const redact = (text: string | null): string | null => (text === null ? null : this.options.redact(text));
    return { ...state, error: redact(state.error), progress: redact(state.progress) };
  }
}
