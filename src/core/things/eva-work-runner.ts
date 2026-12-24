/**
 * The runner of Eva's work (#1415): plain code that runs Eva's own Things, in `.eva/Things/`, on the engine of the
 * Things. Each round asks the engine for the first Thing of Eva that is ready, runs it, completes it, and asks
 * again until none is ready. A round with nothing to do costs no tokens.
 *
 * A run sends the fixed text of the Thing, then its file, then runs the body as a prompt (#1417). The header key
 * `standard` only marks the prompt that ships with Eva and that the body came from, such as the morning briefing.
 * The prompt runs as a scheduled prompt did: a fresh chat, named after the Thing, answers it. The header key `model`
 * picks the model, and `enabled: false` turns the Thing off. `[[quiet]]` and `[[done]]` keep their meaning, and
 * `[[done]]` completes the Thing for good. The completion is written when a run starts. A Thing that fails loses that
 * completion and waits for the next round, and the person gets an alert. A failed run that did nothing leaves no chat.
 *
 * Each round also runs the calendar pass of the person's Things (#1414), on its own and before the work.
 */
import type { Clock } from "../../shared/clock.ts";
import { isEvaError } from "../../shared/errors.ts";
import { modelAliases, type ModelAlias } from "../../shared/engine-port.ts";
import type { Logger } from "../../shared/logger.ts";
import { runAnswerMarkers, scheduledRunNote } from "../../shared/scheduled-prompt.ts";
import { ZonedDate } from "./engine/zoned-date.ts";
import type { ThingEntry } from "./thing-scan.ts";
import type { ThingsService } from "./things-service.ts";

/** What the chat of a run holds at its end. */
export interface RunAnswer {
  readonly text: string;
  readonly personWrote: boolean;
  readonly worked: boolean;
}

/** The chats of the runs of Eva's work. Each run with a prompt gets a fresh chat. */
export interface ScheduledChatStarter {
  /** Without a model, the settings' model for new chats. */
  createChat(name: string, model: ModelAlias | undefined): string;
  /**
   * Resolves when the chat is free again, to the failure reason of its last turn, or null.
   * A failed turn is no rejection: the session manager turns it into an event.
   */
  send(sessionId: string, prompt: string): Promise<string | null>;
  /**
   * The whole answer of the chat's run, and whether the person wrote in the chat during it. `worked`
   * is false when the run wrote no text, used no tool and started no task. A run has a fresh chat, so
   * every turn of the chat belongs to the run.
   */
  answerOf(sessionId: string): RunAnswer;
  /** The run is over. `deliver` false: a run that reaches nobody, so its push goes nowhere and its chat goes. */
  endRun(sessionId: string, deliver: boolean): void;
}

/** What the front ends hear of each run of a Thing of Eva (#1417). */
export type EvaWorkEvent =
  | {
      /** A run starts: the Thing has its stored id, and its chat, when it has a prompt. The prompt comes after. */
      readonly kind: "eva_work_fired";
      readonly thingId: string;
      readonly name: string;
      /** The fixed text to send, or null. Null too when a new try follows a failed run that sent it. */
      readonly text: string | null;
      /** The vault file to send, as a path from the vault root, or null. */
      readonly file: string | null;
      /** The fresh chat that answers the prompt, or null when the Thing has no prompt. */
      readonly sessionId: string | null;
    }
  | {
      /**
       * A run ended with something to tell, or failed after it did some work (#687, #1551). A front end shows
       * the answer now: it held the run's text back, so a quiet run reaches nobody.
       */
      readonly kind: "eva_work_answered";
      readonly thingId: string;
      readonly name: string;
      readonly sessionId: string;
      /** The answer of the run, with its marker lines: a front end reads them as in any answer. */
      readonly text: string;
      /** The reason of a failed run, or null. */
      readonly failure: string | null;
    };

/** The header keys that only a Thing of Eva reads (#1417). The engine keeps them as outside data. */
export interface EvaWorkFields {
  /** The model of the run, as the file holds it, or null for the default model of new chats. */
  readonly model: string | null;
  /** False when the person turned the Thing off. */
  readonly enabled: boolean;
  /** The fixed text that a run sends first, or null. */
  readonly text: string | null;
  /** The vault file that a run sends, as a path from the vault root, or null. */
  readonly file: string | null;
  /** The name of a prompt that ships with Eva (`standard-prompts.ts`) and that the body came from, or null. */
  readonly standard: string | null;
}

/** The keys of Eva's work in [header]. A key that holds no text, such as a number, counts as none. */
export function evaWorkFields(header: Readonly<Record<string, unknown>>): EvaWorkFields {
  return {
    model: textOf(header["model"]),
    enabled: !isOff(header["enabled"]),
    text: textOf(header["text"]),
    file: textOf(header["file"]),
    standard: textOf(header["standard"]),
  };
}

/** A listener may return a promise: the runner waits for it, so a front end can open a topic first. */
export type EvaWorkListener = (event: EvaWorkEvent) => unknown;

export interface EvaWorkRunnerOptions {
  /** Eva's own Things: a service with the owner `eva`. */
  readonly things: ThingsService;
  readonly chats: ScheduledChatStarter;
  readonly clock: Clock;
  /** Only the hub runs Eva's work; the hub can move while Eva runs. */
  readonly isHub: () => boolean;
  /** False while Eva must not run her work, such as during a vault upgrade: the rounds then run only the calendar pass. */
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
  /**
   * Closes the alert of each Thing that no later run can clear. Each round calls it before the runs. It gets the ids
   * of the Things that look complete only because Eva could not take back the completion of a failed run.
   */
  readonly closeOldAlerts: (notTakenBack: ReadonlySet<string>) => void;
  /** The failure of a run of the Thing, or null when it ran. */
  readonly report: (thingId: string, name: string, failure: string | null) => void;
  readonly logger?: Logger;
}

/** A timer can tick a little early. Without this slack, a round of a 1-minute interval would wait another minute. */
const tickSlackMs = 5_000;

/**
 * A failed Thing gets a new try in each round. After this time, its run can be the one of the next day, whose text and
 * file must go out.
 */
const sameTryMs = 12 * 60 * 60_000;

/** The fixed steps that a run gave the front ends, and when. */
interface SentSteps {
  readonly text: string | null;
  readonly file: string | null;
  readonly at: number;
}

interface RunResult {
  readonly failure: string | null;
  readonly done: boolean;
}

/** The steps of one run: the header keys that only a Thing of Eva reads, and the body. */
interface RunSteps {
  readonly text: string | null;
  readonly file: string | null;
  readonly prompt: string | null;
  readonly model: ModelAlias | undefined;
}

/** Runs the rounds of Eva's own Things. `EvaWork` joins it to the vault and the alerts. */
export class EvaWorkRunner {
  private readonly options: EvaWorkRunnerOptions;
  private readonly listeners: Set<EvaWorkListener>;
  private readonly notTakenBack: Set<string>;
  /** What the first try of each failed Thing gave the front ends, so that a new try does not repeat it (#1551). */
  private readonly alreadySent: Map<string, SentSteps>;
  private lastRound: number | null;
  private running: boolean;
  private runningThing: boolean;

  constructor(options: EvaWorkRunnerOptions) {
    this.options = options;
    this.listeners = new Set();
    this.notTakenBack = new Set();
    this.alreadySent = new Map();
    this.lastRound = null;
    this.running = false;
    this.runningThing = false;
  }

  /** Hears each run. Returns the function that stops it. */
  subscribe(listener: EvaWorkListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * True while a Thing runs. A run has a moment between its new chat and its first message, in which no chat is
   * busy yet, so an update must ask here too (lesson 92).
   */
  isRunningThing(): boolean {
    return this.runningThing;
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
    if (this.options.enabled() && this.options.isHub()) {
      try {
        this.options.closeOldAlerts(this.notTakenBack);
      } catch (error) {
        this.options.logger?.log("warn", "Eva could not check the alerts of her work.", { reason: errorText(error) });
      }
    }
    // Each Thing runs at most once in a round: one that stays ready after its completion, such as one with no
    // wait, must not run without end. One that failed waits for the next round.
    const ran: string[] = [];
    for (;;) {
      // The runner can be turned off, and the hub can move, while a round runs.
      if (!this.options.enabled() || !this.options.isHub()) return;
      let next: ThingEntry | null;
      let off: boolean;
      try {
        next = this.options.things.nextReady({ avoid: ran });
        off = next !== null && !evaWorkFields(this.options.things.header(next.path)).enabled;
      } catch (error) {
        // A vault that Eva cannot read ends the round. The next round tries again.
        this.options.logger?.log("error", "Eva could not find her next work.", { reason: errorText(error) });
        return;
      }
      if (next === null) return;
      // The path first: a Thing that fails before it gets a real id must still leave the round.
      ran.push(next.path);
      // A Thing that is off leaves the round too, so the next ready Thing still runs.
      if (off) continue;
      this.runningThing = true;
      try {
        await this.runAndComplete(next, ran);
      } finally {
        this.runningThing = false;
      }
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
    const result = await this.checkedRun(name, id, entry);
    this.report(id, name, result);
    // A failure before the Thing had its real id raised the alert under its provisional id.
    const earlier = next.thing.id ?? next.path;
    if (result === null && earlier !== id) this.report(earlier, name, null);
  }

  /**
   * Checks the steps, records the start, runs the Thing and ends it. Gives the failure, or null. The completion is
   * the start of the run (#1417): a long run must not move the next one, and Eva that stops during a run must not
   * run it again. A failed run takes its completion back, so the Thing waits only for the next round (D13).
   */
  private async checkedRun(name: string, id: string, entry: ThingEntry): Promise<string | null> {
    let steps: RunSteps;
    try {
      steps = this.stepsOf(id, entry);
    } catch (error) {
      return errorText(error);
    }
    if (steps.prompt === null && steps.text === null && steps.file === null)
      return "Its file has no prompt, no text and no file to send.";
    const startedAt = ZonedDate.fromMicroseconds(this.options.clock.now().getTime() * 1000, "UTC");
    try {
      await this.options.write(() => this.options.things.complete(id, startedAt));
    } catch (error) {
      return `Eva could not record its start: ${errorText(error)}`;
    }
    let result: RunResult;
    try {
      result = await this.run(name, id, steps);
    } catch (error) {
      result = { failure: `Its run stopped: ${errorText(error)}`, done: false };
    }
    this.notTakenBack.delete(id);
    if (result.failure !== null) {
      const failure = await this.takeBack(id, startedAt, result.failure);
      // With its completion still there, the next run is a new one, not a new try.
      if (this.notTakenBack.has(id)) this.alreadySent.delete(id);
      return failure;
    }
    this.alreadySent.delete(id);
    if (!result.done) return null;
    try {
      // The end for good adds its own completion: the one of the start goes, so the run counts once.
      await this.options.write(() => {
        this.removeStart(id, startedAt);
        this.options.things.completeForGood(id);
      });
    } catch (error) {
      // A run can delete its own Thing, such as a job that is over. Nothing is left to complete.
      if (!isEvaError(error, "thing_not_found"))
        return `It ran, but Eva could not mark it as done for good: ${errorText(error)}`;
    }
    return null;
  }

  /** Removes the completion of a failed run. Gives the failure, with the problem of the take-back when it fails. */
  private async takeBack(id: string, startedAt: ZonedDate, failure: string): Promise<string> {
    try {
      await this.options.write(() => this.removeStart(id, startedAt));
      return failure;
    } catch (error) {
      // A run can delete its own Thing: nothing is left to take back.
      if (isEvaError(error, "thing_not_found")) return failure;
      this.notTakenBack.add(id);
      return `${failure} Eva could not take back its completion, so it waits for its next time: ${errorText(error)}`;
    }
  }

  /**
   * Removes the completion of the start. It is found by its moment: a change of the time zone during the run writes
   * the same moment in another zone, and the engine matches a date with its zone.
   */
  private removeStart(id: string, startedAt: ZonedDate): void {
    const completion = this.options.things
      .get(id)
      .thing.completionDates.find((date) => date.isAtSameMomentAs(startedAt));
    if (completion !== undefined) this.options.things.removeCompletion(id, completion);
  }

  private async run(name: string, id: string, steps: RunSteps): Promise<RunResult> {
    let sessionId: string | null = null;
    if (steps.prompt !== null) {
      try {
        sessionId = this.options.chats.createChat(name, steps.model);
      } catch (error) {
        return { failure: errorText(error), done: false };
      }
    }
    // Before the prompt: a front end opens the topic of the Thing first, so the answer has a place to go.
    const repeats = this.repeatsSteps(id, steps);
    const { text, file } = repeats ? { text: null, file: null } : steps;
    await this.emit({ kind: "eva_work_fired", thingId: id, name, text, file, sessionId });
    if (!repeats) this.alreadySent.set(id, { text, file, at: this.options.clock.now().getTime() });
    if (sessionId === null || steps.prompt === null) return { failure: null, done: false };
    const failure = await this.options.chats
      .send(sessionId, `${steps.prompt}\n\n${scheduledRunNote}`)
      .catch((error: unknown) => errorText(error));
    return await this.endRun(name, id, sessionId, failure);
  }

  /** True when a failed try sent the same text and file a short time ago. */
  private repeatsSteps(id: string, steps: RunSteps): boolean {
    const sent = this.alreadySent.get(id);
    if (sent?.text !== steps.text || sent.file !== steps.file) return false;
    const age = this.options.clock.now().getTime() - sent.at;
    return age >= 0 && age < sameTryMs;
  }

  /**
   * The chat of a run is free. A quiet run reaches nobody. A failed run never ends the Thing. It reaches nobody when
   * it did nothing: its alert says why, and each round tries again, so its chats would only pile up (#1551).
   */
  private async endRun(name: string, id: string, sessionId: string, failure: string | null): Promise<RunResult> {
    // The run always ends, also when its chat is gone: a held push and "typing" must not wait for good.
    let deliver = true;
    try {
      let answer: RunAnswer;
      try {
        answer = this.options.chats.answerOf(sessionId);
      } catch (error) {
        // The chat can be gone, such as one that the person deleted during the run.
        return { failure: failure ?? `Eva could not read the answer of its chat: ${errorText(error)}`, done: false };
      }
      const answered = { kind: "eva_work_answered", thingId: id, name, sessionId, text: answer.text } as const;
      if (failure !== null) {
        deliver = answer.personWrote || answer.worked;
        if (deliver) await this.emit({ ...answered, failure });
        return { failure, done: false };
      }
      const markers = runAnswerMarkers(answer.text);
      // Someone who wrote during the run waits for its answer.
      deliver = answer.personWrote || !markers.silent;
      if (deliver) await this.emit({ ...answered, failure: null });
      return { failure: null, done: markers.done };
    } finally {
      this.options.chats.endRun(sessionId, deliver);
    }
  }

  /** The keys `text`, `file` and `model`, and the body, which is the whole prompt (#1442). */
  private stepsOf(id: string, entry: ThingEntry): RunSteps {
    const body = entry.thing.description?.trim() ?? "";
    const fields = evaWorkFields(this.options.things.header(id));
    return {
      text: fields.text,
      file: fields.file,
      prompt: body === "" ? null : body,
      // Any other value gives the default model of new chats.
      model: modelAliases.find((alias) => alias === fields.model),
    };
  }

  /** Tells every listener, and waits for each one. A listener that throws stops no other. */
  private async emit(event: EvaWorkEvent): Promise<void> {
    const results = await Promise.allSettled([...this.listeners].map(async (listener) => await listener(event)));
    for (const result of results)
      if (result.status === "rejected")
        this.options.logger?.log("warn", "A front end did not get a run of Eva's work.", {
          thingId: event.thingId,
          reason: errorText(result.reason),
        });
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

/**
 * True for a Thing that the person turned off. Only `false` turns it off: in quotes too, so a typing slip never runs
 * a Thing that the person paused.
 */
function isOff(value: unknown): boolean {
  return value === false || (typeof value === "string" && value.trim().toLowerCase() === "false");
}

function textOf(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
