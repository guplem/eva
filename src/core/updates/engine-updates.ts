import type { InBackground } from "../../shared/background.ts";
import type { Logger } from "../../shared/logger.ts";
import type { ProcessRunner } from "../../shared/process-runner.ts";
import type { AlertCenter } from "../alerts/alert-center.ts";
import { engineUpdateProblem } from "../alerts/problem-rules.ts";
import { EngineUpdater, type EngineUpdatePhase, type EngineUpdateStatus } from "./engine-update.ts";

export interface EngineUpdatesOptions {
  /** The claude program. Null: no engine update. */
  readonly executable: string | null;
  readonly runner: ProcessRunner;
  readonly environment: Readonly<Record<string, string>>;
  /** True when no work runs that the update would break, such as a turn. */
  readonly isIdle: () => boolean;
  readonly now: () => Date;
  readonly alerts: AlertCenter;
  readonly redact: (text: string) => string;
  readonly inBackground: InBackground;
  readonly logger?: Logger;
}

/** The update of Claude Code as the person sees it: the status, the start of the update and its alert. */
export class EngineUpdates {
  private readonly options: EngineUpdatesOptions;
  /** Null when no claude program was found. */
  private readonly engineUpdater: EngineUpdater | null;

  constructor(options: EngineUpdatesOptions) {
    this.options = options;
    this.engineUpdater =
      options.executable === null
        ? null
        : new EngineUpdater({
            executable: options.executable,
            runner: options.runner,
            environment: options.environment,
            isIdle: options.isIdle,
            now: options.now,
            ...(options.logger === undefined ? {} : { logger: options.logger }),
          });
  }

  /** What the update does now, or null when no claude program was found. */
  get phase(): EngineUpdatePhase | null {
    return this.engineUpdater?.status().phase ?? null;
  }

  status(): EngineUpdateStatus | null {
    if (this.engineUpdater === null) return null;
    const status = this.engineUpdater.status();
    if (status.last === null) return status;
    // The detail is the output of `claude update`, which a page shows.
    const detail = status.last.detail === null ? null : this.options.redact(status.last.detail);
    return { ...status, last: { ...status.last, detail } };
  }

  /**
   * Starts `claude update` as soon as no chat runs a turn, and answers at once: the update can
   * outlast an HTTP request. Null when no claude program was found.
   */
  updateNow(): EngineUpdateStatus | null {
    const updater = this.engineUpdater;
    if (updater === null) return null;
    this.run(() => updater.updateNow());
    return this.status();
  }

  /** Called from Eva's background tick: runs an update that waits. */
  tick(): void {
    const updater = this.engineUpdater;
    if (updater !== null) this.run(() => updater.tick());
  }

  /**
   * Runs one step of the engine update apart, then reports its result, so a failure reaches the
   * phone also when the page has stopped asking.
   */
  private run(step: () => Promise<unknown>): void {
    const previous = this.engineUpdater?.status().last ?? null;
    this.options.inBackground("The engine update", async () => {
      await step();
      // A step that ran nothing keeps the old result; reporting it again would repeat its alert.
      const last = this.engineUpdater?.status().last ?? null;
      if (last !== null && last !== previous) this.options.alerts.report("engine_update", engineUpdateProblem(last));
    });
  }
}
