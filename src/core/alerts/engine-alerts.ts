import { claudeProviderVariables } from "../../shared/claude-provider.ts";
import type { EngineName } from "../../shared/engine-port.ts";
import type { SessionEvent } from "../../shared/events.ts";
import type { EvaConfig, EvaSecrets } from "../settings/home.ts";
import type { SessionRecord } from "../sessions/session-store.ts";
import type { AlertCenter } from "./alert-center.ts";
import { engineLoginProblem, engineMissingProblem, engineRestartProblem } from "./problem-rules.ts";

export interface EngineAlertsOptions {
  readonly alerts: AlertCenter;
  readonly sessions: { list(): readonly Pick<SessionRecord, "id" | "engine">[] };
  /** The settings at the start, as the running engines got them. */
  readonly startEngines: EvaConfig["engines"];
  readonly startSecrets: EvaSecrets;
  /** The names of the engines that Eva loaded at the start. */
  readonly engineNames: readonly EngineName[];
  /** Finds the program of an engine that Eva did not load, or null. */
  readonly locateEngine?: (engine: EngineName) => string | null;
  readonly platform: NodeJS.Platform;
}

/** The alerts about the engines: a login that fails, and a default engine with no program. */
export class EngineAlerts {
  private readonly options: EngineAlertsOptions;

  constructor(options: EngineAlertsOptions) {
    this.options = options;
  }

  /**
   * Raises an alert while the default engine has no program, so a failed chat has a reason on the
   * phone. Call it after the Telegram bot starts. Chats read the engines at start, so the start value counts.
   */
  noticeDefault(): void {
    const engine = this.options.startEngines.default;
    const state = this.options.engineNames.includes(engine)
      ? "loaded"
      : (this.options.locateEngine?.(engine) ?? null) === null
        ? "missing"
        : "installed";
    this.options.alerts.report("default_engine", engineMissingProblem(engine, state, this.options.platform));
    this.options.alerts.report("default_engine_restart", engineRestartProblem(engine, state));
  }

  /** A turn end of an engine tells whether its login works. Another failure says nothing about it. */
  reportLogin(event: Extract<SessionEvent, { kind: "turn_failed" | "turn_finished" }>): void {
    if (event.kind === "turn_failed" && event.loginExpired !== true) return;
    // A chat that was deleted meanwhile no longer names its engine.
    const engine = this.options.sessions.list().find((session) => session.id === event.sessionId)?.engine;
    if (engine === undefined) return;
    // The running engines got their provider at start.
    const providerInUse =
      engine === "claude-code" &&
      claudeProviderVariables(
        this.options.startEngines.claudeCode.provider,
        this.options.startSecrets.claudeProviderKey,
      ) !== null;
    this.options.alerts.report(
      `engine_login:${engine}`,
      event.kind === "turn_failed" ? engineLoginProblem(engine, providerInUse) : null,
    );
  }
}
