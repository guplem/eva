import { EvaError } from "../../shared/errors.ts";
import type { Logger } from "../../shared/logger.ts";
import type { InBackground } from "../../shared/background.ts";
import type { AlertCenter } from "../alerts/alert-center.ts";
import { lastLocationProblem, lastLocationWriteProblem } from "../alerts/problem-rules.ts";
import type { HomePaths } from "../settings/home.ts";
import { aboutMeFileOf, readHomePlace } from "../vault/about-me.ts";
import { upgradeIsOpen } from "../vault/vault-structure.ts";
import {
  distanceMeters,
  LocationKeeper,
  type LastLocation,
  type LocationInput,
  type LocationSource,
} from "./last-location.ts";

/** Where the person is, for scripts such as a weather forecast. */
export interface CurrentPlace {
  readonly latitude: number;
  readonly longitude: number;
  /** The radius of the error, in meters; null when the phone does not say, and for the home place. */
  readonly accuracy: number | null;
  /** A phone's recent location, or the home place of `Life/About me.md`. */
  readonly source: LocationSource | "home";
  /** When the phone sent it; null for the home place. */
  readonly at: string | null;
}

/** A location older than this says little about where the person is now, so the home place wins. */
const locationFreshMs = 24 * 60 * 60_000;

/** A point this close to the home place is at home: a house, its garden and a phone's drift. */
const homeRadiusMeters = 250;

export interface LocationOptions {
  readonly vaultPath: string | null;
  readonly paths: HomePaths;
  readonly now: () => Date;
  /** Read at each call: only the hub keeps and writes the location. */
  readonly isHub: () => boolean;
  /** Runs the work in the sync queue of the vault. */
  readonly exclusive: <Result>(work: () => Result) => Promise<Result>;
  /** True while an Assistant or specialist chat runs a turn. `except` is a chat whose turn ends now. */
  readonly vaultTurnRunning: (except?: string) => boolean;
  readonly alerts: AlertCenter;
  readonly logger?: Logger;
  readonly inBackground: InBackground;
}

/** The place of the person: the phone's points that the hub keeps, the home place, and the write to the vault. */
export class Location {
  private readonly options: LocationOptions;
  private readonly locations: LocationKeeper;
  /** True while a location write waits in the sync queue. */
  private locationWriteQueued: boolean;

  constructor(options: LocationOptions) {
    this.options = options;
    this.locationWriteQueued = false;
    this.locations = new LocationKeeper({
      vaultPath: options.vaultPath,
      oldFilePath: options.paths.location,
      now: options.now,
    });
  }

  /**
   * Keeps a location from the phone, with the time when the phone took it. True when Eva kept it:
   * she drops an older point, and keeps a live stream at most once a minute. Only the hub keeps it,
   * because only the hub runs Eva's work and Telegram. The write to the vault follows when it
   * is due.
   */
  save(input: LocationInput, source: LocationSource, takenAt: Date, shared: boolean): boolean {
    if (!this.options.isHub()) {
      throw new EvaError("setting_forbidden", "Only the hub computer keeps your location. Open its page to send it.");
    }
    const kept = this.locations.keep(input, source, takenAt, shared);
    if (kept) this.options.inBackground("The location write", () => this.writeIfDue());
    return kept;
  }

  /** The newest point that the hub kept, or null. The widgets read it. */
  newest(): LastLocation | null {
    return this.locations.newest();
  }

  /**
   * Where the person is: the phone's location from the last 24 hours, or else the home place of
   * `Life/About me.md`. Null when Eva knows neither. The hub can know a newer point than the note.
   */
  currentPlace(): CurrentPlace | null {
    const last = this.locations.newest();
    if (last !== null && this.options.now().getTime() - Date.parse(last.at) < locationFreshMs) {
      const { latitude, longitude, accuracy, source, at } = last;
      return { latitude, longitude, accuracy, source, at };
    }
    const vaultPath = this.options.vaultPath;
    const home = vaultPath === null ? null : readHomePlace(vaultPath);
    return home === null ? null : { latitude: home.lat, longitude: home.lon, accuracy: null, source: "home", at: null };
  }

  /**
   * True when the phone's recent point is near the home place of `Life/About me.md`, false when it
   * is far. Null with no recent point or no home place. Eva asks no outside service for a place name,
   * so this is the only "where" that the Status card of Settings can show (#1251).
   */
  nearHome(): boolean | null {
    const place = this.currentPlace();
    const vaultPath = this.options.vaultPath;
    const home = place === null || place.source === "home" || vaultPath === null ? null : readHomePlace(vaultPath);
    if (place === null || home === null) return null;
    const moved = distanceMeters(place, { latitude: home.lat, longitude: home.lon });
    // A blurry point, such as one from a cell tower, cannot say that the person left.
    return moved <= Math.max(homeRadiusMeters, place.accuracy ?? 0);
  }

  /**
   * Writes the hub's newest point into `Life/About me.md` when it is due, between two sync steps
   * and never during an Assistant turn. The next sync carries the change. `endingTurn` is the chat
   * whose turn ends now: Eva writes before its snapshot, so an undo of that turn stays whole.
   */
  async writeIfDue(endingTurn?: string): Promise<void> {
    const { alerts, vaultPath } = this.options;
    if (!this.options.isHub()) {
      // Only the hub writes, so a former hub has no location problem any more.
      alerts.report("last_location", null);
      return;
    }
    if (!this.locations.hasWork) return;
    // The upgrade branch holds only the upgrade and the notes of other chats: the point waits for its end (#773).
    if (vaultPath !== null && upgradeIsOpen(vaultPath)) return;
    // One job in the sync queue is enough. The end of a turn still queues its own, before its snapshot.
    const queues = endingTurn === undefined;
    if (queues && this.locationWriteQueued) return;
    if (queues) this.locationWriteQueued = true;
    try {
      await this.options.exclusive(() => {
        // From here on, a new point needs a new job.
        if (queues) this.locationWriteQueued = false;
        if (this.options.vaultTurnRunning(endingTurn)) return;
        // A vault upgrade can start while the job waits in the queue.
        if (vaultPath !== null && upgradeIsOpen(vaultPath)) return;
        const problem = lastLocationProblem(
          this.locations.writeIfDue(),
          vaultPath === null ? undefined : aboutMeFileOf(vaultPath),
        );
        if (problem !== "keep") alerts.report("last_location", problem);
      });
    } catch (error) {
      // A locked note or a full disk must not stop the background tick or the end of a turn.
      const reason = error instanceof Error ? error.message : String(error);
      this.options.logger?.log("warn", "Eva could not save the location in the vault.", { reason });
      alerts.report(
        "last_location",
        lastLocationWriteProblem(reason, vaultPath === null ? undefined : aboutMeFileOf(vaultPath)),
      );
    } finally {
      if (queues) this.locationWriteQueued = false;
    }
  }
}
