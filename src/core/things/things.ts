import { EvaError } from "../../shared/errors.ts";
import type { Logger } from "../../shared/logger.ts";
import { requireVault } from "../vault/vault-presence.ts";
import { upgradeIsOpen } from "../vault/vault-structure.ts";
import {
  applySessionChange,
  redactSessionCard,
  sessionCard,
  type SessionCard,
  type SessionChange,
} from "./session-requests.ts";
import {
  applyThingChange,
  redactThingCard,
  redactThingDetails,
  thingDetails,
  thingList,
  thingSearchList,
  type ThingChange,
  type ThingDetails,
  type ThingListAnswer,
  type ThingSearchAnswer,
} from "./thing-requests.ts";
import type { ThingEntry, ThingsOwner } from "./thing-scan.ts";
import { redactThingFileStates, thingFileStates, type ThingFileStates } from "./thing-states.ts";
import { thingsChangedEvent, type ThingsChangedEvent, type ThingsReport } from "./things-changed.ts";
import { ThingsService } from "./things-service.ts";

export interface ThingsOptions {
  readonly vaultPath: string | null;
  readonly now: () => Date;
  /** Read at each call: a change of the setting applies at once. */
  readonly timeZone: () => string;
  readonly redact: (text: string) => string;
  readonly logger?: Logger;
  /** Runs the work in the sync queue of the vault. */
  readonly exclusive: <Result>(work: () => Result) => Promise<Result>;
  /** Hears each Thing of the person that an operation of Eva wrote, before the pages hear of it. */
  readonly personChanged: (entry: ThingEntry) => void;
  /** Hears each report of `eva things`, after the pages heard of it. */
  readonly reported: (report: ThingsReport) => void;
}

/**
 * The front door of the Things for the front ends, with the notice of each change.
 * `ThingsService` reads and writes the files.
 */
export class Things {
  private readonly options: ThingsOptions;
  /** The person's Things. Null with no vault. */
  private readonly personThings: ThingsService | null;
  /** Eva's own Things, in `.eva/Things/` (#1417). Null with no vault. */
  private readonly evaThings: ThingsService | null;
  /** The open pages that read the Things again after a change (#1426). */
  private readonly thingsListeners: Set<(event: ThingsChangedEvent) => void>;
  private thingsNoticePending: boolean;

  constructor(options: ThingsOptions) {
    this.options = options;
    this.thingsListeners = new Set();
    this.thingsNoticePending = false;
    const { vaultPath, timeZone } = options;
    this.personThings =
      vaultPath === null
        ? null
        : new ThingsService({
            vaultPath,
            owner: "person",
            clock: { now: options.now },
            timeZone,
            onChange: (entry) => {
              this.options.personChanged(entry);
              this.notice();
            },
            onSessionChange: () => {
              this.notice();
            },
          });
    this.evaThings =
      vaultPath === null
        ? null
        : new ThingsService({
            vaultPath,
            owner: "eva",
            clock: { now: options.now },
            timeZone,
            onChange: () => {
              this.notice();
            },
          });
  }

  /** The service of the person's Things, or null with no vault. */
  get person(): ThingsService | null {
    return this.personThings;
  }

  /** The service of Eva's own Things, or null with no vault. */
  get ofEva(): ThingsService | null {
    return this.evaThings;
  }

  /**
   * The Things below a folder, for a page of the web app (#1412). The owner `eva` lists Eva's own work, in
   * `.eva/Things/` (#1417).
   */
  list(folder: string, includeFinished: boolean, owner: ThingsOwner = "person"): ThingListAnswer {
    const answer = thingList(this.service(owner), { folder, includeFinished });
    const redact = (text: string): string => this.options.redact(text);
    return {
      things: answer.things.map((thing) => redactThingCard(thing, redact)),
      // A reason can quote a value of the file, such as a wrong date.
      broken: answer.broken.map((broken) => ({ ...broken, reason: redact(broken.reason) })),
    };
  }

  /** Every Thing of the person, also a finished and a deleted one, for the page that searches them all (#1440). */
  search(): ThingSearchAnswer {
    const answer = thingSearchList(this.service("person"));
    const redact = (text: string): string => this.options.redact(text);
    return {
      things: answer.things.map((thing) => ({
        ...thing,
        ...redactThingCard(thing, redact),
        place: redact(thing.place),
      })),
      broken: answer.broken.map((broken) => ({ ...broken, reason: redact(broken.reason) })),
      places: answer.places.map((place) => ({ ...place, label: redact(place.label) })),
      ownFolder: answer.ownFolder,
      needs: answer.needs.map(redact),
    };
  }

  /** The state of each Thing file, the person's and Eva's, for the lists of files (#1590). */
  fileStates(): ThingFileStates {
    const states = thingFileStates(this.service("person"), this.service("eva"));
    return redactThingFileStates(states, (text) => this.options.redact(text));
  }

  /** The view of one Thing, by id or vault path, with what its form offers (#1412). */
  details(reference: string, owner: ThingsOwner = "person"): ThingDetails {
    return redactThingDetails(thingDetails(this.service(owner), reference), (text) => this.options.redact(text));
  }

  /**
   * Runs one change of a Thing from the web app, under the vault lock, and answers the new view (#1412). The
   * `onChange` of `personThings` then syncs its calendar event. The owner `eva` changes Eva's own work (#1417).
   */
  async change(change: ThingChange & { readonly owner?: ThingsOwner | undefined }): Promise<ThingDetails> {
    const owner = change.owner ?? "person";
    const things = this.service(owner);
    const vaultPath = requireVault(this.options.vaultPath);
    const entry = await this.options.exclusive(() => {
      if (upgradeIsOpen(vaultPath)) throw new EvaError("thing_busy", "A vault upgrade runs now. Try again soon.");
      return applyThingChange(things, change, (text) => this.options.redact(text));
    });
    // A change of only the fields of Eva's work writes outside data, which tells no page by itself.
    if (owner === "eva") this.notice();
    return this.details(entry.path, owner);
  }

  /** The Things session for the home page: the active Thing, the time left and what comes next (#1413). */
  session(): SessionCard {
    return redactSessionCard(sessionCard(this.service()), (text) => this.options.redact(text));
  }

  /**
   * Runs one change of the session from the home page, under the vault lock, as `change` does (#1413). A chat
   * that runs `eva things` writes the same file, so both see the same session.
   */
  async changeSession(change: SessionChange): Promise<SessionCard> {
    const things = this.service();
    const vaultPath = requireVault(this.options.vaultPath);
    await this.options.exclusive(() => {
      if (upgradeIsOpen(vaultPath)) throw new EvaError("thing_busy", "A vault upgrade runs now. Try again soon.");
      applySessionChange(things, change, (text) => this.options.redact(text));
    });
    return this.session();
  }

  /**
   * A change that `eva things` made in its own process (#1426). Eva syncs each changed Thing with its calendar event
   * at once, as for a change of her own, and tells each open page. A path that is no Thing changes nothing: the
   * periodic pass still sees every file.
   */
  reportChanged(report: ThingsReport): void {
    this.notice();
    this.options.reported(report);
  }

  /** Each open page hears of every change of the Things, from any front end or from `eva things` (#1426). */
  onChanged(listener: (event: ThingsChangedEvent) => void): () => void {
    this.thingsListeners.add(listener);
    return () => {
      this.thingsListeners.delete(listener);
    };
  }

  /**
   * One operation can write a Thing, the Needs and the session: the pages get one event for them all. A listener runs
   * after the write, so it never breaks it.
   */
  private notice(): void {
    if (this.thingsNoticePending) return;
    this.thingsNoticePending = true;
    queueMicrotask(() => {
      this.thingsNoticePending = false;
      for (const listener of this.thingsListeners) {
        try {
          listener(thingsChangedEvent);
        } catch (error) {
          this.options.logger?.log("warn", "A page did not get the change of the Things.", {
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      }
    });
  }

  private service(owner: ThingsOwner = "person"): ThingsService {
    requireVault(this.options.vaultPath);
    const things = owner === "eva" ? this.evaThings : this.personThings;
    if (things === null) throw new EvaError("vault_not_found", "Eva needs your vault.");
    return things;
  }
}
