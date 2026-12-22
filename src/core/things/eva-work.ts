import { EvaError } from "../../shared/errors.ts";
import type { Logger } from "../../shared/logger.ts";
import type { AlertCenter } from "../alerts/alert-center.ts";
import { evaWorkProblem } from "../alerts/problem-rules.ts";
import { upgradeIsOpen } from "../vault/vault-structure.ts";
import { EvaWorkRunner, type EvaWorkListener, type ScheduledChatStarter } from "./eva-work-runner.ts";
import type { ThingsService } from "./things-service.ts";

export interface EvaWorkOptions {
  readonly vaultPath: string | null;
  /** Eva's own Things. Null with no vault. */
  readonly things: ThingsService | null;
  readonly chats: ScheduledChatStarter;
  readonly now: () => Date;
  /** Read at each call: the hub can move while Eva runs. */
  readonly isHub: () => boolean;
  /** Runs the work in the sync queue of the vault. */
  readonly exclusive: <Result>(work: () => Result) => Promise<Result>;
  /** Read at each tick, so a change of the setting applies at once. */
  readonly intervalMinutes: () => number;
  /** The calendar pass of the person's Things, which each round runs first. */
  readonly calendarPass: () => Promise<void>;
  readonly alerts: AlertCenter;
  readonly logger?: Logger;
}

/**
 * Joins the runner of Eva's work (#1415) to the vault lock, the vault upgrade and the alerts.
 * `EvaWorkRunner` runs the rounds.
 */
export class EvaWork {
  private readonly options: EvaWorkOptions;
  /** Null with no vault. */
  private readonly runner: EvaWorkRunner | null;

  constructor(options: EvaWorkOptions) {
    this.options = options;
    const { vaultPath, things } = options;
    this.runner =
      vaultPath === null || things === null
        ? null
        : new EvaWorkRunner({
            things,
            chats: options.chats,
            clock: { now: options.now },
            isHub: options.isHub,
            // A vault upgrade owns the vault until it ends.
            enabled: () => !upgradeIsOpen(vaultPath),
            write: (work) => this.write(vaultPath, work),
            intervalMinutes: options.intervalMinutes,
            calendarPass: options.calendarPass,
            report: (thingId, name, failure) => {
              options.alerts.report(`eva_work:${thingId}`, failure === null ? null : evaWorkProblem(name, failure));
            },
            ...(options.logger === undefined ? {} : { logger: options.logger }),
          });
  }

  /** False with no vault: then no round ever runs. */
  get active(): boolean {
    return this.runner !== null;
  }

  /** Runs a round when the interval passed. */
  tick(): Promise<void> {
    return this.runner?.tick() ?? Promise.resolve();
  }

  /** True while a Thing of Eva runs. */
  isRunningThing(): boolean {
    return this.runner?.isRunningThing() === true;
  }

  /**
   * Hears each run of Eva's work (#1417): a front end opens the place of a Thing when it starts, and shows the answer
   * when it ends with something to tell. Returns the function that stops it.
   */
  onRun(listener: EvaWorkListener): () => void {
    return this.runner?.subscribe(listener) ?? ((): void => undefined);
  }

  /**
   * Runs a write of Eva's work under the vault lock (#1415). A vault upgrade can open during a round: the write then
   * throws, and the Thing waits for the next round.
   */
  private write<Result>(vaultPath: string, work: () => Result): Promise<Result> {
    return this.options.exclusive(() => {
      if (upgradeIsOpen(vaultPath)) throw new EvaError("thing_busy", "A vault upgrade runs now.");
      return work();
    });
  }
}
