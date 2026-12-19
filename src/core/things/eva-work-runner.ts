/**
 * The runner of Eva's work (#1415): plain code that runs Eva's own Things, in `.eva/Things/`, on the engine of the
 * Things. Each round asks the engine for the first Thing of Eva that is ready, runs it, completes it, and asks
 * again until none is ready. A round with nothing to do costs no tokens.
 *
 * A Thing runs as a scheduled prompt does: a fresh chat, named after the Thing, answers the body of its file. The
 * header key `model` picks the model. `[[quiet]]` and `[[done]]` keep their meaning, and `[[done]]` completes the
 * Thing for good. A Thing that fails is not completed and waits for the next round, and the person gets an alert.
 *
 * Each round also runs the calendar pass of the person's Things (#1414), on its own and before the work.
 */
import type { Clock } from "../../shared/clock.ts";
import { isEvaError } from "../../shared/errors.ts";
import { modelAliases } from "../../shared/engine-port.ts";
import type { Logger } from "../../shared/logger.ts";
import { runAnswerMarkers, scheduledRunNote } from "../../shared/scheduled-prompt.ts";
import type { ScheduledChatStarter } from "../schedules/scheduler.ts";
import type { ThingEntry } from "./thing-scan.ts";
import type { ThingsService } from "./things-service.ts";

export interface EvaWorkRunnerOptions {
  /** Eva's own Things: a service with the owner `eva`. */
  readonly things: ThingsService;
  readonly chats: ScheduledChatStarter;
  readonly clock: Clock;
  /** Only the hub runs Eva's work; the hub can move while Eva runs. */
  readonly isHub: () => boolean;
  /** False until #1417: the rounds then run only the calendar pass. */
  readonly enabled: () => boolean;
  /** Read at each tick, so a change of the setting applies at once. */
  readonly intervalMinutes: () => number;
  /** Runs outside the vault lock: each write of the pass waits for it. */
  readonly calendarPass: () => Promise<void>;
  /**
   * Runs a write of the vault, such as a completion, under the vault lock, so a sync step never loses it. It
   * throws when Eva cannot write now: the Thing then waits for the next round.
   */
  readonly write: <Result>(work: () => Result) => Promise<Result>;
  /** The failure of a run of the Thing, or null when it ran. */
  readonly report: (thingId: string, name: string, failure: string | null) => void;
  readonly logger?: Logger;
}

/** A timer can tick a little early. Without this slack, a round of a 1-minute interval would wait another minute. */
const tickSlackMs = 5_000;

interface RunResult {
  readonly failure: string | null;
  readonly done: boolean;
}

export class EvaWorkRunner {
  private readonly options: EvaWorkRunnerOptions;
  private lastRound: number | null;
  private running: boolean;

  constructor(options: EvaWorkRunnerOptions) {
    this.options = options;
    this.lastRound = null;
    this.running = false;
  }

  /** The core calls it each minute. A round runs at the first tick and then once in each interval. */
  async tick(): Promise<void> {
    if (this.running) return;
    const now = this.options.clock.now().getTime();
    const interval = this.options.intervalMinutes() * 60_000 - tickSlackMs;
    // A clock that moved back, such as after a time fix, counts as a passed interval: else the rounds would stop.
    if (this.lastRound !== null && now >= this.lastRound && now - this.lastRound < interval) return;
    this.lastRound = now;
    this.running = true;
    try {
      await this.round();
    } finally {
      this.running = false;
    }
  }

  private async round(): Promise<void> {
    try {
      await this.options.calendarPass();
    } catch (error) {
      // The pass reports its own problems. One that escapes must not stop Eva's work.
      this.options.logger?.log("warn", "The calendar pass of the Things failed.", { reason: errorText(error) });
    }
    // Each Thing runs at most once in a round: one that stays ready after its completion, such as one with no
    // wait, must not run without end. One that failed waits for the next round.
    const ran: string[] = [];
    for (;;) {
      // The runner can be turned off, and the hub can move, while a round runs.
      if (!this.options.enabled() || !this.options.isHub()) return;
      let next: ThingEntry | null;
      try {
        next = this.options.things.nextReady({ avoid: ran });
      } catch (error) {
        // A vault that Eva cannot read now ends the round. The next round tries again.
        this.options.logger?.log("error", "Eva could not find her next work.", { reason: errorText(error) });
        return;
      }
      if (next === null) return;
      // The path first: a Thing that fails before it gets a real id must still leave the round.
      ran.push(next.path);
      await this.runAndComplete(next, ran);
    }
  }

  private async runAndComplete(next: ThingEntry, ran: string[]): Promise<void> {
    const name = next.thing.name ?? next.path;
    let entry: ThingEntry;
    try {
      // A real id, so the alert and the round know the Thing also after a rename.
      entry = await this.options.write(() => this.options.things.withStoredId(next.path));
    } catch (error) {
      this.report(next.thing.id ?? next.path, name, `Eva could not prepare its file: ${errorText(error)}`);
      return;
    }
    const id = entry.thing.id ?? entry.path;
    ran.push(id);
    const result = await this.run(name, id, entry);
    if (result.failure === null) {
      try {
        await this.options.write(() => {
          if (result.done) this.options.things.completeForGood(id);
          else this.options.things.complete(id);
        });
      } catch (error) {
        // A run can delete its own Thing, such as a job that is over. Nothing is left to complete.
        if (!isEvaError(error, "thing_not_found")) {
          this.report(id, name, `It ran, but Eva could not mark it as done: ${errorText(error)}`);
          return;
        }
      }
    }
    this.report(id, name, result.failure);
    // A failure before the Thing had its real id raised the alert under its provisional id.
    const earlier = next.thing.id ?? next.path;
    if (result.failure === null && earlier !== id) this.report(earlier, name, null);
  }

  private async run(name: string, id: string, entry: ThingEntry): Promise<RunResult> {
    const prompt = entry.thing.description?.trim() ?? "";
    if (prompt === "") return { failure: "Its file has no prompt below the header.", done: false };
    let sessionId: string;
    try {
      sessionId = this.options.chats.createChat(name, this.modelOf(id));
    } catch (error) {
      return { failure: errorText(error), done: false };
    }
    const failure = await this.options.chats
      .send(sessionId, `${prompt}\n\n${scheduledRunNote}`)
      .catch((error: unknown) => errorText(error));
    // The run always ends, also when its chat is gone: a held push and "typing" must not wait for good.
    let deliver = true;
    try {
      // A failed run is never quiet and never ends the Thing: the person must learn of it.
      if (failure !== null) return { failure, done: false };
      const answer = this.options.chats.answerOf(sessionId);
      const markers = runAnswerMarkers(answer.text);
      // Someone who wrote during the run waits for its answer.
      deliver = answer.personWrote || !markers.silent;
      return { failure: null, done: markers.done };
    } finally {
      this.options.chats.endRun(sessionId, deliver);
    }
  }

  /** The model of the header key `model`. Any other value gives the default model of new chats. */
  private modelOf(id: string): (typeof modelAliases)[number] | undefined {
    const model = this.options.things.headerData(id, "model");
    return modelAliases.find((alias) => alias === model);
  }

  private report(id: string, name: string, failure: string | null): void {
    if (failure !== null) this.options.logger?.log("error", "A Thing of Eva failed.", { thingId: id, reason: failure });
    try {
      this.options.report(id, name, failure);
    } catch (error) {
      this.options.logger?.log("error", "Eva could not report the run of a Thing.", {
        thingId: id,
        reason: errorText(error),
      });
    }
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
